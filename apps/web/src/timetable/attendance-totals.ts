import { aggregateMarks, type UnitMark } from "@bunkbuddy/core";
import type { AttendanceMark, TimetableEntryRow } from "@bunkbuddy/shared";

export const attendanceTarget = 0.75;
type Subject = { id: string; code: string | null; name: string };
type Planned = Pick<
  TimetableEntryRow,
  "id" | "subject_code" | "subject_label" | "deleted_at"
>;
type Snapshot = Pick<AttendanceMark, "subject_code" | "subject_name">;

// Scheduled classes and excluded marks can name a row. Only the D5 countable
// RPC supplies units to the engine, even if a current link or duration differs.
export function attendanceTotals(
  subjects: Subject[],
  entries: Planned[],
  saved: Snapshot[],
  countable: (UnitMark & Snapshot)[],
) {
  const { overall, byCode } = aggregateMarks(countable, attendanceTarget);
  const roster = new Map<
    string,
    { code: string; name: string; hasMark: boolean }
  >();
  function add(id: string, value: string | null, name: string, marked = false) {
    const code = value?.trim().toUpperCase() ?? "";
    const key = code ? "code:" + code : id;
    const previous = roster.get(key);
    if (!previous) roster.set(key, { code, name, hasMark: marked });
    else if (marked) previous.hasMark = true;
  }
  for (const s of subjects) add("subject:" + s.id, s.code, s.name);
  for (const m of [...saved, ...countable])
    add("", m.subject_code, m.subject_name, true);
  for (const e of entries)
    if (!e.deleted_at) add("entry:" + e.id, e.subject_code, e.subject_label);
  return {
    overall,
    subjects: [...roster]
      .map(([key, row]) => ({ key, ...row, totals: byCode.get(row.code) }))
      .sort(
        (a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key),
      ),
  };
}
