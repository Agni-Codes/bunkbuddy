import { describe, expect, test } from "vitest";
import {
  addCalendarDays,
  calendarDay,
  isoWeekday,
  localCalendarDate,
  projectTimetableWeek,
  weekStart,
  type ScheduleException,
  type WeeklyEntry,
} from "./timetable";
const entry: WeeklyEntry = {
  id: "a",
  subject_label: "Synthetic lab",
  weekday: 1,
  starts_at: "13:00:00",
  ends_at: "15:00:00",
  faculty: null,
  room: null,
  attendance_units: 2,
  deleted_at: null,
};
const range = { starts_on: null, ends_on_exclusive: null };
const exception = (
  extra: Partial<ScheduleException> = {},
): ScheduleException => ({
  id: "x",
  entry_id: "a",
  kind: "cancellation",
  recurrence_mode: "once",
  starts_on: "2027-01-04",
  ends_on_exclusive: "2027-01-05",
  interval_weeks: null,
  teaching_effect: "cancel",
  replacement_on: null,
  replacement_starts_at: null,
  replacement_ends_at: null,
  replacement_faculty: null,
  replacement_room: null,
  reason: "Synthetic change",
  deleted_at: null,
  ...extra,
});
describe("date-only timetable projection", () => {
  test("validates calendar dates, leap years and integer offsets", () => {
    expect(addCalendarDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addCalendarDays("2027-01-01", -1)).toBe("2026-12-31");
    for (const date of ["2027-02-29", "2027-13-01", "bad", "2027-1-1"])
      expect(() => calendarDay(date)).toThrow(RangeError);
    expect(() => addCalendarDays("2027-01-01", 0.5)).toThrow(RangeError);
    expect(isoWeekday("2027-01-10")).toBe(7);
    expect(weekStart("2027-01-10")).toBe("2027-01-04");
    expect(
      localCalendarDate(new Date("2027-01-03T20:00:00Z"), "Asia/Kolkata"),
    ).toBe("2027-01-04");
    expect(
      localCalendarDate(new Date("2027-01-03T20:00:00Z"), "America/New_York"),
    ).toBe("2027-01-03");
  });
  test("keeps explicit units, separate lab/theory, null details and chronological ordering", () => {
    const rows = projectTimetableWeek(
      [
        entry,
        {
          ...entry,
          id: "b",
          subject_label: "Theory",
          starts_at: "08:00",
          attendance_units: 1,
        },
        { ...entry, id: "deleted", deleted_at: "x" },
      ],
      [],
      "2027-01-05",
      range,
    );
    expect(
      rows.map((r) => [r.entryId, r.units, r.faculty, r.room, r.status]),
    ).toEqual([
      ["b", 1, null, null, "scheduled"],
      ["a", 2, null, null, "scheduled"],
    ]);
    expect(
      projectTimetableWeek([entry], [], "2027-01-04", {
        starts_on: "2027-01-05",
        ends_on_exclusive: "2027-01-11",
      }),
    ).toEqual([]);
    expect(
      projectTimetableWeek([entry], [], "2027-01-11", {
        starts_on: "2027-01-04",
        ends_on_exclusive: "2027-01-11",
      }),
    ).toEqual([]);
  });
  test("applies only live scoped exceptions and explicit teaching effects", () => {
    const ignored = [
      exception({ deleted_at: "x" }),
      exception({ entry_id: "other" }),
      exception({ starts_on: "2027-01-05" }),
      exception({ ends_on_exclusive: "2027-01-04" }),
    ];
    const rows = projectTimetableWeek(
      [entry],
      [
        ...ignored,
        exception({
          id: "note",
          entry_id: null,
          kind: "holiday",
          teaching_effect: "none",
        }),
      ],
      "2027-01-04",
      range,
    );
    expect(rows[0].status).toBe("scheduled");
    expect(rows[0].notes).toEqual(["Synthetic change"]);
    expect(
      projectTimetableWeek(
        [entry],
        [exception({ entry_id: null, kind: "closure" })],
        "2027-01-04",
        range,
      )[0].status,
    ).toBe("cancelled");
    expect(
      projectTimetableWeek(
        [entry],
        [exception(), exception({ id: "second" })],
        "2027-01-04",
        range,
      )[0].status,
    ).toBe("unresolved");
  });
  test("recurs every N weeks until exclusive end, without timezone arithmetic", () => {
    const x = exception({
      recurrence_mode: "weekly",
      interval_weeks: 2,
      ends_on_exclusive: "2027-02-01",
    });
    expect(
      projectTimetableWeek([entry], [x], "2027-01-04", range)[0].status,
    ).toBe("cancelled");
    expect(
      projectTimetableWeek([entry], [x], "2027-01-11", range)[0].status,
    ).toBe("scheduled");
    expect(
      projectTimetableWeek([entry], [x], "2027-01-18", range)[0].status,
    ).toBe("cancelled");
    expect(
      projectTimetableWeek([entry], [x], "2027-02-01", range)[0].status,
    ).toBe("scheduled");
    for (const interval of [null, 0, -1, 1.5])
      expect(() =>
        projectTimetableWeek(
          [entry],
          [{ ...x, interval_weeks: interval }],
          "2027-01-04",
          range,
        ),
      ).toThrow(RangeError);
  });
  test("reschedules exactly once including original outside viewed week and inherits unknown details", () => {
    const x = exception({
      kind: "reschedule",
      teaching_effect: "reschedule",
      replacement_on: "2027-01-12",
      replacement_starts_at: "09:00:00",
      replacement_ends_at: "11:00:00",
    });
    expect(
      projectTimetableWeek([entry], [x], "2027-01-04", range)[0].status,
    ).toBe("moved");
    const rows = projectTimetableWeek([entry], [x], "2027-01-12", range);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      date: "2027-01-12",
      originalDate: "2027-01-04",
      start: "09:00",
      end: "11:00",
      units: 2,
      status: "replacement",
      faculty: null,
      room: null,
    });
    expect(
      projectTimetableWeek(
        [entry],
        [{ ...x, replacement_faculty: "Known", replacement_room: "432" }],
        "2027-01-12",
        range,
      )[1],
    ).toMatchObject({ faculty: "Known", room: "432" });
    for (const bad of [
      { ...x, deleted_at: "x" },
      { ...x, replacement_on: null },
      { ...x, entry_id: "missing" },
      { ...x, starts_on: "2027-01-05" },
      { ...x, replacement_starts_at: null },
      { ...x, replacement_ends_at: null },
    ])
      expect(
        projectTimetableWeek([entry], [bad], "2027-01-12", range).filter(
          (r) => r.status === "replacement",
        ),
      ).toEqual([]);
    expect(
      projectTimetableWeek([entry], [x], "2027-01-12", {
        starts_on: "2027-01-05",
        ends_on_exclusive: null,
      }).some((r) => r.status === "replacement"),
    ).toBe(false);
    expect(
      projectTimetableWeek([entry], [x], "2027-01-12", {
        starts_on: null,
        ends_on_exclusive: "2027-01-12",
      }).some((r) => r.status === "replacement"),
    ).toBe(false);
    expect(
      projectTimetableWeek(
        [entry],
        [x, exception({ id: "conflict" })],
        "2027-01-12",
        range,
      ).some((r) => r.status === "replacement"),
    ).toBe(false);
    expect(
      projectTimetableWeek(
        [entry],
        [{ ...x, teaching_effect: "none" }],
        "2027-01-12",
        range,
      ).some((r) => r.status === "replacement"),
    ).toBe(false);
  });
});
