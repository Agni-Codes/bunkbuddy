import { expect, test } from "vitest";
import {
  markingRow,
  bulkTargets,
  markCommand,
  type MarkingData,
} from "./marking";
import type {
  AttendanceMark,
  AcademicEvent,
  TimetableExceptionRow,
} from "@bunkbuddy/shared";

const date = "2026-12-07",
  now = new Date("2026-12-08T12:00:00Z");
const entry = {
  id: "class",
  subject_code: " Lab ",
  subject_id: "s",
  subject_label: "Lab",
  user_id: "a",
  semester_id: "sem",
  section_id: "sec",
  version_id: "v",
  revision: 4,
  starts_at: "09:00:00",
  ends_at: "11:00:00",
  attendance_units: 2,
  weekday: 1,
};
const version = {
  id: "v",
  section_id: "sec",
  status: "active",
  starts_on: "2026-01-01",
  ends_on_exclusive: "2027-01-01",
  timezone: "Asia/Kolkata",
  revision: 3,
};
const subject = {
  id: "s",
  name: "Research",
  user_id: "a",
  semester_id: "sem",
  code: "LAB",
};
const data = {
  entries: [entry],
  versions: [version],
  subjects: [subject],
  exceptions: [],
  events: [],
  marks: [],
} as unknown as MarkingData;
const exam = {
  category: "exam",
  user_id: "a",
  semester_id: "sem",
  reviewed_by: "a",
  reviewed_at: "reviewed",
  exam_date_confirmed_by: "a",
  exam_date_confirmed_at: "confirmed",
  calendar_status: "active",
  starts_on: date,
  ends_on_exclusive: "2026-12-08",
  subject_label: " lab ",
  start_time: "10:00",
  end_time: "11:30",
} as AcademicEvent;
const saved = {
  entry_id: "class",
  original_date: date,
  effective_date: date,
  original_starts_at: "09:00:00",
  original_ends_at: "11:00:00",
  starts_at: "09:00:00",
  ends_at: "11:00:00",
  exception_id: null,
  units_snapshot: 2,
  revision: 7,
  subject_code: "LAB",
  subject_name: "Research",
  subject_id: "s",
  status: "absent",
  slot_peers: [],
  original_slot_peers: [],
} as unknown as AttendanceMark;
const move = {
  id: "move",
  entry_id: entry.id,
  version_id: "v",
  teaching_effect: "reschedule",
  starts_on: date,
  ends_on_exclusive: "2026-12-08",
  replacement_on: "2026-12-08",
  replacement_starts_at: "11:00:00",
  replacement_ends_at: "13:00:00",
  revision: 2,
} as TimetableExceptionRow;
function row(change: Partial<MarkingData> = {}, day = date) {
  return markingRow({ ...data, ...change }, entry.id, day, now)!;
}
test("reviewed closures and only matching, confirmed and overlapping individual exams block marking", () => {
  for (const category of ["holiday", "vacation", "closure"] as const)
    expect(row({ events: [{ ...exam, category }] }).reason).toBeTruthy();
  expect(row({ events: [exam] }).reason).toMatch(/exam/i);
  for (const patch of [
    { category: "exam_period" as const },
    { start_time: "11:00" },
    { end_time: "09:00" },
    { end_time: null },
    { start_time: null },
    { exam_date_confirmed_at: null },
    { exam_date_confirmed_by: "b" },
    { subject_label: "LAB2" },
    { reviewed_by: "b" },
    { calendar_status: "withdrawn" as const },
    { ends_on_exclusive: date },
  ])
    expect(row({ events: [{ ...exam, ...patch }] }).reason).toBeNull();
});
test("exam names cannot trump a code or ambiguous match", () => {
  const events = [{ ...exam, subject_label: "Research" }];
  expect(row({ events }).reason).toMatch(/exam/i);
  for (const code of ["Research", "OTHER"])
    expect(
      row({
        events,
        subjects: [
          ...data.subjects,
          { ...data.subjects[0], id: "other", code },
        ],
      }).reason,
    ).toBeNull();
});
test("no future, cancelled, unlinked or overlapping schedule can enter the bulk action", () => {
  const open = row();
  const future = row({}, "2026-12-14");
  const cancelled = row({
    exceptions: [{ ...move, teaching_effect: "cancel" }],
  });
  const noLink = row({ subjects: [] });
  const overlap = row({
    entries: [...data.entries, { ...data.entries[0], id: "other" }],
  });
  const manual = row({ marks: [{ ...saved, status: "cancelled" }] });
  const anotherDate = { ...open, date: "2026-12-06" };
  expect([future, cancelled, noLink, overlap].every((r) => r.reason)).toBe(
    true,
  );
  expect(open.mark).toBeUndefined();
  expect(
    bulkTargets(
      [open, open, future, cancelled, noLink, overlap, manual, anotherDate],
      date,
      "present",
    ),
  ).toEqual([open]);
  expect(bulkTargets([row({ marks: [saved] })], date, "absent")).toHaveLength(
    0,
  );
  expect(() => markCommand(future, "present")).toThrow();
});
test("historical correction uses frozen context even when the live entry changed or was retired", () => {
  const changed = {
    ...data.entries[0],
    deleted_at: "retired",
    subject_code: "NEW",
    subject_id: null,
    attendance_units: 1,
    starts_at: "16:00:00",
    ends_at: "17:00:00",
  };
  const current = row({
    marks: [saved],
    entries: [changed],
    versions: [{ ...data.versions[0], status: "archived" }],
  });
  expect(current).toMatchObject({
    reason: null,
    code: "LAB",
    units: 2,
    start: "09:00",
    reconcile: false,
  });
  expect(markCommand(current, "present")).toEqual({
    p_entry_id: "class",
    p_original_date: date,
    p_status: "present",
    p_entry_revision: 4,
    p_version_revision: 3,
    p_expected_revision: 7,
    p_exception_id: null,
    p_exception_revision: null,
    p_reconcile: false,
  });
  expect(
    row({ marks: [saved], events: [exam], entries: [changed] }).reason,
  ).toMatch(/exam/i);
});
test("weekly cancellations block only their weeks and preserve historical marks", () => {
  const exceptions = [
    {
      ...move,
      recurrence_mode: "weekly" as const,
      teaching_effect: "cancel" as const,
      interval_weeks: 2,
      starts_on: "2026-11-23",
    },
  ];
  expect(row({ exceptions, marks: [saved] })).toMatchObject({
    reason: "Cancelled in the timetable.",
    mark: saved,
  });
  expect(row({ exceptions }, "2026-11-30").reason).toBeNull();
  expect(row({ exceptions: [...exceptions, move] }).reason).toMatch(
    /conflicting/,
  );
});
test("the later of the server and timetable midnights opens a new class date", () => {
  const at = (zone: string, instant: string) =>
    markingRow(
      { ...data, versions: [{ ...data.versions[0], timezone: zone }] },
      entry.id,
      date,
      new Date(instant),
    )?.reason;
  expect(at("Asia/Tokyo", "2026-12-06T18:29:59Z")).toMatch(/Future/);
  expect(at("UTC", "2026-12-06T18:30:00Z")).toMatch(/Future/);
  expect(at("Asia/Kolkata", "2026-12-06T18:30:00Z")).toBeNull();
});
test("moves use original identity, updated exception revision and explicit reconciliation", () => {
  const otherCancel = {
    ...move,
    id: "other",
    teaching_effect: "cancel" as const,
    starts_on: "2026-12-08",
    ends_on_exclusive: "2026-12-09",
  };
  const changed = row({
    marks: [saved],
    exceptions: [move, otherCancel],
    events: [exam],
  });
  expect(changed).toMatchObject({
    reason: null,
    date: "2026-12-08",
    reconcile: true,
  });
  expect(bulkTargets([changed], changed.date, "present")).toEqual([]);
  expect(markCommand(changed, "absent")).toMatchObject({
    p_exception_id: "move",
    p_exception_revision: 2,
    p_original_date: date,
    p_reconcile: true,
  });
  expect(
    row({ exceptions: [move, { ...otherCancel, entry_id: null }] }).reason,
  ).toBeTruthy();
  expect(
    row({
      marks: [{ ...saved, exception_id: "move", effective_date: "2026-12-08" }],
    }).reconcile,
  ).toBe(true);
});
