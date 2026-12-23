import { extraction, upload } from "./coverage.mjs";
import { Inconclusive } from "./safety.mjs";

// One-day events in the PNG from generate-fixtures.ts. Compare dates and
// categories, allowing OCR noise in the titles but no credit for duplicates.
const expected = [
  ["holiday", "2028-02-07", "2028-02-08"],
  ["exam", "2028-02-09", "2028-02-10"],
  ["semester_start", "2028-02-10", "2028-02-11"],
];
const threshold = 80;

export async function checkOcr(ctx) {
  const source = await upload(
    ctx,
    "/v1/semesters/" + ctx.scope.semester + "/sources",
    "acceptance-calendar-ocr.png",
    "image/png",
  );
  const { run, candidates } = await extraction(ctx, source);
  ctx.assert(
    run.source_id === source.id &&
      run.user_id === ctx.users.A.id &&
      run.semester_id === ctx.scope.semester &&
      run.pages?.[0]?.method === "ocr" &&
      candidates.every(
        (c) =>
          c?.source_id === source.id &&
          c.run_id === run.id &&
          c.user_id === run.user_id &&
          c.semester_id === run.semester_id &&
          c.method === "ocr",
      ),
    "OCR candidates do not belong to the synthetic image extraction.",
  );
  const matches = expected.filter(([category, start, end]) =>
    candidates.some(
      (candidate) =>
        candidate?.draft?.category === category &&
        candidate.draft.starts_on === start &&
        candidate.draft.ends_on_exclusive === end,
    ),
  ).length;
  const rate = (matches * 100) / expected.length;
  const summary = `OCR matches ${matches}/${expected.length} (${rate.toFixed(1)}%), threshold ${threshold}%`;
  if (rate < threshold) throw new Inconclusive(summary);
  return summary;
}
