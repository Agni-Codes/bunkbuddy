import process from "node:process";
// Run with the packaged tsx loader; this checks a local runtime folder, never a deployment.
import { createRequire } from "node:module";
import { dirname, resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readdir } from "node:fs/promises";
const runtime = resolve(process.argv[2] ?? "test-results/academic-runtime");
const require = createRequire(join(runtime, "package.json"));
const { PDFDocument, StandardFonts } = require("pdf-lib");
const { IsolatedLocalProvider } = await import(
  pathToFileURL(join(runtime, "src/extraction/isolated.ts")).href
);
const { createAcademicApi } = await import(
  pathToFileURL(join(runtime, "src/app.ts")).href
);
const { createBackend } = await import(
  pathToFileURL(join(runtime, "src/backend.ts")).href
);
const doc = await PDFDocument.create(),
  font = await doc.embedFont(StandardFonts.Helvetica),
  page = doc.addPage([600, 180]);
page.drawText("Synthetic Holiday 2028-02-07", {
  font,
  size: 25,
  x: 25,
  y: 100,
});
const provider = new IsolatedLocalProvider(30_000),
  bytes = await doc.save();
const digital = await provider.extract({ bytes, mime: "application/pdf" });
if (!digital.pages[0]?.text.includes("2028"))
  throw Error("Packaged PDF extraction failed");
const png = await provider.render({ bytes, mime: "application/pdf" }, 1);
if (png[0] !== 137) throw Error("Packaged preview failed");
const ocr = await provider.extract({ bytes: png, mime: "image/png" });
if (!ocr.pages[0]?.text.includes("2028"))
  throw Error("Packaged offline OCR failed");
const app = await createAcademicApi(
  createBackend("http://127.0.0.1:1", "test-only-unused-key"),
  ["http://127.0.0.1"],
);
const health = await app.inject({ url: "/healthz" });
await app.close();
if (health.statusCode !== 200) throw Error("Packaged API health failed");
const shared = require.resolve("@bunkbuddy/shared"),
  core = createRequire(shared).resolve("@bunkbuddy/core");
for (const directory of [
  join(runtime, "src"),
  dirname(shared),
  dirname(core),
]) {
  const files = await readdir(directory, { recursive: true });
  if (
    files.some(
      (f) => f.endsWith(".test.ts") || f.split(/[\\/]/).includes("fixtures"),
    )
  )
    throw Error("Test sources/fixtures shipped in runtime");
}
process.stdout.write(
  JSON.stringify({
    digitalPages: digital.pages.length,
    previewPng: true,
    offlineOcrPages: ocr.pages.length,
    health: health.statusCode,
    testSourcesExcluded: true,
  }) + "\n",
);
