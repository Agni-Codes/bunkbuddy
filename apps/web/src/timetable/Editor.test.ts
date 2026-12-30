import { expect, test } from "vitest";
import { editorPayload, type EditorSpec } from "./Editor";
import { entryFields, exceptionFields } from "./fields";
const base: EditorSpec = {
  title: "new",
  entity: "timetable_entries",
  id: "test",
  revision: 0,
  data: {},
  scope: { semester_id: "sem", section_id: "section", version_id: "version" },
  fields: entryFields,
};
test("unknown faculty/room remain null and units stay explicit rather than inferred from duration", () => {
  const payload = editorPayload(base, {
    subject_label: " Lab ",
    faculty: " ",
    room: "",
    weekday: "1",
    starts_at: "08:00",
    ends_at: "10:00",
    attendance_units: "1",
  });
  expect(payload).toMatchObject({
    subject_label: "Lab",
    subject_code: null,
    faculty: null,
    room: null,
    attendance_units: 1,
    semester_id: "sem",
  });
  expect(
    editorPayload(
      { ...base, revision: 2 },
      {
        ...Object.fromEntries(entryFields.map((f) => [f.key, ""])),
        attendance_units: "",
      },
    ),
  ).not.toHaveProperty("semester_id");
  expect(
    editorPayload(base, { attendance_units: "" }).attendance_units,
  ).toBeNull();
});
test("changing the subject code requires fresh confirmation", () => {
  const linked = {
    ...base,
    revision: 2,
    data: { subject_id: "old", subject_code: "CS" },
  };
  expect(editorPayload(linked, { subject_code: "LAB" })).toHaveProperty(
    "subject_id",
    null,
  );
  expect(editorPayload(linked, { subject_code: "cs" })).not.toHaveProperty(
    "subject_id",
  );
});
test("one-date reschedule uses the original date plus one day and retains explicit replacement fields", () => {
  const spec = {
    ...base,
    entity: "timetable_exceptions" as const,
    fields: exceptionFields([]),
  };
  const result = editorPayload(spec, {
    kind: "reschedule",
    recurrence_mode: "once",
    starts_on: "2028-02-29",
    entry_id: "entry",
    replacement_on: "2028-03-02",
    replacement_starts_at: "10:00",
    replacement_ends_at: "12:00",
    teaching_effect: "cancel",
    reason: "Confirmed",
  });
  expect(result).toMatchObject({
    ends_on_exclusive: "2028-03-01",
    interval_weeks: null,
    teaching_effect: "reschedule",
    replacement_on: "2028-03-02",
    replacement_room: null,
  });
});
test("switching from a replacement to a weekly holiday clears stale replacement fields", () => {
  const spec = {
    ...base,
    entity: "timetable_exceptions" as const,
    fields: exceptionFields([]),
  };
  expect(
    editorPayload(spec, {
      kind: "holiday",
      recurrence_mode: "weekly",
      starts_on: "2027-01-04",
      ends_on_exclusive: "2027-02-01",
      interval_weeks: "2",
      replacement_on: "2027-01-05",
      teaching_effect: "none",
    }),
  ).toMatchObject({
    interval_weeks: 2,
    replacement_on: null,
    replacement_starts_at: null,
    teaching_effect: "none",
  });
});

test("optional subject identity is trimmed and preserved by revision-aware entry edits", () => {
  expect(
    editorPayload({ ...base, revision: 2 }, { subject_code: " SYN-1 " })
      .subject_code,
  ).toBe("SYN-1");
});
