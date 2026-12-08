import { expect, test } from "vitest";
import {
  calendarWindow,
  navigateCalendar,
  calendarToday,
  projectAcademicCalendar,
  filterCalendar,
  type CalendarVersion,
  type CalendarEntry,
  type CalendarException,
  type CalendarEvent,
} from "./calendar";
const version: CalendarVersion = {
  id: "v",
  user_id: "alice",
  semester_id: "s",
  section_id: "a",
  timezone: "Asia/Kolkata",
  status: "active",
  starts_on: "2028-02-01",
  ends_on_exclusive: "2028-04-01",
  deleted_at: null,
};
const entry: CalendarEntry = {
  id: "e",
  user_id: "alice",
  semester_id: "s",
  section_id: "a",
  version_id: "v",
  subject_id: null,
  subject_code: "SYN-1",
  subject_label: "Synthetic theory",
  weekday: 1,
  starts_at: "09:00",
  ends_at: "10:00",
  faculty: null,
  room: null,
  attendance_units: 1,
  deleted_at: null,
};
const exception: CalendarException = {
  id: "x",
  user_id: "alice",
  semester_id: "s",
  section_id: "a",
  version_id: "v",
  entry_id: "e",
  kind: "cancellation",
  recurrence_mode: "weekly",
  starts_on: "2028-02-07",
  ends_on_exclusive: "2028-03-28",
  interval_weeks: 2,
  teaching_effect: "cancel",
  replacement_on: null,
  replacement_starts_at: null,
  replacement_ends_at: null,
  replacement_faculty: null,
  replacement_room: null,
  reason: "Synthetic exception",
  deleted_at: null,
};
const event: CalendarEvent = {
  id: "ev",
  user_id: "alice",
  semester_id: "s",
  title: "Synthetic holiday",
  category: "holiday",
  starts_on: "2028-02-07",
  ends_on_exclusive: "2028-02-08",
  start_time: null,
  end_time: null,
  reviewed_by: "alice",
  reviewed_at: "2028-02-01T00:00:00Z",
  exam_date_confirmed_by: null,
  exam_date_confirmed_at: null,
};
function project(
  p: Partial<Parameters<typeof projectAcademicCalendar>[0]> = {},
) {
  return projectAcademicCalendar({
    owner: "alice",
    semester: "s",
    section: "a",
    timezone: "Asia/Kolkata",
    start: "2028-02-07",
    end: "2028-02-14",
    versions: [version],
    entries: [entry],
    exceptions: [],
    events: [],
    ...p,
  });
}
test("day, Monday week and fixed six-week month windows use civil dates across leap and year boundaries", () => {
  expect(calendarWindow("today", "2028-02-29")).toEqual({
    start: "2028-02-29",
    end: "2028-03-01",
  });
  expect(calendarWindow("week", "2028-01-01")).toEqual({
    start: "2027-12-27",
    end: "2028-01-03",
  });
  expect(calendarWindow("month", "2028-02-29")).toEqual({
    start: "2028-01-31",
    end: "2028-03-13",
  });
  expect(navigateCalendar("today", "2028-02-29", 1)).toBe("2028-03-01");
  expect(navigateCalendar("week", "2028-01-01", -1)).toBe("2027-12-25");
  expect(navigateCalendar("month", "2028-01-31", 1)).toBe("2028-02-29");
  expect(navigateCalendar("month", "2029-03-31", -1)).toBe("2029-02-28");
  expect(navigateCalendar("month", "0099-12-31", 1)).toBe("0100-01-31");
  expect(() => navigateCalendar("month", "9999-12-31", 1)).toThrow();
  expect(() => calendarWindow("week", "2028-02-30")).toThrow();
});
test("today uses the chosen IANA timezone, including midnight and DST without shifting date-only evidence", () => {
  expect(calendarToday(new Date("2028-02-06T19:00:00Z"), "Asia/Kolkata")).toBe(
    "2028-02-07",
  );
  expect(
    calendarToday(new Date("2028-03-12T06:59:59Z"), "America/New_York"),
  ).toBe("2028-03-12");
  expect(
    calendarToday(new Date("2028-03-12T07:00:00Z"), "America/New_York"),
  ).toBe("2028-03-12");
  expect(
    calendarToday(new Date("2028-02-07T01:00:00Z"), "America/Los_Angeles"),
  ).toBe("2028-02-06");
  expect(() => calendarToday(new Date(), "not-a-zone")).toThrow();
  expect(
    project({ events: [event] }).items.find((i) => i.origin === "academic")
      ?.date,
  ).toBe("2028-02-07");
});
test("range bounds, semester, owner, section, version ownership and lifecycle all constrain occurrences", () => {
  expect(() => project({ end: "2028-02-07" })).toThrow("1–42");
  expect(() => project({ end: "2028-04-01" })).toThrow("1–42");
  expect(project({ start: "2028-01-01", end: "2028-01-08" }).items).toEqual([]);
  expect(project({ start: "2028-04-01", end: "2028-04-08" }).items).toEqual([]);
  for (const patch of [
    { user_id: "bob" },
    { semester_id: "different" },
    { section_id: "b" },
    { deleted_at: "now" },
    { status: "archived" },
  ])
    expect(project({ versions: [{ ...version, ...patch }] }).items).toEqual([]);
  for (const patch of [
    { user_id: "bob" },
    { semester_id: "different" },
    { section_id: "b" },
    { deleted_at: "now" },
    { version_id: "unknown" },
  ])
    expect(project({ entries: [{ ...entry, ...patch }] }).items).toEqual([]);
  expect(
    project({ versions: [{ ...version, status: "draft" }] }).items,
  ).toEqual([]);
  const draft = project({
    versions: [
      { ...version, status: "draft", starts_on: null, ends_on_exclusive: null },
    ],
    includeDrafts: true,
  }).items[0];
  expect(draft.verification).toBe("draft");
  expect(
    project({ versions: [{ ...version, timezone: "UTC" }] }),
  ).toMatchObject({
    items: [],
    warnings: [expect.stringContaining("another timezone")],
  });
  expect(project({ section: "*" }).items).toHaveLength(1);
});
test("recurrence, cancellations, moved originals and cross-week replacements preserve attendance units", () => {
  const items = project({ end: "2028-03-06", exceptions: [exception] }).items;
  expect(items.map((i) => [i.date, i.status])).toEqual([
    ["2028-02-07", "cancelled"],
    ["2028-02-14", "scheduled"],
    ["2028-02-21", "cancelled"],
    ["2028-02-28", "scheduled"],
  ]);
  const moved = {
    ...exception,
    kind: "reschedule",
    recurrence_mode: "once",
    interval_weeks: null,
    ends_on_exclusive: "2028-02-08",
    teaching_effect: "reschedule",
    replacement_on: "2028-02-15",
    replacement_starts_at: "11:00",
    replacement_ends_at: "13:00",
  };
  const result = project({
    end: "2028-02-21",
    entries: [
      { ...entry, subject_label: "Synthetic lab", attendance_units: 2 },
    ],
    exceptions: [moved],
  }).items;
  expect(result.filter((i) => i.status === "replacement")).toMatchObject([
    {
      date: "2028-02-15",
      originalDate: "2028-02-07",
      units: 2,
      start: "11:00",
    },
  ]);
  expect(result.find((i) => i.date === "2028-02-07")?.status).toBe("moved");
  expect(result.filter((i) => i.date === "2028-02-15")).toHaveLength(1);
  const next = project({
    start: "2028-02-14",
    end: "2028-02-21",
    exceptions: [moved],
  }).items;
  expect(next.filter((i) => i.status === "replacement")).toHaveLength(1);
  const conflict = project({
    exceptions: [exception, { ...exception, id: "x2" }],
  }).items[0];
  expect(conflict.status).toBe("unresolved");
  expect(conflict.conflicts).toContain(
    "Multiple teaching exceptions require review.",
  );
});
test("whole-section closures and exam-day notes display on classless days without creating invented classes", () => {
  const closure = {
    ...exception,
    entry_id: null,
    kind: "closure",
    recurrence_mode: "range",
    interval_weeks: null,
    starts_on: "2028-02-05",
    ends_on_exclusive: "2028-02-09",
  };
  const result = project({
    exceptions: [
      closure,
      closure,
      {
        ...closure,
        id: "exam",
        kind: "exam_day",
        starts_on: "2028-02-12",
        ends_on_exclusive: "2028-02-13",
      },
    ],
  }).items;
  expect(result.filter((i) => i.origin === "exception")).toHaveLength(3);
  expect(result.find((i) => i.kind === "class")?.status).toBe("cancelled");
  expect(result.find((i) => i.kind === "exam")).toMatchObject({
    date: "2028-02-12",
    verification: "manual",
    units: null,
  });
  expect(
    project({
      exceptions: [
        { ...exception, entry_id: "unknown" },
        { ...exception, user_id: "bob" },
      ],
    }).items[0].status,
  ).toBe("scheduled");
});
test("known aliases collapse only identical slots, preserving separate theory/lab streams and unknown identities", () => {
  const alias = { ...entry, id: "alias", subject_label: "Same subject alias" };
  const grouped = project({
    entries: [
      entry,
      entry,
      alias,
      { ...alias, id: "lab", subject_label: "Synthetic laboratory" },
    ],
  }).items;
  expect(grouped).toHaveLength(2);
  expect(grouped[0].entryIds).toHaveLength(2);
  expect(grouped[0].aliases).toContain("Same subject alias");
  expect(grouped[0].units).toBe(1);
  expect(
    project({
      entries: [
        { ...entry, subject_code: null },
        { ...alias, subject_code: null },
      ],
    }).items,
  ).toHaveLength(2);
  expect(
    project({
      entries: [
        { ...entry, subject_id: "known", subject_code: null },
        { ...alias, subject_id: "known", subject_code: "different" },
      ],
    }).items,
  ).toHaveLength(1);
  expect(
    project({
      entries: [
        entry,
        { ...alias, faculty: "Other" },
        { ...alias, id: "different-unit", attendance_units: 2 },
      ],
    }).items,
  ).toHaveLength(3);
  expect(
    project({
      entries: [entry, { ...alias, subject_label: entry.subject_label }],
    }).items[0].aliases,
  ).toHaveLength(1);
});
test("accepted active events only, exam verification is personal, date ranges are not fabricated exam appointments", () => {
  const exam = {
    ...event,
    id: "exam",
    title: "Synthetic exam window",
    category: "exam_period",
    ends_on_exclusive: "2028-02-10",
    start_time: "09:00",
    end_time: "10:00",
  };
  const result = project({
    events: [
      event,
      event,
      exam,
      {
        ...exam,
        id: "confirmed",
        category: "exam",
        ends_on_exclusive: "2028-02-08",
        exam_date_confirmed_by: "alice",
        exam_date_confirmed_at: "now",
      },
    ],
  }).items;
  expect(result.filter((i) => i.recordId === "ev")).toHaveLength(1);
  expect(result.filter((i) => i.recordId === "exam")).toHaveLength(3);
  expect(result.find((i) => i.recordId === "exam")).toMatchObject({
    verification: "exam-window",
    notes: [expect.stringContaining("source timezone not recorded")],
    rangeEnd: "2028-02-10",
  });
  expect(result.find((i) => i.recordId === "confirmed")?.verification).toBe(
    "exam-confirmed",
  );
  for (const patch of [
    { user_id: "bob" },
    { semester_id: "other" },
    { reviewed_by: "bob" },
    { reviewed_at: "" },
    { calendar_status: "withdrawn" },
  ])
    expect(
      project({ entries: [], events: [{ ...event, ...patch }] }).items,
    ).toEqual([]);
  expect(
    project({
      events: [
        {
          ...event,
          starts_on: "2028-02-02",
          ends_on_exclusive: "2028-02-08",
          category: "other",
        },
      ],
    }).items.find((i) => i.origin === "academic"),
  ).toMatchObject({ date: "2028-02-07", kind: "other" });
  expect(() =>
    project({ events: [{ ...event, ends_on_exclusive: event.starts_on }] }),
  ).toThrow("Invalid accepted event range");
});
test("conflicts survive filtering, do not alter inputs and respect independent sections and resources", () => {
  const input = structuredClone({
    versions: [
      version,
      { ...version, id: "v2" },
      { ...version, id: "b", section_id: "b" },
    ],
    entries: [
      entry,
      { ...entry, id: "v2-e", version_id: "v2" },
      { ...entry, id: "b-e", version_id: "b", section_id: "b" },
    ],
    events: [event],
  });
  const snapshot = structuredClone(input);
  const result = project({ ...input, section: "*" });
  expect(input).toEqual(snapshot);
  const classes = filterCalendar(result.items, ["class"]);
  expect(classes).toHaveLength(3);
  expect(
    classes.every((i) => i.conflicts.some((c) => c.includes("holiday"))),
  ).toBe(true);
  expect(
    classes.filter((i) =>
      i.conflicts.some((c) => c.includes("Classes overlap")),
    ),
  ).toHaveLength(2);
  expect(filterCalendar(result.items, [])).toEqual([]);
  const resource = project({
    section: "*",
    versions: [version, { ...version, id: "b", section_id: "b" }],
    entries: [
      { ...entry, faculty: "Known" },
      {
        ...entry,
        id: "b-e",
        version_id: "b",
        section_id: "b",
        faculty: "Known",
      },
    ],
  }).items;
  expect(resource.every((i) => i.conflicts.length)).toBe(true);
  const room = project({
    entries: [
      { ...entry, room: "432" },
      { ...entry, id: "room", room: "432", section_id: "b", version_id: "b" },
    ],
    versions: [version, { ...version, id: "b", section_id: "b" }],
    section: "*",
  }).items;
  expect(room.every((i) => i.conflicts.length)).toBe(true);
  expect(
    project({
      entries: [
        entry,
        { ...entry, id: "later", starts_at: "10:00", ends_at: "11:00" },
      ],
    }).items.every((i) => !i.conflicts.length),
  ).toBe(true);
});

test("oversized local projections fail explicitly instead of silently truncating", () => {
  const events = Array.from({ length: 120 }, (_, i) => ({
    ...event,
    id: String(i),
    starts_on: "2028-02-01",
    ends_on_exclusive: "2028-04-01",
  }));
  expect(() =>
    project({ start: "2028-02-01", end: "2028-03-14", events }),
  ).toThrow("too many occurrences");
});

test("unconfirmed individual exams and overlapping active versions remain explicit", () => {
  expect(
    project({ events: [{ ...event, category: "exam" }] }).items.find(
      (i) => i.origin === "academic",
    )?.verification,
  ).toBe("exam-unconfirmed");
  expect(
    project({ entries: [], versions: [version, { ...version, id: "v2" }] })
      .warnings,
  ).toContain(
    "Multiple active timetable versions overlap in this period. All occurrences are shown; review version dates.",
  );
});
