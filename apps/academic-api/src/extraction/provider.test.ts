import { expect, test } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { IsolatedLocalProvider } from "./isolated";
import { LocalDocumentProvider } from "./provider";
import { candidatesFromPages } from "@bunkbuddy/shared";
async function document(text = "Holiday 2027-01-26") {
  const doc = await PDFDocument.create(),
    font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([900, 240]).drawText(text, { font, size: 32, x: 30, y: 130 });
  return doc.save();
}
test("real PDF extraction keeps page references and produces no accepted events", async () => {
  const provider = new IsolatedLocalProvider(20000),
    result = await provider.extract({
      bytes: await document(),
      mime: "application/pdf",
    });
  expect(result.errors).toEqual([]);
  expect(result.pages[0]).toMatchObject({ page: 1, method: "pdf_text" });
  expect(
    candidatesFromPages(result.pages).candidates[0].proposed.starts_on,
  ).toBe("2027-01-26");
}, 30000);
test("real local OCR reads PNG and JPEG without a runtime model download", async () => {
  const provider = new LocalDocumentProvider(),
    png = await provider.render(
      { bytes: await document(), mime: "application/pdf" },
      1,
    );
  for (const [bytes, mime] of [
    [png, "image/png"],
    [await sharp(png).jpeg({ quality: 95 }).toBuffer(), "image/jpeg"],
  ] as const) {
    const result = await provider.extract({ bytes, mime });
    expect(result.errors).toEqual([]);
    expect(result.pages[0].method).toBe("ocr");
    expect(result.pages[0].text).toContain("2027");
    expect(result.pages[0].confidence).toBeGreaterThan(0);
  }
}, 60000);
test("scanned PDF falls back to OCR; a blank later page yields partial results", async () => {
  const provider = new LocalDocumentProvider(),
    png = await provider.render(
      { bytes: await document(), mime: "application/pdf" },
      1,
    );
  const scan = await PDFDocument.create(),
    image = await scan.embedPng(png);
  scan
    .addPage([900, 240])
    .drawImage(image, { x: 0, y: 0, width: 900, height: 240 });
  scan.addPage([900, 240]);
  const result = await provider.extract({
    bytes: await scan.save(),
    mime: "application/pdf",
  });
  expect(result.pages[0]).toMatchObject({ page: 1, method: "ocr" });
  expect(result.pages[0].text).toContain("2027");
  expect(result.errors).toContain("no_text_found");
}, 30000);
test("hard timeout and malformed source terminate isolated work without raw errors", async () => {
  const fast = new IsolatedLocalProvider(1),
    timeout = await fast.extract({
      bytes: await document(),
      mime: "application/pdf",
    });
  expect(timeout.errors).toContain("processing_timeout");
  const failed = await new IsolatedLocalProvider(5000).extract({
    bytes: new TextEncoder().encode("bad"),
    mime: "application/pdf",
  });
  expect(failed).toEqual({ pages: [], errors: ["provider_failed"] });
}, 15000);

test("file, page and pixel caps reject excess work; long PDFs return explicit partial output", async () => {
  const provider = new LocalDocumentProvider(),
    bytes = await document();
  await expect(
    provider.extract({ bytes: new Uint8Array(), mime: "application/pdf" }),
  ).rejects.toThrow("file_limit");
  await expect(provider.extract({ bytes, mime: "text/plain" })).rejects.toThrow(
    "unsupported_type",
  );
  await expect(
    provider.render({ bytes, mime: "application/pdf" }, 41),
  ).rejects.toThrow("page_limit");
  const d = await PDFDocument.create(),
    font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 41; i++)
    d.addPage([900, 240]).drawText("Holiday 2027-01-26", {
      font,
      size: 24,
      x: 30,
      y: 120,
    });
  const result = await provider.extract({
    bytes: await d.save(),
    mime: "application/pdf",
  });
  expect(result.pages).toHaveLength(40);
  expect(result.errors).toContain("page_limit_reached");
  const png = await sharp({
    create: { width: 5000, height: 4001, channels: 3, background: "#fff" },
  })
    .png()
    .toBuffer();
  await expect(
    provider.render({ bytes: png, mime: "image/png" }, 1),
  ).rejects.toThrow();
}, 30000);
