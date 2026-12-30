import { expect, test } from "vitest";
import { aggregateMarks, canMarkDate, type UnitMark } from "./index";
function mark(
  id: string,
  status: UnitMark["status"],
  units = 1,
  code = "CS",
): UnitMark {
  return {
    entry_id: id,
    original_date: "2026-12-07",
    effective_date: "2026-12-07",
    subject_code: code,
    revision: 1,
    status,
    units_snapshot: units,
  };
}
test("unmarked and cancelled never increase held or absent units", () => {
  const rows = [
    mark("a", "present", 2),
    mark("b", "absent"),
    mark("c", null, 2),
    mark("d", "cancelled", 2),
  ];
  const summary = aggregateMarks(rows);
  expect(summary.overall).toMatchObject({
    attended: 2,
    held: 3,
    classesToAttend: 1,
    safeLeaves: 0,
  });
  expect((summary.overall.percentage! * 100).toFixed(2)).toBe("66.67");
  expect(aggregateMarks([...rows, mark("e", null, 4)])).toEqual(summary);
  expect(
    aggregateMarks([mark("f", null), mark("g", "cancelled")]).overall,
  ).toMatchObject({ held: 0, attended: 0, percentage: null, safeLeaves: null });
});
test("75% boundary and per-code units without averaging percentages", () => {
  const rows = [
    mark("a", "present", 2, " cs-L "),
    mark("b", "present", 1, "CS-L"),
    mark("c", "absent"),
  ];
  const result = aggregateMarks(rows);
  expect(result.overall).toMatchObject({
    percentage: 0.75,
    safeLeaves: 0,
    classesToAttend: 0,
  });
  expect(result.byCode.get("CS-L")).toMatchObject({
    attended: 3,
    held: 3,
    safeLeaves: 1,
  });
  expect(result.byCode.get("CS")).toMatchObject({ attended: 0, held: 1 });
  expect(aggregateMarks(rows, 0.8).overall.classesToAttend).toBe(1);
});
test("reschedules keep original identity, newest revision wins even after cancellation", () => {
  const first = mark("id", "absent", 2),
    moved = {
      ...first,
      status: "present" as const,
      effective_date: "2026-12-08",
      revision: 2,
    };
  const next = {
    ...first,
    original_date: "2026-12-14",
    effective_date: "2026-12-14",
  };
  expect(
    aggregateMarks([first, moved, first, moved, next]).overall,
  ).toMatchObject({ held: 4, attended: 2 });
  expect(
    aggregateMarks([moved, { ...moved, revision: 3, status: "cancelled" }])
      .overall.held,
  ).toBe(0);
  expect(() =>
    aggregateMarks([first, { ...first, status: "present" }]),
  ).toThrow();
  expect(() => aggregateMarks([mark("bad", "present", 0)])).toThrow();
  expect(() => aggregateMarks([mark("bad", "absent", 1.5)])).toThrow();
  expect(() => aggregateMarks([mark("bad", "present", 1, " ")])).toThrow();
});
test("marking uses effective class date at timetable midnight", () => {
  const now = new Date("2026-12-06T18:30:00Z");
  expect(canMarkDate("2026-12-07", "Asia/Kolkata", now)).toBe(true);
  expect(canMarkDate("2026-12-07", "America/New_York", now)).toBe(false);
  expect(canMarkDate("2026-12-08", "Asia/Kolkata", now)).toBe(false);
  expect(canMarkDate("2026-12-05", "UTC", now)).toBe(true);
  expect(() => canMarkDate("2026-02-30", "UTC", now)).toThrow();
});
