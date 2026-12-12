import Papa from "papaparse";
import { z } from "zod";
import { timetableEntryInputSchema } from "./timetable";

export const MAX_SOURCE_BYTES = 15_000_000;
export const MAX_CSV_ROWS = 1000;
export const sourceSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  semester_id: z.uuid(),
  source_kind: z.enum(["document", "timetable_csv"]),
  object_key: z.string(),
  original_filename: z.string().nullable(),
  mime_type: z.string().nullable(),
  size_bytes: z.coerce.number().nullable(),
  sha256: z.string().nullable(),
  status: z.enum([
    "uploading",
    "ready",
    "failed",
    "deleting",
    "cleanup_failed",
    "deleted",
  ]),
  verification_status: z.literal("unverified"),
  revision: z.number().int().positive(),
  upload_lease_until: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.string().nullable(),
});
export type AcademicSource = z.infer<typeof sourceSchema>;
const entryShape = timetableEntryInputSchema.shape;
export const csvDataSchema = z
  .object({
    subject_label: entryShape.subject_label,
    subject_code: entryShape.subject_code,
    faculty: entryShape.faculty,
    room: entryShape.room,
    weekday: entryShape.weekday,
    starts_at: entryShape.starts_at,
    ends_at: entryShape.ends_at,
    attendance_units: entryShape.attendance_units,
  })
  .strict()
  .refine(
    (v) => v.ends_at.slice(0, 5) > v.starts_at.slice(0, 5),
    "End time must be after start time",
  );
export const parsedCsvRowSchema = z.object({
  data: z.record(z.string(), z.unknown()),
  errors: z.array(z.string()),
  entry_id: z.uuid().nullable(),
  revision: z.number().int().positive().nullable(),
});
export type ParsedCsvRow = z.infer<typeof parsedCsvRowSchema>;
export const importRowSchema = parsedCsvRowSchema
  .omit({ entry_id: true, revision: true, data: true })
  .extend({
    row_number: z.number().int().positive(),
    entry_data: z.record(z.string(), z.unknown()),
    new_entry_id: z.uuid(),
    match_id: z.uuid().nullable(),
    match_revision: z.number().int().positive().nullable(),
    matched_snapshot: z.record(z.string(), z.unknown()).nullable(),
  });
export type ImportRow = z.infer<typeof importRowSchema>;
export const importBatchSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  semester_id: z.uuid(),
  section_id: z.uuid(),
  version_id: z.uuid(),
  source_id: z.uuid(),
  version_revision: z.number(),
  revision: z.number(),
  status: z.enum(["staged", "committed", "discarded"]),
  summary: z.record(z.string(), z.number()).nullable(),
});
export const importChoiceSchema = z
  .object({
    row_number: z.number().int().positive(),
    action: z.enum(["add", "update", "skip"]),
    target_id: z.uuid().nullable().optional(),
    expected_revision: z.number().int().positive().nullable().optional(),
  })
  .strict();
export type ImportChoice = z.infer<typeof importChoiceSchema>;
export const commitSchema = z
  .object({
    revision: z.number().int().positive(),
    choices: z.array(importChoiceSchema).min(1).max(MAX_CSV_ROWS),
    acknowledge: z.boolean().default(false),
    reviewed_warnings: z
      .array(
        z.object({
          row_number: z.number(),
          warnings: z.array(
            z.object({
              code: z.string(),
              record_id: z.uuid(),
              requires_resolution: z.boolean(),
            }),
          ),
        }),
      )
      .default([]),
  })
  .strict();
