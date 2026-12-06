import { expect, test } from "vitest";
import {
  academicSectionInputSchema,
  timetableVersionInputSchema,
  timetableEntryInputSchema,
  timetableExceptionInputSchema,
  timetableSaveRequestSchema,
  timetableSaveResultSchema,
} from "./index";

const id = "00000000-0000-4000-8000-000000000001";
const scope = { semester_id: id, section_id: id, version_id: id };
const entry = {
  ...scope,
  subject_label: "Synthetic lab",
  weekday: 1,
  starts_at: "13:00",
  ends_at: "15:00",
  attendance_units: 2,
  faculty: null,
  room: null,
};
const exception = {
  ...scope,
  entry_id: id,
  kind: "reschedule",
  recurrence_mode: "once",
  starts_on: "2027-01-04",
  ends_on_exclusive: "2027-01-05",
  teaching_effect: "reschedule",
  replacement_on: "2027-01-05",
  replacement_starts_at: "13:00",
  replacement_ends_at: "15:00",
  reason: "Synthetic move",
};

test("allows unknown faculty/room and unlinked subjects without adding academic credits", () => {
  expect(timetableEntryInputSchema.parse(entry).faculty).toBeNull();
  expect(timetableEntryInputSchema.parse(entry).subject_id).toBeUndefined();
  expect(
    academicSectionInputSchema.parse({ semester_id: id, label: "A" }).label,
  ).toBe("A");
  expect(
    timetableEntryInputSchema.safeParse({ ...entry, credits: 2 }).success,
  ).toBe(false);
});
test("draft versions allow unknown term dates; activation requires explicit ranges and timezone", () => {
  const version = {
    semester_id: id,
    section_id: id,
    label: "Draft",
    timezone: "Asia/Kolkata",
  };
  expect(timetableVersionInputSchema.safeParse(version).success).toBe(true);
  for (const change of [
    { status: "active" },
    { timezone: "Unknown/Place" },
    { starts_on: "2027-02-01", ends_on_exclusive: "2027-01-04" },
  ])
    expect(
      timetableVersionInputSchema.safeParse({ ...version, ...change }).success,
    ).toBe(false);
});
test("validates local times, units, weekdays and protected fields", () => {
  for (const change of [
    { weekday: 0 },
    { weekday: 8 },
    { attendance_units: 1.5 },
    { attendance_units: 0 },
    { starts_at: "13:00:30" },
    { starts_at: "24:00" },
    { ends_at: "12:00" },
    { subject_label: "   " },
    { user_id: id },
  ])
    expect(
      timetableEntryInputSchema.safeParse({ ...entry, ...change }).success,
    ).toBe(false);
});
test("reschedule contract requires a single original date and a complete replacement", () => {
  expect(timetableExceptionInputSchema.safeParse(exception).success).toBe(true);
  for (const change of [
    { replacement_on: null },
    { replacement_ends_at: "12:00" },
    { recurrence_mode: "range" },
    { ends_on_exclusive: "2027-01-06" },
    { kind: "holiday" },
    { reason: "" },
  ])
    expect(
      timetableExceptionInputSchema.safeParse({ ...exception, ...change })
        .success,
    ).toBe(false);
});
test("bounded weekly exceptions require an entry and interval; exam days do not imply cancellation", () => {
  const weekly = {
    ...scope,
    entry_id: id,
    kind: "cancellation",
    teaching_effect: "cancel",
    recurrence_mode: "weekly",
    interval_weeks: 2,
    starts_on: "2027-01-04",
    ends_on_exclusive: "2027-01-25",
    reason: "Synthetic recurring change",
  };
  expect(timetableExceptionInputSchema.safeParse(weekly).success).toBe(true);
  for (const change of [
    { interval_weeks: null },
    { interval_weeks: 0 },
    { entry_id: null },
  ])
    expect(
      timetableExceptionInputSchema.safeParse({ ...weekly, ...change }).success,
    ).toBe(false);
  expect(
    timetableExceptionInputSchema.safeParse({
      ...weekly,
      kind: "exam_day",
      teaching_effect: "none",
    }).success,
  ).toBe(true);
});
test("RPC envelope distinguishes creates from partial revision-checked patches", () => {
  const request = {
    p_entity: "timetable_entries",
    p_id: id,
    p_expected_revision: 0,
    p_data: entry,
  };
  expect(timetableSaveRequestSchema.safeParse(request).success).toBe(true);
  expect(
    timetableSaveRequestSchema.safeParse({
      ...request,
      p_data: { room: "432 A" },
      p_expected_revision: 1,
    }).success,
  ).toBe(true);
  for (const change of [
    { p_expected_revision: -1 },
    { p_data: { room: "432 A" } },
    { p_data: { ...entry, revision: 99 } },
    { p_entity: "calendar_revisions" },
  ])
    expect(
      timetableSaveRequestSchema.safeParse({ ...request, ...change }).success,
    ).toBe(false);
});
test("conflict responses cannot masquerade as applied writes", () => {
  expect(
    timetableSaveResultSchema.safeParse({
      applied: false,
      record: null,
      warnings: [
        { code: "entry_overlap", record_id: id, requires_resolution: false },
      ],
    }).success,
  ).toBe(true);
  expect(
    timetableSaveResultSchema.safeParse({
      applied: true,
      record: null,
      warnings: [],
    }).success,
  ).toBe(false);
});
