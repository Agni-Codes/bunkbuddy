import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { MAX_SOURCE_BYTES } from "@bunkbuddy/shared";
export const MAX_IMAGE_PIXELS = 20_000_000;
export const MAX_PDF_PAGES = 250;
export function validateSize(bytes: Uint8Array) {
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_SOURCE_BYTES)
    throw new Error("File must contain 1 to 15,000,000 bytes (15 MB).");
}
export function validateFilename(name: string) {
  if (
    name.length < 1 ||
    name.length > 200 ||
    /[/\\]/.test(name) ||
    [...name].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
  )
    throw new Error("Invalid original filename.");
}
export async function validateDocument(
  bytes: Buffer,
  name: string,
  declaredMime: string,
): Promise<string> {
  validateSize(bytes);
  validateFilename(name);
  const ext = name.split(".").pop()?.toLowerCase();
  const mime =
    ext === "pdf"
      ? "application/pdf"
      : ext === "png"
        ? "image/png"
        : ["jpg", "jpeg"].includes(ext ?? "")
          ? "image/jpeg"
          : null;
  if (!mime || declaredMime !== mime)
    throw new Error(
      "Choose a PDF, PNG, JPG or JPEG with a matching file type.",
    );
  if (mime === "application/pdf") {
    if (
      bytes.subarray(0, 5).toString() !== "%PDF-" ||
      !bytes.subarray(-1024).includes(Buffer.from("%%EOF"))
    )
      throw new Error("Invalid PDF signature or incomplete PDF.");
    const doc = await PDFDocument.load(bytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
    if (doc.getPageCount() < 1 || doc.getPageCount() > MAX_PDF_PAGES)
      throw new Error("PDF must have 1 to " + MAX_PDF_PAGES + " pages.");
  } else {
    const image = sharp(bytes, {
      limitInputPixels: MAX_IMAGE_PIXELS,
      failOn: "warning",
      animated: false,
    });
    const metadata = await image.metadata();
    if (
      metadata.format !== (mime === "image/png" ? "png" : "jpeg") ||
      (metadata.pages ?? 1) > 1
    )
      throw new Error(
        "Image contents do not match its type or contain animation.",
      );
    await image.stats(); // Decode pixels; metadata/magic alone would accept truncated payloads.
  }
  return mime;
}
export const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
