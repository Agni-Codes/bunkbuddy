import { z } from "zod";

const id = z.uuid();
const nonblank = z.string().trim().min(1);
const date = z.iso.date();
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/, "Expected HH:mm or HH:mm:00");
const instant = z.iso.datetime({ offset: true });
const timezone = nonblank.refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Unknown IANA timezone");
const scope = { semester_id: id, section_id: id, version_id: id };
const mutable = { deleted_at: instant.nullable().optional() };
const section = z
  .object({ semester_id: id, label: nonblank, ...mutable })
  .strict();
const version = z
  .object({
    semester_id: id,
    section_id: id,
    label: nonblank,
    timezone,
    starts_on: date.nullable().optional(),
    ends_on_exclusive: date.nullable().optional(),
    status: z.enum(["draft", "active", "archived"]).optional(),
    supersedes_id: id.nullable().optional(),
    ...mutable,
  })
  .strict();
const entry = z
  .object({
    ...scope,
    subject_id: id.nullable().optional(),
    subject_label: nonblank,
    subject_code: nonblank.nullable().optional(),
    faculty: nonblank.nullable().optional(),
    room: nonblank.nullable().optional(),
    weekday: z.number().int().min(1).max(7),
    starts_at: time,
    ends_at: time,
    attendance_units: z.number().int().positive(),
    ...mutable,
  })
  .strict();
const exception = z
  .object({
    ...scope,
    entry_id: id.nullable().optional(),
    kind: z.enum([
      "cancellation",
      "closure",
      "holiday",
      "exam_day",
      "reschedule",
    ]),
    recurrence_mode: z.enum(["once", "range", "weekly"]),
    starts_on: date,
    ends_on_exclusive: date,
    interval_weeks: z.number().int().positive().nullable().optional(),
    teaching_effect: z.enum(["none", "cancel", "reschedule"]),
    replacement_on: date.nullable().optional(),
    replacement_starts_at: time.nullable().optional(),
    replacement_ends_at: time.nullable().optional(),
    replacement_faculty: nonblank.nullable().optional(),
    replacement_room: nonblank.nullable().optional(),
    reason: nonblank,
    ...mutable,
  })
  .strict();

type Range = { starts_on?: string | null; ends_on_exclusive?: string | null };
function checkRange(value: Range, context: z.RefinementCtx) {
  if (
    value.starts_on &&
    value.ends_on_exclusive &&
    value.ends_on_exclusive <= value.starts_on
  )
    context.addIssue({
      code: "custom",
      message: "End date must be after start date",
    });
}
export const academicSectionInputSchema = section;
export const timetableVersionInputSchema = version.superRefine(
  (value, context) => {
    checkRange(value, context);
    if (
      value.status === "active" &&
      (!value.starts_on || !value.ends_on_exclusive)
    )
      context.addIssue({
        code: "custom",
        message: "Activation requires an explicit date range",
      });
  },
);
export const timetableEntryInputSchema = entry.superRefine((value, context) => {
  if (value.ends_at.slice(0, 5) <= value.starts_at.slice(0, 5))
    context.addIssue({
      code: "custom",
      message: "End time must be after start time",
    });
});
export const timetableExceptionInputSchema = exception.superRefine(
  (value, context) => {
    checkRange(value, context);
    const problem = (message: string) =>
      context.addIssue({ code: "custom", message });
    if (
      value.recurrence_mode === "once" &&
      Date.parse(value.ends_on_exclusive) - Date.parse(value.starts_on) !==
        86_400_000
    )
      problem("A single occurrence must span exactly one calendar date");
    if (value.recurrence_mode === "weekly") {
      if (!value.entry_id || !value.interval_weeks)
        problem("Weekly exceptions require an entry and positive interval");
    } else if (value.interval_weeks != null)
      problem("Only weekly exceptions have an interval");
    if (value.kind === "reschedule") {
      if (
        value.teaching_effect !== "reschedule" ||
        value.recurrence_mode !== "once" ||
        !value.entry_id ||
        !value.replacement_on ||
        !value.replacement_starts_at ||
        !value.replacement_ends_at
      )
        problem(
          "Rescheduling requires one original occurrence and a complete replacement",
        );
      if (
        value.replacement_starts_at &&
        value.replacement_ends_at &&
        value.replacement_ends_at.slice(0, 5) <=
          value.replacement_starts_at.slice(0, 5)
      )
        problem("Replacement end time must be after its start");
    } else if (
      value.teaching_effect === "reschedule" ||
      [
        value.replacement_on,
        value.replacement_starts_at,
        value.replacement_ends_at,
        value.replacement_faculty,
        value.replacement_room,
      ].some((v) => v != null)
    )
      problem("Replacement fields are only valid for rescheduling");
    if (
      value.kind === "cancellation" &&
      (!value.entry_id || value.teaching_effect !== "cancel")
    )
      problem("Cancellation requires an entry and an explicit cancel effect");
  },
);