export const commitResultSchema = z.object({
  applied: z.boolean(),
  summary: z.record(z.string(), z.number()).nullable(),
  warnings: commitSchema.shape.reviewed_warnings,
});
export type CommitResult = z.infer<typeof commitResultSchema>;
export interface CsvTarget {
  semester_id: string;
  section_id: string;
  version_id: string;
  section_label: string;
}
const required = [
  "schema_version",
  "subject",
  "weekday",
  "start_time",
  "end_time",
  "academic_section",
  "attendance_units",
];
export const CSV_COLUMNS = [
  "schema_version",
  "text_encoding",
  "semester_id",
  "section_id",
  "version_id",
  "entry_id",
  "revision",
  "subject",
  "subject_code",
  "faculty",
  "room",
  "weekday",
  "start_time",
  "end_time",
  "academic_section",
  "attendance_units",
];
const textColumns = [
  "subject",
  "subject_code",
  "faculty",
  "room",
  "academic_section",
];
export function parseTimetableCsv(
  bytes: Uint8Array,
  target: CsvTarget,
): ParsedCsvRow[] {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SOURCE_BYTES)
    throw new Error("CSV must be between 1 byte and 15 MB.");
  const text = new TextDecoder("utf-8", { fatal: true })
    .decode(bytes)
    .replace(/^\uFEFF/, "");
  if (text.includes("\0")) throw new Error("Binary content is not a CSV file.");
  // Parse arrays first: duplicate header names are errors, never auto-renamed.
  const parsed = Papa.parse<string[]>(text, {
    delimiter: ",",
    skipEmptyLines: "greedy",
    preview: MAX_CSV_ROWS + 2,
  });
  if (parsed.errors.length)
    throw new Error(
      "Malformed CSV: " + parsed.errors.map((e) => e.code).join(", "),
    );
  const [headers, ...records] = parsed.data;
  if (
    !headers ||
    new Set(headers).size !== headers.length ||
    required.some((h) => !headers.includes(h)) ||
    headers.some((h) => !CSV_COLUMNS.includes(h))
  )
    throw new Error(
      "Use the version 1 template headers; missing, duplicate or unknown headers were found.",
    );
  if (records.length === 0 || records.length > MAX_CSV_ROWS)
    throw new Error("CSV must contain 1 to " + MAX_CSV_ROWS + " data rows.");
  const rows = records.map((cells): ParsedCsvRow => {
    const raw = Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? ""])),
      errors: string[] = [];
    if (cells.length !== headers.length)
      errors.push("Column count differs from the header");
    if (raw.schema_version !== "1")
      errors.push("Unsupported CSV schema version");
    if (raw.text_encoding && raw.text_encoding !== "apostrophe-v1")
      errors.push("Unknown text encoding");
    if (raw.text_encoding === "apostrophe-v1")
      for (const field of textColumns) {
        if (raw[field]) {
          if (!raw[field].startsWith("'"))
            errors.push("Encoded text must start with an apostrophe");
          else raw[field] = raw[field].slice(1);
        }
      }
    for (const key of ["semester_id", "section_id", "version_id"] as const)
      if (raw[key] && raw[key] !== target[key])
        errors.push("CSV " + key + " does not match the selected target");
    if (raw.academic_section.trim() !== target.section_label.trim())
      errors.push("Academic section does not match the selected target");
    const data = {
      subject_label: raw.subject.trim(),
      subject_code: raw.subject_code?.trim() || null,
      faculty: raw.faculty?.trim() || null,
      room: raw.room?.trim() || null,
      weekday: Number(raw.weekday),
      starts_at: raw.start_time,
      ends_at: raw.end_time,
      attendance_units: Number(raw.attendance_units),
    };
    const valid = csvDataSchema.safeParse(data);
    if (!valid.success)
      errors.push(
        ...valid.error.issues.map((e) => e.path.join(".") + ": " + e.message),
      );
    if (
      Object.values(data).some((v) => typeof v === "string" && v.length > 500)
    )
      errors.push("A text field exceeds 500 characters");
    for (const key of Object.keys(data) as (keyof typeof data)[]) {
      const value = data[key];
      if (typeof value === "string" && value.length > 500) {
        Object.assign(data, { [key]: value.slice(0, 500) });
        if (
          !errors.includes(
            "Oversized values are truncated in preview; original bytes remain private",
          )
        )
          errors.push(
            "Oversized values are truncated in preview; original bytes remain private",
          );
      }
    }
    const id = raw.entry_id ? z.uuid().safeParse(raw.entry_id) : null;
    const revision = raw.revision
      ? z.number().int().positive().safeParse(Number(raw.revision))
      : null;
    if (id && !id.success) errors.push("Invalid entry_id");
    if (revision && !revision.success) errors.push("Invalid revision");
    if (revision && !id) errors.push("A revision requires entry_id");
    return {
      data,
      errors,
      entry_id: id?.success ? id.data : null,
      revision: revision?.success ? revision.data : null,
    };
  });
  const groups = new Map<string, number[]>();
  rows.forEach((r, i) => {
    const keys = [
      JSON.stringify([
        String(r.data.subject_label).toLowerCase(),
        r.data.weekday,
        String(r.data.starts_at).slice(0, 5),
        String(r.data.ends_at).slice(0, 5),
      ]),
    ];
    if (r.entry_id) keys.push("id:" + r.entry_id);
    for (const key of keys) groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  for (const indexes of groups.values())
    if (indexes.length > 1)
      for (const index of indexes)
        if (
          !rows[index].errors.includes("Duplicate CSV row or repeated entry ID")
        )
          rows[index].errors.push("Duplicate CSV row or repeated entry ID");
  return rows;
}
export function exportTimetableCsv(
  entries: readonly {
    id: string;
    revision: number;
    subject_label: string;
    subject_code: string | null;
    faculty: string | null;
    room: string | null;
    weekday: number;
    starts_at: string;
    ends_at: string;
    attendance_units: number;
  }[],
  target: CsvTarget,
): string {
  const records = entries.map((e) => {
    const raw: Record<string, string | number> = {
      schema_version: "1",
      text_encoding: "apostrophe-v1",
      semester_id: target.semester_id,
      section_id: target.section_id,
      version_id: target.version_id,
      entry_id: e.id,
      revision: e.revision,
      subject: e.subject_label,
      subject_code: e.subject_code ?? "",
      faculty: e.faculty ?? "",
      room: e.room ?? "",
      weekday: e.weekday,
      start_time: e.starts_at.slice(0, 5),
      end_time: e.ends_at.slice(0, 5),
      academic_section: target.section_label,
      attendance_units: e.attendance_units,
    };
    // All nonempty free-text cells receive a reversible literal prefix, including existing apostrophes.
    for (const key of textColumns)
      if (raw[key] !== "") raw[key] = "'" + raw[key];
    return CSV_COLUMNS.map((key) => raw[key]);
  });
  return (
    "\uFEFF" + Papa.unparse([CSV_COLUMNS, ...records], { newline: "\r\n" })
  );
}
export function timetableCsvTemplate(): string {
  return Papa.unparse([
    required,
    [
      "1",
      "Your subject",
      "1",
      "08:00",
      "09:00",
      "Replace with selected section",
      "1",
    ],
  ]);
}
