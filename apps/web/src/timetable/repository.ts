import { z } from "zod";
import {
  semesterSchema,
  academicSectionRowSchema,
  timetableVersionRowSchema,
  timetableEntryRowSchema,
  timetableExceptionRowSchema,
  timetableSaveRequestSchema,
  timetableSaveResultSchema,
  type TimetableSaveRequest,
} from "@bunkbuddy/shared";
import { supabase } from "../lib/supabase";

export class TimetableError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
  }
}
export function readableError(error: unknown): string {
  if (error instanceof TimetableError) {
    if (error.code === "40001" || error.code === "23505")
      return "This record changed or was saved elsewhere. Your draft is preserved. Review the latest values before saving again.";
    if (["42P01", "PGRST205", "PGRST202"].includes(error.code))
      return "Timetable foundation is unavailable in this environment. D1 has not been installed here; no changes were saved.";
    if (["401", "PGRST301"].includes(error.code))
      return "Your BunkBuddy session has expired. Sign in again.";
  }
  return error instanceof Error
    ? error.message
    : "The request failed. Your draft has been preserved.";
}
function client() {
  if (!supabase)
    throw new TimetableError(
      "Configure Supabase to use account-backed timetables.",
      "configuration",
    );
  return supabase;
}
function check(error: { message: string; code?: string } | null) {
  if (error) throw new TimetableError(error.message, error.code ?? "request");
}
async function list(
  table: string,
  userId: string,
  fields: Record<string, string>,
  schema: z.ZodType,
  signal?: AbortSignal,
) {
  let query = client().from(table).select("*").eq("user_id", userId);
  for (const [key, value] of Object.entries(fields))
    query = query.eq(key, value);
  if (table !== "semesters") query = query.is("deleted_at", null);
  const { data, error } = await query.abortSignal(
    signal ?? new AbortController().signal,
  );
  check(error);
  return z.array(schema).parse(data);
}
async function calendarRows<T>(
  table: string,
  userId: string,
  semester: string,
  section: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
) {
  const rows: T[] = [];
  let after = "";
  for (;;) {
    let query = client()
      .from(table)
      .select("*")
      .eq("user_id", userId)
      .eq("semester_id", semester)
      .is("deleted_at", null)
      .order("id")
      .limit(500);
    if (section !== "*") query = query.eq("section_id", section);
    if (after) query = query.gt("id", after);
    const page = await query.abortSignal(signal);
    check(page.error);
    const parsed = z.array(schema).parse(page.data);
    if (!parsed.length) return rows;
    if (rows.length + parsed.length > 5000)
      throw new TimetableError(
        "Too many timetable records. Select a section or reduce archived data.",
        "calendar_limit",
      );
    rows.push(...parsed);
    const next = (parsed.at(-1) as { id: string }).id;
    if (next <= after)
      throw new TimetableError(
        "Calendar pagination did not advance. Refresh to retry.",
        "calendar_read",
      );
    after = next;
  }
}
const rowSchemas = {
  academic_sections: academicSectionRowSchema,
  timetable_versions: timetableVersionRowSchema,
  timetable_entries: timetableEntryRowSchema,
  timetable_exceptions: timetableExceptionRowSchema,
};
export const timetableRepository = {
  calendarData: async (
    userId: string,
    semester: string,
    section: string,
    signal: AbortSignal,
  ) => {
    const [versions, entries, exceptions] = await Promise.all([
      calendarRows(
        "timetable_versions",
        userId,
        semester,
        section,
        timetableVersionRowSchema,
        signal,
      ),
      calendarRows(
        "timetable_entries",
        userId,
        semester,
        section,
        timetableEntryRowSchema,
        signal,
      ),
      calendarRows(
        "timetable_exceptions",
        userId,
        semester,
        section,
        timetableExceptionRowSchema,
        signal,
      ),
    ]);
    return { versions, entries, exceptions };
  },
  latest: async (
    entity: TimetableSaveRequest["p_entity"],
    userId: string,
    id: string,
  ) => {
    const { data, error } = await client()
      .from(entity)
      .select("*")
      .eq("user_id", userId)
      .eq("id", id)
      .maybeSingle();
    check(error);
    return data ? rowSchemas[entity].parse(data) : null;
  },
  semesters: async (userId: string, signal?: AbortSignal) =>
    z
      .array(semesterSchema)
      .parse(await list("semesters", userId, {}, semesterSchema, signal)),
  sections: async (userId: string, semester: string, signal?: AbortSignal) =>
    z
      .array(academicSectionRowSchema)
      .parse(
        await list(
          "academic_sections",
          userId,
          { semester_id: semester },
          academicSectionRowSchema,
          signal,
        ),
      ),
  versions: async (
    userId: string,
    semester: string,
    section: string,
    signal?: AbortSignal,
  ) =>
    z
      .array(timetableVersionRowSchema)
      .parse(
        await list(
          "timetable_versions",
          userId,
          { semester_id: semester, section_id: section },
          timetableVersionRowSchema,
          signal,
        ),
      ),
  schedule: async (
    userId: string,
    semester: string,
    section: string,
    version: string,
    signal?: AbortSignal,
  ) => {
    const fields = {
      semester_id: semester,
      section_id: section,
      version_id: version,
    };
    const [entries, exceptions] = await Promise.all([
      list(
        "timetable_entries",
        userId,
        fields,
        timetableEntryRowSchema,
        signal,
      ),
      list(
        "timetable_exceptions",
        userId,
        fields,
        timetableExceptionRowSchema,
        signal,
      ),
    ]);
    return {
      entries: z.array(timetableEntryRowSchema).parse(entries),
      exceptions: z.array(timetableExceptionRowSchema).parse(exceptions),
    };
  },
  createSemester: async (
    userId: string,
    id: string,
    number: number,
    label: string,
  ) => {
    const { data, error } = await client()
      .from("semesters")
      .insert({ id, user_id: userId, number, label: label.trim() || null })
      .select("*")
      .single();
    check(error);
    return semesterSchema.parse(data);
  },
  save: async (request: TimetableSaveRequest) => {
    const parsed = timetableSaveRequestSchema.parse(request);
    const { data, error } = await client().rpc("m4b_save_timetable", parsed);
    check(error);
    return timetableSaveResultSchema.parse(data);
  },
};
