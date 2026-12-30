export interface WeeklyEntry {
  id: string;
  subject_label: string;
  weekday: number;
  starts_at: string;
  ends_at: string;
  faculty: string | null;
  room: string | null;
  attendance_units: number;
  deleted_at: string | null;
}
export interface ScheduleException {
  id: string;
  entry_id: string | null;
  kind: string;
  recurrence_mode: string;
  starts_on: string;
  ends_on_exclusive: string;
  interval_weeks: number | null;
  teaching_effect: string;
  replacement_on: string | null;
  replacement_starts_at: string | null;
  replacement_ends_at: string | null;
  replacement_faculty: string | null;
  replacement_room: string | null;
  reason: string;
  deleted_at: string | null;
}
export interface Occurrence {
  key: string;
  entryId: string;
  originalDate: string;
  date: string;
  subject: string;
  start: string;
  end: string;
  faculty: string | null;
  room: string | null;
  units: number;
  status: "scheduled" | "cancelled" | "moved" | "replacement" | "unresolved";
  notes: string[];
}
export function calendarDay(value: string): number {
  const n = Date.parse(value + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(n) ||
    new Date(n).toISOString().slice(0, 10) !== value
  )
    throw new RangeError("Invalid calendar date");
  return n;
}
export function addCalendarDays(value: string, days: number): string {
  if (!Number.isInteger(days))
    throw new RangeError("Day offset must be an integer");
  return new Date(calendarDay(value) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
export function isoWeekday(value: string): number {
  return new Date(calendarDay(value)).getUTCDay() || 7;
}
export function weekStart(value: string): string {
  return addCalendarDays(value, 1 - isoWeekday(value));
}
export function localCalendarDate(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return get("year") + "-" + get("month") + "-" + get("day");
}
export function matchesTeachingDate(
  x: ScheduleException,
  entryId: string | null,
  date: string,
): boolean {
  if (
    x.deleted_at ||
    (x.entry_id !== null && x.entry_id !== entryId) ||
    date < x.starts_on ||
    date >= x.ends_on_exclusive
  )
    return false;
  if (x.recurrence_mode !== "weekly") return true;
  if (
    !x.interval_weeks ||
    !Number.isInteger(x.interval_weeks) ||
    x.interval_weeks < 1
  )
    throw new RangeError("Invalid weekly interval");
  return (
    Math.floor((calendarDay(date) - calendarDay(x.starts_on)) / 604_800_000) %
      x.interval_weeks ===
    0
  );
}
export function projectTimetableWeek(
  entries: readonly WeeklyEntry[],
  exceptions: readonly ScheduleException[],
  dateInWeek: string,
  range: { starts_on: string | null; ends_on_exclusive: string | null },
): Occurrence[] {
  const first = weekStart(dateInWeek),
    end = addCalendarDays(first, 7);
  const within = (date: string) =>
    (!range.starts_on || date >= range.starts_on) &&
    (!range.ends_on_exclusive || date < range.ends_on_exclusive);
  const live = entries.filter((e) => !e.deleted_at);
  const rows: Occurrence[] = [];
  const effects = (e: WeeklyEntry, date: string) =>
    exceptions.filter((x) => matchesTeachingDate(x, e.id, date));
  const make = (e: WeeklyEntry, date: string): Occurrence => ({
    key: e.id + ":" + date,
    entryId: e.id,
    originalDate: date,
    date,
    subject: e.subject_label,
    start: e.starts_at.slice(0, 5),
    end: e.ends_at.slice(0, 5),
    faculty: e.faculty,
    room: e.room,
    units: e.attendance_units,
    status: "scheduled",
    notes: [],
  });
  for (let i = 0; i < 7; i++) {
    const date = addCalendarDays(first, i);
    if (!within(date)) continue;
    for (const e of live.filter((e) => e.weekday === isoWeekday(date))) {
      const row = make(e, date),
        all = effects(e, date),
        changes = all.filter((x) => x.teaching_effect !== "none");
      row.notes = all.map((x) => x.reason);
      if (changes.length > 1) row.status = "unresolved";
      else if (changes[0]?.teaching_effect === "cancel")
        row.status = "cancelled";
      else if (changes[0]?.teaching_effect === "reschedule")
        row.status = "moved";
      rows.push(row);
    }
  }
  for (const x of exceptions) {
    if (
      x.deleted_at ||
      x.kind !== "reschedule" ||
      !x.replacement_on ||
      x.replacement_on < first ||
      x.replacement_on >= end ||
      !within(x.replacement_on)
    )
      continue;
    const e = live.find((e) => e.id === x.entry_id);
    if (
      !e ||
      !within(x.starts_on) ||
      e.weekday !== isoWeekday(x.starts_on) ||
      !x.replacement_starts_at ||
      !x.replacement_ends_at
    )
      continue;
    const changes = effects(e, x.starts_on).filter(
      (item) => item.teaching_effect !== "none",
    );
    if (changes.length !== 1 || changes[0].id !== x.id) continue;
    const row = make(e, x.starts_on);
    rows.push({
      ...row,
      key: row.key + ":replacement",
      date: x.replacement_on,
      start: x.replacement_starts_at.slice(0, 5),
      end: x.replacement_ends_at.slice(0, 5),
      faculty: x.replacement_faculty ?? e.faculty,
      room: x.replacement_room ?? e.room,
      status: "replacement",
      notes: [x.reason + " · moved from " + x.starts_on],
    });
  }
  return rows.sort((a, b) =>
    (a.date + a.start + a.key).localeCompare(b.date + b.start + b.key),
  );
}
