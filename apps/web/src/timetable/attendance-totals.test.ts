import { expect, test } from "vitest";
import { attendanceTotals } from "./attendance-totals";

const theory = { id: "cs", code: " cs ", name: "Theory" };
const lab = { id: "lab", code: "CS-L", name: "Practical" };
const present = {
  subject_code: "cs-L",
  subject_name: "Practical",
  entry_id: "lab",
  original_date: "2026-12-07",
  effective_date: "2026-12-07",
  revision: 1,
  units_snapshot: 2,
  status: "present" as const,
};
const absent = {
  ...present,
  subject_code: "CS",
  subject_name: "Theory",
  entry_id: "theory",
  units_snapshot: 1,
  status: "absent" as const,
};
const planned = {
  id: "class",
  subject_code: "CS",
  subject_label: "Alternate label",
  deleted_at: null,
};

test("an unmarked timetable supplies a roster, never held units, absences or zero percentages", () => {
  const { overall, subjects } = attendanceTotals(
    [theory, lab],
    [
      planned,
      { ...planned, id: "other", subject_code: "OPT", subject_label: "Option" },
    ],
    [],
    [],
  );
  expect(overall).toMatchObject({
    held: 0,
    attended: 0,
    percentage: null,
    safeLeaves: null,
  });
  expect(subjects.map((s) => s.code).sort()).toEqual(["CS", "CS-L", "OPT"]);
  expect(subjects.every((s) => s.totals === undefined)).toBe(true);
});
test("only the D5 countable subset enters the weighted engine, preserving retired codes and cancelled history", () => {
  const cancelled = {
    ...absent,
    subject_code: "OLD",
    status: "cancelled" as const,
  };
  const closed = { ...present, entry_id: "other", subject_code: "CLOSED" };
  const { subjects, overall } = attendanceTotals(
    [theory],
    [{ ...planned, subject_code: "NEW", deleted_at: "retired" }],
    [present, absent, closed, cancelled],
    [present, absent],
  );
  expect(overall).toMatchObject({
    attended: 2,
    held: 3,
    percentage: 2 / 3,
    safeLeaves: 0,
    classesToAttend: 1,
  });
  expect(subjects.map((s) => s.code).sort()).toEqual([
    "CLOSED",
    "CS",
    "CS-L",
    "OLD",
  ]);
  expect(subjects.find((s) => s.code === "CS-L")?.totals).toMatchObject({
    attended: 2,
    held: 2,
    percentage: 1,
  });
  expect(subjects.find((s) => s.code === "CS")?.totals).toMatchObject({
    percentage: 0,
    classesToAttend: 3,
  });
  expect(subjects.find((s) => s.code === "OLD")?.totals).toBeUndefined();
  expect(subjects.find((s) => s.code === "CLOSED")?.totals).toBeUndefined();
});
test("latest correction changes recovery to safe leaves without pricing a lab as one or counting an unmarked class", () => {
  const corrected = { ...absent, status: "present" as const, revision: 2 };
  const result = attendanceTotals(
    [lab, theory],
    [{ ...planned, subject_code: "OTHER" }],
    [present, corrected],
    [present, corrected],
  );
  expect(result.overall).toMatchObject({
    attended: 3,
    held: 3,
    percentage: 1,
    safeLeaves: 1,
    classesToAttend: 0,
  });
  expect(result.subjects).toHaveLength(3);
});
test("uncoded subjects are not combined by name, and 3/4 meets the target", () => {
  const third = {
    ...absent,
    original_date: "2026-12-14",
    effective_date: "2026-12-14",
    status: "present" as const,
  };
  const rows = [present, absent, third];
  const result = attendanceTotals(
    [
      { ...theory, code: null },
      { ...lab, code: null, name: theory.name },
    ],
    [],
    rows,
    rows,
  );
  expect(result.subjects).toHaveLength(4);
  expect(result.overall).toMatchObject({
    percentage: 0.75,
    classesToAttend: 0,
    safeLeaves: 0,
  });
});
