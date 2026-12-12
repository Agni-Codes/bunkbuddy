import {
  addCalendarDays,
  calendarDay,
  localCalendarDate,
  projectTimetableWeek,
  weekStart,
  type WeeklyEntry,
  type ScheduleException,
  type Occurrence,
} from "./timetable";

export type CalendarView = "today" | "week" | "month";
export type CalendarKind = "class" | "holiday" | "exam" | "other";
export interface CalendarVersion {
  id: string;
  user_id: string;
  semester_id: string;
  section_id: string;
  timezone: string;
  status: string;
  starts_on: string | null;
  ends_on_exclusive: string | null;
  deleted_at?: string | null;
}
export interface CalendarEntry extends WeeklyEntry {
  user_id: string;
  semester_id: string;
  section_id: string;
  version_id: string;
  subject_id?: string | null;
  subject_code?: string | null;
}
export interface CalendarException extends ScheduleException {
  user_id: string;
  semester_id: string;
  section_id: string;
  version_id: string;
}
export interface CalendarEvent {
  id: string;
  user_id: string;
  semester_id: string;
  title: string;
  category: string;
  starts_on: string;
  ends_on_exclusive: string;
  start_time: string | null;
  end_time: string | null;
  reviewed_by: string;
  reviewed_at: string;
  calendar_status?: string;
  exam_date_confirmed_by: string | null;
  exam_date_confirmed_at: string | null;
}
export interface CalendarItem {
  id: string;
  recordId: string;
  date: string;
  title: string;
  kind: CalendarKind;
  origin: "timetable" | "academic" | "exception";
  sectionId: string | null;
  versionId: string | null;
  start: string | null;
  end: string | null;
  units: number | null;
  faculty: string | null;
  room: string | null;
  originalDate: string;
  status: Occurrence["status"] | "academic" | "note";
  verification:
    | "timetable"
    | "draft"
    | "reviewed"
    | "exam-confirmed"
    | "exam-window"
    | "exam-unconfirmed"
    | "manual";
  notes: string[];
  conflicts: string[];
  entryIds: string[];
  aliases: string[];
  rangeStart: string;
  rangeEnd: string;
}
export function calendarWindow(view: CalendarView, date: string) {
  calendarDay(date);
  const start =
    view === "today"
      ? date
      : view === "week"
        ? weekStart(date)
        : weekStart(date.slice(0, 7) + "-01");
  return {
    start,
    end: addCalendarDays(
      start,
      view === "today" ? 1 : view === "week" ? 7 : 42,
    ),
  };
}
export function navigateCalendar(
  view: CalendarView,
  date: string,
  delta: -1 | 1,
) {
  if (view !== "month")
    return checkedDate(
      addCalendarDays(date, delta * (view === "week" ? 7 : 1)),
    );
  const d = new Date(calendarDay(date));
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + delta);
  const month = checkedDate(d.toISOString().slice(0, 10));
  const next = new Date(d);
  next.setUTCMonth(next.getUTCMonth() + 1);
  next.setUTCDate(0);
  return (
    month.slice(0, 8) +
    String(Math.min(day, next.getUTCDate())).padStart(2, "0")
  );
}
function checkedDate(date: string) {
  calendarDay(date);
  return date;
}
export function calendarToday(now: Date, timezone: string) {
  return localCalendarDate(now, timezone);
}
export function filterCalendar(
  items: CalendarItem[],
  kinds: readonly CalendarKind[],
) {
  return items.filter((item) => kinds.includes(item.kind));
}
function kind(category: string): CalendarKind {
  return category.includes("exam")
    ? "exam"
    : ["holiday", "vacation", "closure"].includes(category)
      ? "holiday"
      : "other";
}
function active(item: CalendarItem) {
  return ["scheduled", "replacement", "unresolved"].includes(item.status);
}
function overlaps(a: CalendarItem, b: CalendarItem) {
  return !!(
    a.start &&
    a.end &&
    b.start &&
    b.end &&
    a.start < b.end &&
    b.start < a.end
  );
}
function warning(item: CalendarItem, text: string) {
  if (!item.conflicts.includes(text)) item.conflicts.push(text);
}
function live(e: { deleted_at?: string | null }) {
  return !e.deleted_at;
}
function stream(label: string) {
  return /\b(lab|laboratory|practical)\b/i.test(label) ? "practical" : "theory";
}
function identity(e: CalendarEntry) {
  return e.subject_id || e.subject_code?.trim().toLowerCase() || e.id;
}
export function projectAcademicCalendar(input: {
  owner: string;
  semester: string;
  section: string;
  timezone: string;
  start: string;
  end: string;
  includeDrafts?: boolean;
  versions: CalendarVersion[];
  entries: CalendarEntry[];
  exceptions: CalendarException[];
  events: CalendarEvent[];
}): { items: CalendarItem[]; warnings: string[] } {
  const { owner, semester, section, start, end } = input;
  if (
    calendarDay(end) <= calendarDay(start) ||
    calendarDay(end) - calendarDay(start) > 42 * 86400000
  )
    throw new Error("Calendar windows must contain 1–42 days.");
  const scoped = (r: {
    user_id: string;
    semester_id: string;
    section_id: string;
  }) =>
    r.user_id === owner &&
    r.semester_id === semester &&
    (section === "*" || r.section_id === section);
  const versions = input.versions.filter(
    (v) =>
      scoped(v) &&
      live(v) &&
      (v.status === "active" || (input.includeDrafts && v.status === "draft")),
  );
  const warnings: string[] = [];
  if (versions.some((v) => v.timezone !== input.timezone))
    warnings.push(
      "Some timetables use another timezone. Select that timezone to view them; times have not been converted.",
    );
  if (
    versions.some(
      (v, i) =>
        v.status === "active" &&
        versions
          .slice(i + 1)
          .some(
            (other) =>
              other.status === "active" &&
              other.section_id === v.section_id &&
              (v.starts_on ?? start) < (other.ends_on_exclusive ?? end) &&
              (other.starts_on ?? start) < (v.ends_on_exclusive ?? end) &&
              (v.starts_on ?? start) < end &&
              (other.starts_on ?? start) < end &&
              (v.ends_on_exclusive ?? end) > start &&
              (other.ends_on_exclusive ?? end) > start,
          ),
    )
  )
    warnings.push(
      "Multiple active timetable versions overlap in this period. All occurrences are shown; review version dates.",
    );
  const items: CalendarItem[] = [],
    seen = new Set<string>();
  const slots = new Map<string, CalendarItem>();
  function append(item: CalendarItem) {
    if (items.length >= 5000)
      throw new Error(
        "Calendar has too many occurrences. Select one section or a shorter view.",
      );
    items.push(item);
  }
  for (const version of versions.filter((v) => v.timezone === input.timezone)) {
    const entries = input.entries.filter(
      (e) =>
        scoped(e) &&
        live(e) &&
        e.version_id === version.id &&
        e.section_id === version.section_id,
    );
    const exceptions = [
      ...new Map(input.exceptions.map((e) => [e.id, e])).values(),
    ].filter(
      (e) =>
        scoped(e) &&
        live(e) &&
        e.version_id === version.id &&
        e.section_id === version.section_id &&
        (!e.entry_id || entries.some((row) => row.id === e.entry_id)),
    );
    const byId = new Map(entries.map((e) => [e.id, e]));
    for (
      let week = weekStart(start);
      week < end;
      week = addCalendarDays(week, 7)
    ) {
      for (const occurrence of projectTimetableWeek(
        entries,
        exceptions,
        week,
        version,
      )) {
        if (occurrence.date < start || occurrence.date >= end) continue;
        const entry = byId.get(occurrence.entryId)!;
        const key = version.id + ":" + occurrence.key;
        if (seen.has(key)) continue;
        seen.add(key);
        const item: CalendarItem = {
          id: key,
          recordId: entry.id,
          date: occurrence.date,
          title: occurrence.subject,
          kind: "class",
          origin: "timetable",
          sectionId: version.section_id,
          versionId: version.id,
          start: occurrence.start,
          end: occurrence.end,
          units: occurrence.units,
          faculty: occurrence.faculty,
          room: occurrence.room,
          originalDate: occurrence.originalDate,
          status: occurrence.status,
          verification: version.status === "draft" ? "draft" : "timetable",
          notes: occurrence.notes,
          conflicts: [],
          entryIds: [entry.id],
          aliases: [entry.subject_label],
          rangeStart: occurrence.date,
          rangeEnd: addCalendarDays(occurrence.date, 1),
        };
        // Collapse only identical slots with a known shared subject identity. Keep theory/lab separate.
        const slot = JSON.stringify([
          item.versionId,
          item.date,
          item.originalDate,
          item.start,
          item.end,
          item.units,
          item.faculty,
          item.room,
          item.status,
          item.notes,
          identity(entry),
          stream(entry.subject_label),
        ]);
        const duplicate = slots.get(slot);
        if (duplicate) {
          duplicate.entryIds.push(entry.id);
          if (!duplicate.aliases.includes(item.title))
            duplicate.aliases.push(item.title);
        } else {
          slots.set(slot, item);
          append(item);
        }
      }
    }
    for (const exception of exceptions.filter((e) => !e.entry_id)) {
      const from = [start, exception.starts_on, version.starts_on ?? start]
        .sort()
        .at(-1)!;
      const to = [
        end,
        exception.ends_on_exclusive,
        version.ends_on_exclusive ?? end,
      ].sort()[0];
      for (let date = from; date < to; date = addCalendarDays(date, 1)) {
        const id = version.id + ":exception:" + exception.id + ":" + date;
        if (seen.has(id)) continue;
        seen.add(id);
        append({
          id,
          recordId: exception.id,
          date,
          title: exception.kind.replaceAll("_", " "),
          kind: kind(exception.kind),
          origin: "exception",
          sectionId: version.section_id,
          versionId: version.id,
          start: null,
          end: null,
          units: null,
          faculty: null,
          room: null,
          originalDate: date,
          status: "note",
          verification: "manual",
          notes: [
            exception.reason,
            "Teaching effect: " + exception.teaching_effect,
          ],
          conflicts: [],
          entryIds: [],
          aliases: [],
          rangeStart: exception.starts_on,
          rangeEnd: exception.ends_on_exclusive,
        });
      }
    }
  }
  const eventIds = new Set<string>();
  for (const event of input.events) {
    if (
      event.user_id !== owner ||
      event.semester_id !== semester ||
      event.reviewed_by !== owner ||
      !event.reviewed_at ||
      (event.calendar_status && event.calendar_status !== "active") ||
      eventIds.has(event.id)
    )
      continue;
    eventIds.add(event.id);
    // Date-only evidence is never interpreted as a timezone-bearing instant.
    if (calendarDay(event.ends_on_exclusive) <= calendarDay(event.starts_on))
      throw new Error("Invalid accepted event range.");
    const eventKind = kind(event.category);
    for (
      let date = event.starts_on < start ? start : event.starts_on;
      date < end && date < event.ends_on_exclusive;
      date = addCalendarDays(date, 1)
    ) {
      append({
        id: "academic:" + event.id + ":" + date,
        recordId: event.id,
        date,
        title: event.title,
        kind: eventKind,
        origin: "academic",
        sectionId: null,
        versionId: null,
        start: event.start_time,
        end: event.end_time,
        units: null,
        faculty: null,
        room: null,
        originalDate: event.starts_on,
        status: "academic",
        verification:
          event.category === "exam_period"
            ? "exam-window"
            : eventKind === "exam"
              ? event.exam_date_confirmed_by === owner &&
                event.exam_date_confirmed_at
                ? "exam-confirmed"
                : "exam-unconfirmed"
              : "reviewed",
        notes: event.start_time
          ? ["Time as provided; source timezone not recorded."]
          : [],
        conflicts: [],
        entryIds: [],
        aliases: [],
        rangeStart: event.starts_on,
        rangeEnd: event.ends_on_exclusive,
      });
    }
  }
  const dates = new Map<string, CalendarItem[]>();
  for (const item of items) {
    const day = dates.get(item.date) ?? [];
    day.push(item);
    dates.set(item.date, day);
  }
  for (const day of dates.values())
    for (let i = 0; i < day.length; i++) {
      const a = day[i];
      if (a.status === "unresolved")
        warning(a, "Multiple teaching exceptions require review.");
      for (let j = i + 1; j < day.length; j++) {
        const b = day[j];
        let message = "";
        if (
          active(a) &&
          active(b) &&
          overlaps(a, b) &&
          (a.sectionId === b.sectionId ||
            (a.faculty && a.faculty === b.faculty) ||
            (a.room && a.room === b.room))
        )
          message =
            "Classes overlap in section, faculty or room. Review the timetable.";
        else {
          const c = active(a) ? a : active(b) ? b : null;
          const other = c === a ? b : a;
          if (
            c &&
            (!other.sectionId || other.sectionId === c.sectionId) &&
            (other.kind === "holiday" || other.kind === "exam")
          )
            message =
              "Teaching shares this date with a holiday, closure or exam. Review teaching exceptions; no automatic cancellation.";
        }
        if (message) {
          warning(a, message);
          warning(b, message);
        }
      }
    }
  return {
    items: items.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.start ?? "").localeCompare(b.start ?? "") ||
        a.id.localeCompare(b.id),
    ),
    warnings,
  };
}
