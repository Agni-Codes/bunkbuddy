import { useQuery } from "@tanstack/react-query";
import { addCalendarDays } from "@bunkbuddy/core";
import { academicApi } from "./academic-api";
export function AcceptedEvents({
  userId,
  semester,
  onSource,
}: {
  userId: string;
  semester: string;
  onSource: (id: string) => void;
}) {
  const query = useQuery({
    queryKey: ["academic", userId, semester, "events"],
    queryFn: ({ signal }) => academicApi.events(semester, signal),
  });
  return (
    <section
      className="tt-accepted-events"
      aria-label="Accepted academic events"
    >
      <div>
        <span className="tt-kicker">YOUR REVIEWED CALENDAR</span>
        <h3>Accepted academic events</h3>
        <p>
          Only explicitly accepted events appear here. Source authenticity
          remains unverified; these events do not cancel timetable classes
          automatically.
        </p>
      </div>
      {query.isLoading && <p role="status">Loading accepted events…</p>}
      {query.error && (
        <p role="alert">
          {query.error.message}
          <button onClick={() => void query.refetch()}>
            Retry accepted events
          </button>
        </p>
      )}
      {query.data?.events.length === 0 && (
        <p>No accepted events for this semester.</p>
      )}
      {query.data?.events.map((event) => (
        <article className="tt-accepted-event" key={event.id}>
          <div className="tt-list-row">
            <div>
              <span className="tt-kicker">
                {event.category.replaceAll("_", " ")}
              </span>
              <h3>{event.title}</h3>
              <p>
                {event.starts_on} –{" "}
                {addCalendarDays(event.ends_on_exclusive, -1)}
                {event.start_time
                  ? " · " +
                    event.start_time +
                    (event.end_time ? "–" + event.end_time : "")
                  : ""}
              </p>
              <p>
                {[event.subject_label, event.exam_type, event.venue]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <p>{event.description}</p>
              <p>
                Reviewed by you · {new Date(event.reviewed_at).toLocaleString()}{" "}
                · revision {event.revision} · source authenticity unverified
              </p>
              {event.exam_date_confirmed_at && (
                <p>
                  Exam date/range explicitly confirmed by you. This is not
                  university verification.
                </p>
              )}
            </div>
          </div>
          <details>
            <summary>Evidence and provenance</summary>
            {query.data.evidence
              .filter((e) => e.event_id === event.id)
              .map((e) => (
                <div key={e.id} className="tt-provenance">
                  <p>
                    Source {e.source_id} · page {e.page_number}, line{" "}
                    {e.line_number} · {e.method} · extraction {e.run_id}
                  </p>
                  {e.source_deleted ? (
                    <p>
                      Original source deleted. Its quotations, recognition
                      scores and extraction text were erased; reviewed event
                      values and this reference were retained.
                    </p>
                  ) : (
                    <>
                      <blockquote>{e.quote}</blockquote>
                      <button onClick={() => onSource(e.source_id)}>
                        Review original evidence
                      </button>
                    </>
                  )}
                </div>
              ))}
          </details>
        </article>
      ))}
    </section>
  );
}
