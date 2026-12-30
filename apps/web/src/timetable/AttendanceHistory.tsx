import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { attendanceRepo } from "./attendance";
import { markingRow } from "./marking";
import {
  Feedback,
  markHelp,
  type useMarking,
  MarkControls,
} from "./MarkControls";
import "./timetable.css";

export default function AttendanceHistory({
  owner,
  semester,
  editor,
  roster,
  refreshing,
}: {
  owner: string;
  semester: string;
  editor: ReturnType<typeof useMarking>;
  roster: Awaited<ReturnType<typeof attendanceRepo.roster>>;
  refreshing: boolean;
}) {
  const context = useQuery({
    queryKey: ["marks", owner, semester, "history"],
    enabled: !!semester,
    staleTime: 0,
    queryFn: ({ signal }) =>
      attendanceRepo.historyContext(owner, semester, signal),
  });
  const data =
    context.data && editor.marks && editor.subjects
      ? {
          ...roster,
          ...context.data,
          marks: editor.marks,
          subjects: editor.subjects,
        }
      : null;
  const now = new Date();
  const rows = data
    ? [...data.marks].sort((a, b) =>
        (b.effective_date + b.starts_at).localeCompare(
          a.effective_date + a.starts_at,
        ),
      )
    : [];
  return (
    <section className="tt-app tt-embedded" aria-label="Attendance history">
      <div className="tt-panel mark-history">
        <div className="mark-heading">
          <div>
            <h2>Attendance history</h2>
            <p>
              Choose a status to correct a saved class. The original subject and
              units stay on record.
            </p>
          </div>
        </div>
        <p>{markHelp}</p>
        <Feedback editor={editor} />
        {context.error && (
          <p role="alert">
            The timetable or academic calendar is unavailable.{" "}
            <button onClick={() => void editor.refresh()}>Retry</button>
          </p>
        )}
        {(editor.loading || context.isFetching) && !data && (
          <p role="status">Loading attendance history…</p>
        )}
        {data &&
          !editor.error &&
          !context.error &&
          (!rows.length ? (
            <p className="mark-empty">
              No saved classes yet.{" "}
              <Link to="/calendar">Mark your first class in Calendar</Link>
            </p>
          ) : (
            rows.map((m) => {
              const row = markingRow(data, m.entry_id, m.original_date, now);
              return (
                <article className="mark-record" key={m.id}>
                  <div>
                    <span>
                      {m.effective_date} · {m.starts_at.slice(0, 5)}–
                      {m.ends_at.slice(0, 5)}
                    </span>
                    <h3>{m.subject_name || m.subject_code}</h3>
                    <small>
                      Revision {m.revision}
                      {m.original_date !== m.effective_date
                        ? " · Originally " + m.original_date
                        : ""}
                    </small>
                  </div>
                  {row ? (
                    <MarkControls
                      row={row}
                      editor={editor}
                      disabled={context.isFetching || refreshing}
                    />
                  ) : (
                    <p>
                      {m.status} · {m.subject_code} · {m.units_snapshot} units.
                      Schedule unavailable. Refresh before editing.
                    </p>
                  )}
                </article>
              );
            })
          ))}
      </div>
    </section>
  );
}
