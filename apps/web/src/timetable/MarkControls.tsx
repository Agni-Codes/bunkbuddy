import { useState, useRef, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { MarkStatus } from "@bunkbuddy/shared";
import { AttendanceError, attendanceRepo } from "./attendance";
import { bulkTargets, markCommand, type MarkingRow } from "./marking";
import "./marking.css";

const labels = { present: "Present", absent: "Absent", cancelled: "Cancelled" };
export const markHelp =
  "Unmarked classes don’t count. Cancelled means the class did not take place and is excluded from totals.";

export function useMarking(owner: string, semester: string, selection = "") {
  const cache = useQueryClient();
  const scope = semester + ":" + selection;
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{
    scope: string;
    error: boolean;
    message: string;
  } | null>(null);
  const lock = useRef(false);
  const current = useRef("");
  useEffect(() => {
    current.current = semester;
    return () => {
      current.current = "";
    };
  }, [semester]);
  const marks = useQuery({
    queryKey: ["marks", owner, semester, "records"],
    enabled: !!semester,
    staleTime: 0,
    queryFn: ({ signal }) => attendanceRepo.marks(owner, semester, signal),
  });
  const subjects = useQuery({
    queryKey: ["subjects", owner, semester],
    enabled: !!semester,
    queryFn: ({ signal }) => attendanceRepo.subjects(owner, semester, signal),
  });
  async function refresh() {
    await Promise.all(
      ["marks", "calendar", "subjects", "timetable"].map((group) =>
        cache.invalidateQueries({ queryKey: [group, owner, semester] }),
      ),
    );
  }
  async function save(rows: MarkingRow[], status: MarkStatus) {
    if (
      lock.current ||
      !rows.length ||
      !semester ||
      current.current !== semester
    )
      return;
    lock.current = true;
    setSaving(true);
    setNotice(null);
    let completed = 0;
    try {
      for (const row of rows) {
        if (
          current.current !== semester ||
          row.entry.user_id !== owner ||
          row.entry.semester_id !== semester
        )
          throw new AttendanceError(
            "Selection changed. Review the saved classes before continuing.",
          );
        await attendanceRepo.save(owner, markCommand(row, status));
        completed++;
      }
      await cache.invalidateQueries({ queryKey: ["marks", owner, semester] });
      setNotice({
        scope,
        error: false,
        message:
          completed === 1 ? "Attendance saved." : completed + " classes saved.",
      });
    } catch (error) {
      const why =
        error instanceof AttendanceError
          ? error.message
          : "Could not confirm the save. Refresh and review before trying again.";
      setNotice({
        scope,
        error: true,
        message:
          (rows.length > 1
            ? completed +
              " of " +
              rows.length +
              " saved. Stopped at " +
              rows[completed]?.name +
              ". "
            : "") + why,
      });
      await refresh();
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  return {
    marks: marks.data,
    subjects: subjects.data,
    save,
    saving,
    refresh: () => {
      setNotice(null);
      return refresh();
    },
    notice: notice?.scope === scope ? notice : null,
    error: marks.error || subjects.error,
    loading: marks.isFetching || subjects.isFetching,
  };
}
type Editor = ReturnType<typeof useMarking>;
export function Feedback({ editor }: { editor: Editor }) {
  if (editor.error)
    return (
      <p role="alert" className="tt-notice">
        {editor.notice?.error && editor.notice.message + " "}
        Attendance could not be loaded.{" "}
        <button onClick={() => void editor.refresh()}>Retry attendance</button>
      </p>
    );
  if (editor.saving)
    return (
      <p role="status" className="mark-message">
        Saving attendance…
      </p>
    );
  if (editor.notice)
    return (
      <p
        role={editor.notice.error ? "alert" : "status"}
        className="mark-message"
      >
        {editor.notice.message}
        {editor.notice.error && (
          <>
            {" "}
            <button onClick={() => void editor.refresh()}>
              Refresh records
            </button>
          </>
        )}
      </p>
    );
  return null;
}
export function labelFor(row: MarkingRow) {
  return row.mark ? labels[row.mark.status] : "Unmarked";
}
export function MarkControls({
  row,
  editor,
  disabled = false,
}: {
  row: MarkingRow;
  editor: Editor;
  disabled?: boolean;
}) {
  const [reviewed, setReviewed] = useState<string | null>(null);
  const schedule = JSON.stringify([
    row.mark?.revision,
    row.move?.id,
    row.move?.revision,
    row.date,
    row.start,
    row.end,
  ]);
  const review = reviewed === schedule;
  return (
    <div
      className="mark-options"
      role="group"
      aria-label={"Attendance for " + row.name}
    >
      <div className="mark-current">
        <strong>{labelFor(row)}</strong>
        <span>
          {row.code} · {row.units} {row.units === 1 ? "unit" : "units"}
        </span>
      </div>
      {row.reason ? (
        <span className="mark-reason">{row.reason}</span>
      ) : (
        <>
          {row.reconcile && (
            <div className="mark-review">
              Rescheduled from {row.mark?.effective_date} at{" "}
              {row.mark?.starts_at.slice(0, 5)} to {row.date} at {row.start}–
              {row.end}. Review the time, then choose a status to include this
              change.
              <label>
                <input
                  type="checkbox"
                  checked={review}
                  onChange={(e) =>
                    setReviewed(e.target.checked ? schedule : null)
                  }
                />{" "}
                I reviewed the new time
              </label>
            </div>
          )}
          <div className="mark-choices">
            {(["present", "absent", "cancelled"] as const).map((s) => (
              <button
                type="button"
                key={s}
                aria-pressed={row.mark?.status === s}
                disabled={
                  disabled ||
                  editor.saving ||
                  editor.loading ||
                  (row.reconcile && !review)
                }
                onClick={() => {
                  if (row.mark?.status !== s || row.reconcile)
                    void editor.save([row], s);
                }}
              >
                {labels[s]}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
type BulkStatus = "present" | "absent";
export function DayActions({
  rows,
  date,
  editor,
  disabled,
}: {
  rows: MarkingRow[];
  date: string;
  editor: Editor;
  disabled: boolean;
}) {
  const [pending, setPending] = useState<{
    status: BulkStatus;
    rows: MarkingRow[];
  } | null>(null);
  const blocked = disabled || editor.loading || editor.saving;
  // Keep the original reviewed revisions. Never rebuild a confirmation with newer data.
  const valid =
    pending &&
    JSON.stringify(pending.rows.map((r) => markCommand(r, pending.status))) ===
      JSON.stringify(
        bulkTargets(rows, date, pending.status).map((r) =>
          markCommand(r, pending.status),
        ),
      );
  return (
    <div className="mark-day">
      <div>
        <strong>Day attendance</strong>
        <p>
          Applies to eligible classes on this day. Skips cancelled classes and
          schedule changes awaiting review.
        </p>
      </div>
      <div className="tt-actions">
        {valid ? (
          <>
            <span>
              Mark {pending.rows.length} {pending.status}? This replaces earlier
              choices.
            </span>
            <button
              disabled={blocked}
              onClick={() => {
                setPending(null);
                void editor.save(pending.rows, pending.status);
              }}
            >
              Confirm {pending.rows.length}{" "}
              {pending.rows.length === 1 ? "change" : "changes"}
            </button>
            <button onClick={() => setPending(null)}>Back</button>
          </>
        ) : (
          (["present", "absent"] as const).map((status) => {
            const targets = bulkTargets(rows, date, status);
            return (
              <button
                key={status}
                disabled={blocked || !targets.length}
                onClick={() => {
                  if (targets.some((r) => r.mark))
                    setPending({ status, rows: targets });
                  else void editor.save(targets, status);
                }}
              >
                All {labels[status]}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
