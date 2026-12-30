import { canMarkDate, matchesTeachingDate, isoWeekday } from "@bunkbuddy/core";
import type {
  AcademicEvent,
  AttendanceMark,
  MarkSave,
  MarkStatus,
  TimetableEntryRow,
  TimetableExceptionRow,
  TimetableVersionRow,
} from "@bunkbuddy/shared";
import type { attendanceRepo } from "./attendance";
export interface MarkingData {
  entries: TimetableEntryRow[];
  versions: TimetableVersionRow[];
  exceptions: TimetableExceptionRow[];
  events: AcademicEvent[];
  subjects: Awaited<ReturnType<typeof attendanceRepo.subjects>>;
  marks: AttendanceMark[];
}
const normalize = (text: string | null) => text?.trim().toLowerCase();
const clock = (value: string) => value.slice(0, 5);
function examMatches(
  event: AcademicEvent,
  subject: { id: string | null; code: string; name: string },
  subjects: MarkingData["subjects"],
) {
  const label = normalize(event.subject_label);
  if (!label) return false;
  if (label === normalize(subject.code)) return true;
  return (
    label === normalize(subject.name) &&
    !subjects.some(
      (s) =>
        normalize(s.code) === label ||
        (s.id !== subject.id && normalize(s.name) === label),
    )
  );
}