const inputs = {
  academic_sections: academicSectionInputSchema,
  timetable_versions: timetableVersionInputSchema,
  timetable_entries: timetableEntryInputSchema,
  timetable_exceptions: timetableExceptionInputSchema,
};
const patches = {
  academic_sections: section.partial(),
  timetable_versions: version.partial(),
  timetable_entries: entry.partial(),
  timetable_exceptions: exception.partial(),
};
export const timetableSaveRequestSchema = z
  .object({
    p_entity: z.enum([
      "academic_sections",
      "timetable_versions",
      "timetable_entries",
      "timetable_exceptions",
    ]),
    p_id: id,
    p_expected_revision: z.number().int().nonnegative(),
    p_data: z.record(z.string(), z.unknown()),
    p_acknowledge_conflicts: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const schema =
      value.p_expected_revision === 0
        ? inputs[value.p_entity]
        : patches[value.p_entity];
    const parsed = schema.safeParse(value.p_data);
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        context.addIssue({
          code: "custom",
          path: ["p_data", ...issue.path],
          message: issue.message,
        });
  });

export const timetableWarningSchema = z
  .object({
    code: z.enum([
      "active_version_overlap",
      "entry_overlap",
      "exception_scope_overlap",
      "replacement_overlap",
      "replacement_exception_overlap",
    ]),
    record_id: id,
    requires_resolution: z.boolean(),
  })
  .strict();
export const timetableSaveResultSchema = z
  .object({
    applied: z.boolean(),
    record: z.record(z.string(), z.unknown()).nullable(),
    warnings: z.array(timetableWarningSchema),
  })
  .strict()
  .refine((value) =>
    value.applied ? value.record !== null : value.record === null,
  );

export type AcademicSectionInput = z.infer<typeof academicSectionInputSchema>;
export type TimetableVersionInput = z.infer<typeof timetableVersionInputSchema>;
export type TimetableEntryInput = z.infer<typeof timetableEntryInputSchema>;
export type TimetableExceptionInput = z.infer<
  typeof timetableExceptionInputSchema
>;
export type TimetableSaveRequest = z.infer<typeof timetableSaveRequestSchema>;
export type TimetableSaveResult = z.infer<typeof timetableSaveResultSchema>;

const metadata = {
  id,
  user_id: id,
  revision: z.number().int().positive(),
  created_at: instant,
  updated_at: instant,
  deleted_at: instant.nullable(),
};
export const academicSectionRowSchema = section.extend(metadata).required();
export const timetableVersionRowSchema = version.extend(metadata).required();
export const timetableEntryRowSchema = entry.extend(metadata).required();
export const timetableExceptionRowSchema = exception
  .extend(metadata)
  .required();
export const calendarRevisionRowSchema = z
  .object({
    id,
    user_id: id,
    entity: z.enum([
      "academic_sections",
      "timetable_versions",
      "timetable_entries",
      "timetable_exceptions",
    ]),
    record_id: id,
    revision: z.number().int().positive(),
    actor_id: id.nullable(),
    operation: z.enum(["insert", "update", "soft_delete", "restore"]),
    before_data: z.record(z.string(), z.unknown()).nullable(),
    after_data: z.record(z.string(), z.unknown()),
    created_at: instant,
  })
  .strict();
export type AcademicSectionRow = z.infer<typeof academicSectionRowSchema>;
export type TimetableVersionRow = z.infer<typeof timetableVersionRowSchema>;
export type TimetableEntryRow = z.infer<typeof timetableEntryRowSchema>;
export type TimetableExceptionRow = z.infer<typeof timetableExceptionRowSchema>;
export type CalendarRevisionRow = z.infer<typeof calendarRevisionRowSchema>;
