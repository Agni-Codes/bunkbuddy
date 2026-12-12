import { expect, test } from "vitest";
import { candidatesFromPages } from "./calendar-extraction";
import {
  eventDraftSchema,
  reviewRequestSchema,
  EXTRACTION_LIMITS,
} from "./calendar-review";
function parse(text: string) {
  return candidatesFromPages([
    { page: 3, text, method: "pdf_text", confidence: null },
  ]);
}
test("explicit dates, inclusive ranges and academic categories retain source line references", () => {
  const p = parse(
    "Holiday 26 January 2027\nExam period 4–10 February 2027\nSemester begins 2027-01-04\nUniversity closure February 12, 2027\nVacation 2027-03-10 to 2027-03-15\nOrientation 13/04/2027",
  );
  expect(p.candidates.map((c) => c.proposed.category)).toEqual([
    "holiday",
    "exam_period",
    "semester_start",
    "closure",
    "vacation",
    "other",
  ]);
  expect(p.candidates[1]).toMatchObject({
    page: 3,
    line: 2,
    quote: "Exam period 4–10 February 2027",
    proposed: { starts_on: "2027-02-04", ends_on_exclusive: "2027-02-11" },
  });
  for (const c of p.candidates)
    expect(eventDraftSchema.safeParse(c.proposed).success).toBe(true);
});
test("ambiguous, invalid and missing-year dates remain unresolved instead of inferred", () => {
  for (const text of [
    "MSE 03/04/2027",
    "Exam 03-04-2027",
    "Holiday 2027-02-30",
    "Holiday 0000-01-01",
    "Holiday 26 January",
    "Semester begins in January",
  ]) {
    const c = parse(text).candidates[0];
    expect(c.proposed.starts_on, text).toBeNull();
    expect(c.uncertainty.length).toBeGreaterThan(0);
  }
  expect(parse("Holiday 01/1/2027").candidates[0].proposed.starts_on).toBe(
    "2027-01-01",
  );
  expect(parse("Holiday 31.01.2027").candidates[0].proposed.starts_on).toBe(
    "2027-01-31",
  );
});
test("reversed, invalid and incomplete ranges are flagged for correction", () => {
  for (const text of [
    "Vacation 10–4 January 2027",
    "Vacation 32–35 January 2027",
    "Exam 2027-03-10 to 2027-03-01",
    "Exam 2027-03-10 to be announced",
  ]) {
    const c = parse(text).candidates[0];
    expect(c.proposed.ends_on_exclusive, text).toBeNull();
    expect(c.uncertainty.length).toBeGreaterThan(0);
  }
  expect(
    parse("Exam 2027-01-01, 2027-01-02, 2027-01-03").candidates[0].uncertainty,
  ).toContain("multiple_dates_require_review");
});
test("optional exam details are only extracted when explicit; uncertain time stays unknown", () => {
  const d = parse(
    "MSE 2027-02-02 09:00–11:00; Venue: Hall A; Subject: Mathematics",
  ).candidates[0].proposed;
  expect(d).toMatchObject({
    start_time: "09:00",
    end_time: "11:00",
    venue: "Hall A",
    subject_label: "Mathematics",
    exam_type: "MSE",
  });
  const uncertain = parse("Exam 2027-02-02 9:00 AM–11:00 AM").candidates[0];
  expect(uncertain.proposed.start_time).toBeNull();
  expect(uncertain.uncertainty).toContain("time_requires_review");
  expect(parse("Holiday 2027-01-26").candidates[0].proposed.venue).toBeNull();
});
test("duplicate proposals, OCR uncertainty and candidate caps are explicit", () => {
  const p = candidatesFromPages([
    {
      page: 1,
      text: "Holiday 2027-01-26\nHoliday 2027-01-26",
      method: "ocr",
      confidence: 0.6,
    },
  ]);
  for (const c of p.candidates)
    expect(c.uncertainty).toEqual(
      expect.arrayContaining(["low_ocr_confidence", "possible_duplicate"]),
    );
  const many = parse(
    Array(EXTRACTION_LIMITS.candidates + 1)
      .fill("Holiday 2027-01-26")
      .join("\n"),
  );
  expect(many.candidates).toHaveLength(300);
  expect(many.errors).toContain("candidate_limit_reached");
  expect(parse("University logo\nordinary text").candidates).toEqual([]);
});
test("review boundary rejects forged fields and impossible dates", () => {
  const draft = parse("Holiday 2027-01-26").candidates[0].proposed;
  expect(
    eventDraftSchema.safeParse({ ...draft, starts_on: "2027-02-30" }).success,
  ).toBe(false);
  expect(
    eventDraftSchema.safeParse({ ...draft, officially_verified: true }).success,
  ).toBe(false);
  expect(
    reviewRequestSchema.safeParse({
      run_revision: 1,
      operation_id: crypto.randomUUID(),
      decisions: [],
      reviewed_by: crypto.randomUUID(),
    }).success,
  ).toBe(false);
});