// Mirror D5 for immediate feedback. The server rechecks eligibility and every revision.
export function markingRow(
  data: MarkingData,
  entryId: string,
  original: string,
  now: Date,
) {
  const entry = data.entries.find((e) => e.id === entryId);
  const version = data.versions.find((v) => v.id === entry?.version_id);
  if (!entry || !version) return null;
  const mark = data.marks.find(
    (m) => m.entry_id === entry.id && m.original_date === original,
  );
  const exceptions = data.exceptions.filter(
    (x) =>
      x.version_id === version.id &&
      !x.deleted_at &&
      x.teaching_effect !== "none",
  );
  const effects = (id: string | null, date: string) =>
    exceptions.filter((x) => matchesTeachingDate(x, id, date));
  const changes = effects(entry.id, original);
  const move = changes.find((x) => x.teaching_effect === "reschedule");
  const date = move?.replacement_on ?? original;
  const start = clock(
    move?.replacement_starts_at ?? mark?.original_starts_at ?? entry.starts_at,
  );
  const end = clock(
    move?.replacement_ends_at ?? mark?.original_ends_at ?? entry.ends_at,
  );
  const reconcile =
    !!mark &&
    (mark.exception_id !== (move?.id ?? null) ||
      mark.effective_date !== date ||
      clock(mark.starts_at) !== start ||
      clock(mark.ends_at) !== end);
  const subject = data.subjects.find(
    (s) =>
      s.id === entry.subject_id &&
      s.user_id === entry.user_id &&
      s.semester_id === entry.semester_id,
  );
  const code = mark?.subject_code ?? subject?.code ?? "";
  const name = mark?.subject_name ?? subject?.name ?? entry.subject_label;
  const units = mark?.units_snapshot ?? entry.attendance_units;
  const overlaps = (s: string, e: string) => clock(s) < end && start < clock(e);
  const blocked = () => {
    if (
      !canMarkDate(date, version.timezone, now) ||
      !canMarkDate(date, "Asia/Kolkata", now)
    )
      return "Future class. Mark it on the class date.";
    if (changes.length > 1)
      return "Resolve conflicting timetable exceptions first.";
    if (
      changes[0]?.teaching_effect === "cancel" ||
      (date !== original &&
        effects(null, date).some((x) => x.teaching_effect === "cancel"))
    )
      return "Cancelled in the timetable.";
    if (!mark) {
      if (
        version.status !== "active" ||
        version.deleted_at ||
        entry.deleted_at ||
        !version.starts_on ||
        !version.ends_on_exclusive ||
        original < version.starts_on ||
        original >= version.ends_on_exclusive ||
        entry.weekday !== isoWeekday(original)
      )
        return "Outside the active timetable.";
      if (
        !subject ||
        !normalize(code) ||
        normalize(code) !== normalize(entry.subject_code)
      )
        return "Confirm the subject in Timetable → Classes.";
      const duration =
        Date.parse(date + "T" + end + ":00Z") -
        Date.parse(date + "T" + start + ":00Z");
      if (
        (duration === 3600000 && units !== 1) ||
        (duration === 7200000 && units !== 2)
      )
        return "Check the units for this class duration.";
    }
    for (const e of data.events) {
      if (
        e.user_id !== entry.user_id ||
        e.semester_id !== entry.semester_id ||
        e.calendar_status !== "active" ||
        e.reviewed_by !== entry.user_id ||
        !e.reviewed_at ||
        date < e.starts_on ||
        date >= e.ends_on_exclusive
      )
        continue;
      if (["holiday", "closure", "vacation"].includes(e.category))
        return "Marking unavailable · " + e.category;
      if (
        e.category === "exam" &&
        e.exam_date_confirmed_by === entry.user_id &&
        e.exam_date_confirmed_at &&
        e.start_time &&
        e.end_time &&
        overlaps(e.start_time, e.end_time) &&
        examMatches(
          e,
          { id: mark?.subject_id ?? entry.subject_id, code, name },
          data.subjects,
        )
      )
        return "Overlaps a confirmed exam for this subject.";
    }
    const freshSlot = !mark || (reconcile && move);
    const peers = freshSlot
      ? data.entries
          .filter(
            (t) =>
              !t.deleted_at &&
              t.version_id === version.id &&
              (t.id !== entryId || date !== original) &&
              t.weekday === isoWeekday(date) &&
              overlaps(t.starts_at, t.ends_at),
          )
          .map((t) => t.id)
      : reconcile
        ? mark.original_slot_peers
        : mark.slot_peers;
    if (
      (freshSlot &&
        version.status === "active" &&
        data.versions.some(
          (v) =>
            v.id !== version.id &&
            v.section_id === version.section_id &&
            !v.deleted_at &&
            v.status === "active" &&
            v.starts_on &&
            v.starts_on <= date &&
            v.ends_on_exclusive &&
            date < v.ends_on_exclusive,
        )) ||
      peers.some((id) => !effects(id, date).length) ||
      exceptions.some(
        (x) =>
          x.id !== move?.id &&
          x.teaching_effect === "reschedule" &&
          x.replacement_on === date &&
          x.replacement_starts_at &&
          x.replacement_ends_at &&
          overlaps(x.replacement_starts_at, x.replacement_ends_at),
      )
    )
      return "Resolve the timetable overlap first.";
    return null;
  };
  return {
    entry,
    version,
    original,
    move,
    mark,
    date,
    start,
    end,
    reconcile,
    code,
    name,
    units,
    reason: blocked(),
  };
}
export type MarkingRow = NonNullable<ReturnType<typeof markingRow>>;
export function markCommand(row: MarkingRow, status: MarkStatus): MarkSave {
  if (row.reason) throw new Error(row.reason);
  return {
    p_entry_id: row.entry.id,
    p_original_date: row.original,
    p_entry_revision: row.entry.revision,
    p_version_revision: row.version.revision,
    p_status: status,
    p_expected_revision: row.mark?.revision ?? 0,
    p_exception_id: row.move?.id ?? null,
    p_exception_revision: row.move?.revision ?? null,
    p_reconcile: row.reconcile,
  };
}
export function bulkTargets(
  rows: MarkingRow[],
  date: string,
  status: "present" | "absent",
) {
  const unique = new Map<string, MarkingRow>();
  for (const row of rows)
    if (
      row.date === date &&
      !row.reason &&
      !row.reconcile &&
      row.mark?.status !== "cancelled" &&
      row.mark?.status !== status
    )
      unique.set(row.entry.id + ":" + row.original, row);
  return [...unique.values()];
}
