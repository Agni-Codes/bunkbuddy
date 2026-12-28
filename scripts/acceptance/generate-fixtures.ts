// Run from the repository root:
// node --import=./apps/academic-api/node_modules/tsx/dist/loader.mjs scripts/acceptance/generate-fixtures.ts [--check]
// Synthetic only: no people, accounts, university data, environment files or network access.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { LocalDocumentProvider } from "../../apps/academic-api/src/extraction/provider";
import { parseTimetableCsv } from "../../packages/shared/src/academic-import";

const args = process.argv.slice(2);
assert(
  args.length === 0 || (args.length === 1 && args[0] === "--check"),
  "Only --check is supported",
);
const check = args[0] === "--check";
const sectionLabel = "Acceptance Section";
// Version 1 import headers from packages/shared/src/academic-import.ts.
// Omit record IDs so these rows can be added to a newly created target scope.
const csv = new TextEncoder().encode(
  [
    "schema_version,subject,weekday,start_time,end_time,academic_section,attendance_units",
    `1,Synthetic theory,1,09:00,10:00,${sectionLabel},1`,
    `1,Synthetic lab,2,10:00,12:00,${sectionLabel},2`,
    `1,Synthetic seminar,3,13:00,14:00,${sectionLabel},1`,
    "",
  ].join("\n"),
);
const rows = parseTimetableCsv(csv, {
  semester_id: "00000000-0000-4000-8000-000000000001",
  section_id: "00000000-0000-4000-8000-000000000002",
  version_id: "00000000-0000-4000-8000-000000000003",
  section_label: sectionLabel,
});
assert.equal(rows.length, 3);
assert.deepEqual(
  rows.map((row) => row.errors),
  [[], [], []],
);

// Adapted from e2e/support/calendar-fixture.ts: embedded standard Helvetica,
// plain synthetic event lines, and no external fonts or document input.
const { PDFDocument, StandardFonts } = createRequire(
  new URL("../../apps/academic-api/package.json", import.meta.url),
)("pdf-lib");
async function calendarPdf(events: string[]) {
  const document = await PDFDocument.create();
  const fixedDate = new Date("2028-01-01T00:00:00.000Z");
  const title = "Synthetic acceptance calendar - not official";
  document.setCreationDate(fixedDate);
  document.setModificationDate(fixedDate);
  document.setTitle(title);
  document.setCreator("BunkBuddy synthetic fixture generator");
  document.setProducer("pdf-lib");
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([900, 360]);
  for (const [index, line] of [title, ...events].entries())
    page.drawText(line, { font, size: 28, x: 30, y: 300 - index * 65 });
  return Uint8Array.from(await document.save());
}
const pdf = await calendarPdf([
  "Synthetic holiday 2028-02-07",
  "Synthetic MSE 2028-02-09",
  "Synthetic semester begins 2028-02-10",
]);
// The holiday disappears, the exam moves and a new closure appears.
const revisedPdf = await calendarPdf([
  "Synthetic MSE 2028-02-11",
  "Synthetic closure 2028-02-14",
  "Synthetic semester begins 2028-02-10",
]);
// Same raster fixture approach as apps/academic-api/src/extraction/provider.test.ts.
// Rendering uses bundled PDF standard fonts; it does not start OCR or download a model.
const png = await new LocalDocumentProvider().render(
  { bytes: pdf, mime: "application/pdf" },
  1,
);

const fixtures = [
  ["acceptance-timetable.csv", csv],
  ["acceptance-calendar-text.pdf", pdf],
  ["acceptance-calendar-ocr.png", png],
  ["acceptance-calendar-revised.pdf", revisedPdf],
] as const;
for (const [name, bytes] of fixtures)
  assert(bytes.byteLength > 0 && bytes.byteLength < 100_000, `${name} size`);
if (!check)
  await mkdir(new URL("fixtures/", import.meta.url), { recursive: true });
for (const [name, bytes] of fixtures) {
  const path = new URL(`fixtures/${name}`, import.meta.url);
  if (check) assert.deepEqual(await readFile(path), Buffer.from(bytes), name);
  else await writeFile(path, bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  console.log(
    `${check ? "Checked" : "Generated"} ${name}: ${bytes.byteLength} bytes; sha256=${sha256}`,
  );
}
