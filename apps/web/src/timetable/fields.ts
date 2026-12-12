import type { Field } from "./Editor";
export const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
export const entryFields: Field[] = [
  { key: "subject_label", label: "Subject", required: true },
  {
    key: "subject_code",
    label: "Subject code",
    hint: "Optional. Use the same verified subject identity for aliases. Matching slots may be grouped in the calendar; theory and labs stay separate.",
  },
  {
    key: "faculty",
    label: "Faculty",
    hint: "Optional — leave blank if unknown.",
  },
  { key: "room", label: "Room", hint: "Optional — leave blank if unknown." },
  {
    key: "weekday",
    label: "Weekday",
    options: weekdays.map((label, i) => ({ value: String(i + 1), label })),
  },
  { key: "starts_at", label: "Start time", type: "time", required: true },
  { key: "ends_at", label: "End time", type: "time", required: true },
  {
    key: "attendance_units",
    label: "Attendance units",
    type: "number",
    required: true,
    hint: "Enter explicitly. A two-hour lab can count as 2 units; duration does not set this automatically.",
  },
];
export const versionFields: Field[] = [
  { key: "label", label: "Timetable name", required: true },
  {
    key: "timezone",
    label: "Timezone",
    required: true,
    hint: "IANA timezone, for example Asia/Kolkata.",
  },
  { key: "starts_on", label: "First teaching date", type: "date" },
  {
    key: "ends_on_exclusive",
    label: "End date (exclusive)",
    type: "date",
    hint: "The first date outside this timetable.",
  },
  {
    key: "status",
    label: "Status",
    options: ["draft", "active", "archived"].map((value) => ({
      value,
      label: value,
    })),
  },
];
export function exceptionFields(
  entries: {
    id: string;
    subject_label: string;
    weekday: number;
    starts_at: string;
  }[],
): Field[] {
  return [
    {
      key: "kind",
      label: "Exception type",
      options: [
        ["cancellation", "Cancellation"],
        ["holiday", "Holiday"],
        ["closure", "University closure"],
        ["exam_day", "Exam day"],
        ["reschedule", "One-time rescheduling"],
      ].map(([value, label]) => ({ value, label })),
    },
    {
      key: "entry_id",
      label: "Applies to",
      immutable: true,
      options: [
        { value: "", label: "All entries in this version" },
        ...entries.map((e) => ({
          value: e.id,
          label:
            e.subject_label +
            " · " +
            weekdays[e.weekday - 1] +
            " " +
            e.starts_at.slice(0, 5),
        })),
      ],
    },
    {
      key: "recurrence_mode",
      label: "Recurrence",
      immutable: true,
      options: [
        { value: "once", label: "One date" },
        { value: "range", label: "Date range" },
        { value: "weekly", label: "Every N weeks" },
      ],
    },
    {
      key: "starts_on",
      label: "Original / first date",
      type: "date",
      required: true,
      immutable: true,
      hint: "For a class-specific exception, use a date on that class weekday.",
    },
    {
      key: "ends_on_exclusive",
      label: "End date (exclusive)",
      type: "date",
      required: true,
    },
    { key: "interval_weeks", label: "Repeat every N weeks", type: "number" },
    {
      key: "teaching_effect",
      label: "Teaching effect",
      options: [
        { value: "cancel", label: "Cancel affected classes" },
        { value: "none", label: "Information only — keep classes" },
      ],
    },
    {
      key: "replacement_on",
      label: "Replacement date",
      type: "date",
      required: true,
    },
    {
      key: "replacement_starts_at",
      label: "Replacement start time",
      type: "time",
      required: true,
    },
    {
      key: "replacement_ends_at",
      label: "Replacement end time",
      type: "time",
      required: true,
    },
    {
      key: "replacement_faculty",
      label: "Replacement faculty",
      hint: "Blank inherits the original faculty, which may be unknown.",
    },
    {
      key: "replacement_room",
      label: "Replacement room",
      hint: "Blank inherits the original room, which may be unknown.",
    },
    {
      key: "reason",
      label: "Reason / source note",
      required: true,
      hint: "Manually entered; no university verification is implied.",
    },
  ];
}
