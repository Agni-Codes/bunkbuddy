import { z } from "zod";
import {
  subjectSchema,
  markSchema,
  markSaveSchema,
  academicEventSchema,
  timetableVersionRowSchema,
  timetableEntryRowSchema,
  timetableExceptionRowSchema,
  type MarkSave,
  type TimetableEntryRow,
  type AttendanceMark,
} from "@bunkbuddy/shared";
import { supabase } from "../lib/supabase";
import { timetableRepository } from "./repository";

type Subject = z.infer<typeof subjectSchema>;
type Entry = Pick<
  TimetableEntryRow,
  "id" | "user_id" | "semester_id" | "subject_code" | "revision"
>;
export function matchingSubjects(entry: Entry, subjects: Subject[]) {
  const code = entry.subject_code?.trim().toUpperCase();
  return subjects.filter(
    (s) =>
      code &&
      s.user_id === entry.user_id &&
      s.semester_id === entry.semester_id &&
      s.code?.trim().toUpperCase() === code,
  );
}
export async function linkSubject(entry: Entry, selected: Subject) {
  if (!matchingSubjects(entry, [selected]).length)
    throw new Error("Select a subject with this code in the same semester.");
  const result = await timetableRepository.save({
    p_entity: "timetable_entries",
    p_id: entry.id,
    p_expected_revision: entry.revision,
    p_data: { subject_id: selected.id },
  });
  if (!result.applied)
    throw new Error("Review timetable conflicts before linking this class.");
}
function client() {
  if (!supabase) throw new Error("Account services are unavailable.");
  return supabase;
}
export class AttendanceError extends Error {}
function checked<T>(response: {
  error: { code: string } | null;
  data: T | null;
}) {
  const code = response.error?.code;
  if (code === "40001" || code === "23505")
    throw new AttendanceError(
      "This class or its attendance changed elsewhere. Refresh and review the latest record before trying again.",
    );
  if (code === "PGRST202" || code === "42P01" || code === "PGRST205")
    throw new AttendanceError(
      "Attendance is unavailable. The database needs D5.",
    );
  if (code === "23503")
    throw new AttendanceError(
      "Confirm a matching subject in Timetable → Classes before marking.",
    );
  if (code === "23514" || code === "22023")
    throw new AttendanceError(
      "Check the date, subject link, units, calendar and timetable conflicts before marking.",
    );
  if (response.error || response.data === null)
    throw new AttendanceError(
      "Unable to complete the request. Refresh to verify the current state.",
    );
  return response.data;
}
type Scope = { user_id: string; semester_id: string; id: string };
async function collect<T extends Scope>(
  owner: string,
  semester: string,
  load: (after: string) => Promise<T[]>,
) {
  const records: T[] = [];
  let after = "";
  for (;;) {
    const rows = await load(after);
    if (!rows.length) return records;
    for (const row of rows) {
      if (
        row.user_id !== owner ||
        row.semester_id !== semester ||
        row.id <= after
      )
        throw new Error(
          "Unexpected attendance scope or order. Refresh and try again.",
        );
      records.push(row);
      after = row.id;
    }
  }
}
function list<T extends Scope>(
  table: string,
  schema: z.ZodType<T>,
  owner: string,
  semester: string,
  signal: AbortSignal,
) {
  return collect(owner, semester, async (after) => {
    let query = client()
      .from(table)
      .select("*")
      .eq("user_id", owner)
      .eq("semester_id", semester)
      .order("id")
      .limit(500);
    if (table === "subjects") query = query.is("deleted_at", null);
    if (after) query = query.gt("id", after);
    return z.array(schema).parse(checked(await query.abortSignal(signal)));
  });
}
export const attendanceRepo = {
  // The preview decision is account-wide. Even a cancelled mark on a retired
  // timetable must keep the account out of the sample workspace.
  async hasRecords(owner: string, signal: AbortSignal) {
    const present = async (
      table: "timetable_versions" | "attendance_marks",
    ) => {
      let query = client()
        .from(table)
        .select("user_id")
        .eq("user_id", owner)
        .limit(1);
      if (table === "timetable_versions") query = query.is("deleted_at", null);
      const rows = checked(await query.abortSignal(signal));
      return (
        z.array(z.object({ user_id: z.literal(owner) })).parse(rows).length > 0
      );
    };
    const [timetable, marks] = await Promise.all([
      present("timetable_versions"),
      present("attendance_marks"),
    ]);
    return timetable || marks;
  },
  // Corrections outlive timetable visibility. Keep archived and retired rows
  // here, with current revisions, without widening the live calendar query.
  async roster(owner: string, semester: string, signal: AbortSignal) {
    const [versions, entries] = await Promise.all([
      list(
        "timetable_versions",
        timetableVersionRowSchema,
        owner,
        semester,
        signal,
      ),
      list(
        "timetable_entries",
        timetableEntryRowSchema,
        owner,
        semester,
        signal,
      ),
    ]);
    return { versions, entries };
  },
  async historyContext(owner: string, semester: string, signal: AbortSignal) {
    const [exceptions, events] = await Promise.all([
      list(
        "timetable_exceptions",
        timetableExceptionRowSchema,
        owner,
        semester,
        signal,
      ),
      list("academic_events", academicEventSchema, owner, semester, signal),
    ]);
    return { exceptions, events };
  },
  subjects: (owner: string, semester: string, signal: AbortSignal) =>
    list("subjects", subjectSchema, owner, semester, signal),
  marks: (owner: string, semester: string, signal: AbortSignal) =>
    list("attendance_marks", markSchema, owner, semester, signal),
  async countable(owner: string, semester: string, signal: AbortSignal) {
    return collect<AttendanceMark>(owner, semester, async (after) => {
      let query = client()
        .rpc("m4c_countable_attendance", { p_semester_id: semester })
        .order("id")
        .limit(500);
      if (after) query = query.gt("id", after);
      return z
        .array(markSchema)
        .parse(checked(await query.abortSignal(signal)));
    });
  },
  async save(owner: string, request: MarkSave) {
    const args = markSaveSchema.parse(request);
    const saved = markSchema.parse(
      checked(await client().rpc("m4c_save_attendance", args)),
    );
    if (
      saved.user_id !== owner ||
      saved.entry_id !== args.p_entry_id ||
      saved.original_date !== args.p_original_date ||
      saved.status !== args.p_status
    )
      throw new AttendanceError(
        "Unexpected attendance result. Refresh to verify.",
      );
    return saved;
  },
  async createSubject(entry: Entry, name: string, credits: string) {
    const code = entry.subject_code?.trim();
    if (!code || !name.trim() || !/^\d{1,2}(\.\d)?$/.test(credits.trim()))
      throw new Error(
        "Enter a subject name, code and confirmed credits from 0 to 99.9.",
      );
    const subject = subjectSchema.parse({
      id: crypto.randomUUID(),
      user_id: entry.user_id,
      semester_id: entry.semester_id,
      name: name.trim(),
      code,
      credits: Number(credits),
      source: "manual",
    });
    return subjectSchema.parse(
      checked(
        await client().from("subjects").insert(subject).select("*").single(),
      ),
    );
  },
};
