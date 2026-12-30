import { attendance } from "./attendance";
import { calendarDay, localCalendarDate } from "./timetable";

export interface UnitMark {
  entry_id: string;
  original_date: string;
  effective_date: string;
  revision: number;
  status: "present" | "absent" | "cancelled" | null;
  units_snapshot: number;
  subject_code: string;
}
export function canMarkDate(
  effectiveDate: string,
  timezone: string,
  now: Date,
) {
  calendarDay(effectiveDate);
  return effectiveDate <= localCalendarDate(now, timezone);
}

// For persisted data the countable RPC owns calendar and exception eligibility.
// Reconcile repeated snapshots before filtering out non-counting revisions.
export function aggregateMarks(marks: readonly UnitMark[], required = 0.75) {
  const latest = new Map<string, UnitMark>();
  for (const mark of marks) {
    const key = mark.entry_id + ":" + mark.original_date;
    const prior = latest.get(key);
    if (
      prior?.revision === mark.revision &&
      (prior.status !== mark.status ||
        prior.units_snapshot !== mark.units_snapshot ||
        prior.subject_code !== mark.subject_code ||
        prior.effective_date !== mark.effective_date)
    )
      throw new RangeError("Conflicting attendance revisions");
    if (!prior || mark.revision > prior.revision) latest.set(key, mark);
  }
  const totals = new Map<string, { attended: number; held: number }>();
  let attended = 0,
    held = 0;
  for (const mark of latest.values()) {
    if (mark.status === null || mark.status === "cancelled") continue;
    const code = mark.subject_code.trim().toUpperCase(),
      units = mark.units_snapshot;
    if (!code || !Number.isSafeInteger(units) || units <= 0)
      throw new RangeError("Invalid attendance snapshot");
    const row = totals.get(code) ?? { attended: 0, held: 0 };
    if (mark.status === "present") {
      row.attended += units;
      attended += units;
    }
    row.held += units;
    held += units;
    totals.set(code, row);
  }
  const summarize = (counts: { attended: number; held: number }) => ({
    ...counts,
    ...attendance({ ...counts, required }),
  });
  return {
    overall: summarize({ attended, held }),
    byCode: new Map(
      [...totals].map(([code, counts]) => [code, summarize(counts)]),
    ),
  };
}
