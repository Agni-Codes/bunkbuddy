import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent,
} from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  addCalendarDays,
  calendarToday,
  calendarWindow,
  navigateCalendar,
  projectAcademicCalendar,
  filterCalendar,
  type CalendarItem,
  type CalendarKind,
  type CalendarView,
} from "@bunkbuddy/core";
import type { AcademicEvent } from "@bunkbuddy/shared";
import { AccountGate, useAccount } from "./Account";
import { WorkspaceShell } from "./WorkspaceShell";
import { timetableRepository as repository, readableError } from "./repository";
import { academicApi } from "./academic-api";
import {
  DayActions,
  Feedback,
  labelFor,
  MarkControls,
  markHelp,
  useMarking,
} from "./MarkControls";
import { markingRow, type MarkingRow } from "./marking";
import "./calendar.css";

const PrivatePage = lazy(() =>
  import("./CalendarReview").then((m) => ({ default: m.PrivatePage })),
);
const types: { kind: CalendarKind; label: string }[] = [
  { kind: "class", label: "Classes" },
  { kind: "holiday", label: "Holidays & closures" },
  { kind: "exam", label: "Exams" },
  { kind: "other", label: "Other academic events" },
];
const verification: Record<CalendarItem["verification"], string> = {
  timetable: "Active timetable",
  draft: "Draft preview · unconfirmed",
  reviewed: "Reviewed academic event",
  manual: "Manual date · unverified",
  "exam-confirmed": "Exam date confirmed by you",
  "exam-unconfirmed": "Exam date unconfirmed",
  "exam-window": "Reviewed exam window · individual dates unconfirmed",
};
function dateLabel(
  date: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    day: "numeric",
    month: "short",
  },
) {
  return new Intl.DateTimeFormat("en-GB", {
    ...options,
    timeZone: "UTC",
  }).format(new Date(date + "T12:00:00Z"));
}
function clock(now: Date, zone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
}
function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}
function Details({
  attendance,
  item,
  event,
  evidence,
  semester,
  owner,
  section,
  onClose,
  returnFocus,
}: {
  attendance: ReactNode;
  returnFocus: HTMLElement | null;
  item: CalendarItem;
  event?: AcademicEvent;
  evidence: Awaited<ReturnType<typeof academicApi.calendar>>["evidence"];
  semester: string;
  owner: string;
  section: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<string | null>(null),
    [page, setPage] = useState(1);
  const sources = useQuery({
    queryKey: ["calendar", owner, semester, "sources"],
    queryFn: ({ signal }) => academicApi.sources(semester, signal),
    enabled: item.origin === "academic",
  });
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      returnFocus?.focus();
    };
  }, [returnFocus]);
  const source = sources.data?.find(
    (s) => s.id === preview && s.status === "ready",
  );
  return (
    <dialog
      ref={dialog}
      className="tt-dialog cal-detail"
      aria-labelledby="calendar-detail-title"
      onCancel={onClose}
    >
      <div className="tt-dialog-head">
        <span className="tt-kicker">EVENT DETAILS</span>
        <button autoFocus onClick={onClose} aria-label="Close event details">
          Close
        </button>
      </div>
      <h2 id="calendar-detail-title">{item.title}</h2>
      <p className={"cal-label cal-" + item.kind}>
        {verification[item.verification]}
      </p>
      <dl className="cal-facts">
        <div>
          <dt>Date</dt>
          <dd>
            {dateLabel(item.rangeStart, {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
            {item.rangeEnd !== addCalendarDays(item.rangeStart, 1) &&
              " – " +
                dateLabel(addCalendarDays(item.rangeEnd, -1), {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
          </dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>
            {item.start
              ? item.start.slice(0, 5) +
                (item.end ? "–" + item.end.slice(0, 5) : "")
              : "All day / time not provided"}
          </dd>
        </div>
        <div>
          <dt>Scope</dt>
          <dd>{item.sectionId ? section : "Semester-wide · all sections"}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{item.status}</dd>
        </div>
        {item.units !== null && (
          <div>
            <dt>Attendance units</dt>
            <dd>
              {item.units} ·{" "}
              {item.status === "cancelled" || item.status === "moved"
                ? "not a teaching occurrence"
                : "planned; does not change recorded attendance"}
            </dd>
          </div>
        )}
        {item.origin === "timetable" && (
          <>
            <div>
              <dt>Faculty</dt>
              <dd>{item.faculty ?? "Unknown"}</dd>
            </div>
            <div>
              <dt>Room</dt>
              <dd>{item.room ?? "Unknown"}</dd>
            </div>
          </>
        )}
        {item.status === "replacement" && (
          <div>
            <dt>Rescheduled from</dt>
            <dd>{dateLabel(item.originalDate)}</dd>
          </div>
        )}
        {event && (
          <>
            <div>
              <dt>Category</dt>
              <dd>{event.category.replaceAll("_", " ")}</dd>
            </div>
            <div>
              <dt>Subject</dt>
              <dd>{event.subject_label ?? "Not provided"}</dd>
            </div>
            <div>
              <dt>Exam type</dt>
              <dd>{event.exam_type ?? "Not provided"}</dd>
            </div>
            <div>
              <dt>Venue</dt>
              <dd>{event.venue ?? "Not provided"}</dd>
            </div>
            <div>
              <dt>Review</dt>
              <dd>
                Revision {event.revision} · reviewed{" "}
                {new Date(event.reviewed_at).toLocaleString()}
              </dd>
            </div>
          </>
        )}
      </dl>
      {attendance}
      {event?.description && <p>{event.description}</p>}
      {item.aliases.length > 1 && (
        <p>
          Matching timetable labels: {item.aliases.join(" / ")}. Counted once;{" "}
          {item.entryIds.length} source entries retained.
        </p>
      )}
      {item.notes.map((note, i) => (
        <p key={i}>{note}</p>
      ))}
      {item.conflicts.length > 0 && (
        <div className="tt-notice" role="status">
          {item.conflicts.map((c) => (
            <p key={c}>{c}</p>
          ))}
        </div>
      )}
      {item.origin === "academic" ? (
        <>
          <h3>Source & evidence</h3>
          <p>
            Reviewed by you. University authenticity remains unverified. Exam
            windows do not establish individual exam dates.
          </p>
          {sources.isPending && (
            <p role="status">Loading private source metadata…</p>
          )}
          {sources.error && (
            <p role="alert">
              Source metadata unavailable. {readableError(sources.error)}
            </p>
          )}
          {!evidence.length && <p>No retained source evidence is available.</p>}
          {evidence.map((e) => {
            const src = sources.data?.find((s) => s.id === e.source_id);
            return (
              <article key={e.id} className="cal-evidence">
                <p>
                  <strong>
                    {e.source_deleted
                      ? "Original source deleted"
                      : (src?.original_filename ?? "Private source")}
                  </strong>{" "}
                  · page {e.page_number}, line {e.line_number}
                </p>
                <p className="cal-id">
                  Source {e.source_id} · {e.method}
                </p>
                {e.quote ? (
                  <blockquote>{e.quote}</blockquote>
                ) : (
                  <p>Quotation removed under source retention rules.</p>
                )}
                {e.source_deleted ? (
                  <p>Retained provenance only; original file unavailable.</p>
                ) : (
                  src?.status === "ready" && (
                    <button
                      onClick={() => {
                        setPreview(e.source_id);
                        setPage(e.page_number);
                      }}
                    >
                      View original page {e.page_number}
                    </button>
                  )
                )}
              </article>
            );
          })}
          {source && (
            <Suspense fallback={<p role="status">Loading private viewer…</p>}>
              <PrivatePage
                source={source}
                page={page}
                pages={evidence
                  .filter((e) => e.source_id === source.id)
                  .map((e) => e.page_number)}
                onPage={setPage}
              />
            </Suspense>
          )}
          <p>
            Manage accepted changes and source retention in{" "}
            <Link to="/timetable">timetable sources</Link>. Accepted events do
            not automatically cancel teaching.
          </p>
        </>
      ) : (
        <p>
          Source: manually maintained timetable.{" "}
          <Link to="/timetable">Manage timetable and teaching exceptions</Link>.
        </p>
      )}
    </dialog>
  );
}
function Workspace({ owner }: { owner: string }) {
  const now = useClock();
  const [semester, setSemester] = useState(""),
    [section, setSection] = useState("*"),
    [zone, setZone] = useState(""),
    [anchor, setAnchor] = useState<string | null>(null),
    [view, setView] = useState<CalendarView>("today"),
    [drafts, setDrafts] = useState(false),
    [kinds, setKinds] = useState<CalendarKind[]>(types.map((t) => t.kind)),
    [selected, setSelected] = useState<string | null>(null),
    [navigationError, setNavigationError] = useState("");
  const daysRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const semesters = useQuery({
    queryKey: ["timetable", owner, "semesters"],
    queryFn: ({ signal }) => repository.semesters(owner, signal),
  });
  const sections = useQuery({
    queryKey: ["timetable", owner, semester, "sections"],
    queryFn: ({ signal }) => repository.sections(owner, semester, signal),
    enabled: !!semester,
  });
  const timetable = useQuery({
    queryKey: ["calendar", owner, semester, section, "timetable"],
    queryFn: ({ signal }) =>
      repository.calendarData(owner, semester, section, signal),
    enabled: !!semester,
  });
  const versions = timetable.data?.versions ?? [];
  const timezone =
    zone ||
    versions.find((v) => v.status === "active")?.timezone ||
    "Asia/Kolkata";
  const zones = [
    ...new Set([
      timezone,
      "Asia/Kolkata",
      "UTC",
      ...versions.map((v) => v.timezone),
    ]),
  ];
  const today = calendarToday(now, timezone),
    date = anchor ?? today;
  let range: { start: string; end: string };
  try {
    range = calendarWindow(view, date);
  } catch {
    range = calendarWindow("today", today);
  }
  const academic = useQuery({
    queryKey: ["calendar", owner, semester, "academic", range.start, range.end],
    queryFn: ({ signal }) =>
      academicApi.calendar(semester, range.start, range.end, signal),
    enabled: !!semester,
  });
  let result: ReturnType<typeof projectAcademicCalendar> = {
      items: [],
      warnings: [],
    },
    projectionError = "";
  try {
    result = projectAcademicCalendar({
      owner,
      semester,
      section,
      timezone,
      start: range.start,
      end: range.end,
      includeDrafts: drafts,
      versions,
      entries: timetable.data?.entries ?? [],
      exceptions: timetable.data?.exceptions ?? [],
      events: academic.data?.events ?? [],
    });
  } catch (error) {
    projectionError = readableError(error);
  }
  const visible = filterCalendar(result.items, kinds);
  const editor = useMarking(owner, semester, section + date);
  const markRows = new Map<string, MarkingRow>();
  if (
    timetable.data &&
    academic.data &&
    editor.marks &&
    editor.subjects &&
    !editor.error &&
    !academic.error &&
    !timetable.error
  ) {
    const context = {
      ...timetable.data,
      events: academic.data.events,
      subjects: editor.subjects,
      marks: editor.marks,
    };
    for (const i of visible) {
      if (
        i.origin !== "timetable" ||
        i.verification === "draft" ||
        i.status === "moved" ||
        i.status === "cancelled" ||
        i.status === "unresolved"
      )
        continue;
      const row = markingRow(context, i.recordId, i.originalDate, now);
      if (row && row.date === i.date) markRows.set(i.id, row);
    }
  }
  const days: string[] = [];
  for (let d = range.start; d < range.end; d = addCalendarDays(d, 1))
    days.push(d);
  const item = result.items.find((i) => i.id === selected);
  function navigate(delta: -1 | 1) {
    try {
      const next = navigateCalendar(view, date, delta);
      calendarWindow(view, next);
      setAnchor(next);
      setNavigationError("");
    } catch {
      setNavigationError("That date is outside the supported calendar range.");
    }
  }
  function dayKeys(event: KeyboardEvent<HTMLButtonElement>, d: string) {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[
      event.key
    ];
    if (delta !== undefined) {
      event.preventDefault();
      const next = addCalendarDays(d, delta);
      daysRef.current
        ?.querySelector<HTMLButtonElement>('button[data-date="' + next + '"]')
        ?.focus();
    }
  }
  const busy = timetable.isFetching || academic.isFetching;
  function controls(i: CalendarItem) {
    const row = markRows.get(i.id);
    return row ? (
      <MarkControls key={i.id} row={row} editor={editor} disabled={busy} />
    ) : null;
  }
  const label =
    view === "month"
      ? dateLabel(date, { month: "long", year: "numeric" })
      : view === "week"
        ? dateLabel(range.start) +
          " – " +
          dateLabel(addCalendarDays(range.end, -1))
        : dateLabel(date, {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
          });
  function sectionLabel(id: string | null) {
    return sections.data?.find((s) => s.id === id)?.label ?? "Section";
  }
  return (
    <>
      <section className="tt-panel cal-scope" aria-label="Calendar scope">
        <label>
          Semester
          <select
            aria-label="Semester"
            value={semester}
            disabled={editor.saving}
            onChange={(e) => {
              setSemester(e.target.value);
              setSection("*");
              setSelected(null);
              setZone("");
            }}
          >
            <option value="">Select semester</option>
            {semesters.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label || "Semester " + s.number}
              </option>
            ))}
          </select>
        </label>
        <label>
          Section
          <select
            aria-label="Section"
            value={section}
            disabled={!semester || sections.isPending || editor.saving}
            onChange={(e) => {
              setSection(e.target.value);
              setSelected(null);
            }}
          >
            <option value="*">All sections</option>
            {sections.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Calendar timezone
          <select
            aria-label="Calendar timezone"
            value={timezone}
            onChange={(e) => {
              setZone(e.target.value);
              setSelected(null);
            }}
          >
            {zones.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </label>
        <Link className="cal-manage" to="/timetable">
          Manage timetable & sources ↗
        </Link>
      </section>
      {semesters.isPending && <p role="status">Loading semesters…</p>}
      {[semesters.error, sections.error].filter(Boolean).map((e, i) => (
        <p key={i} role="alert" className="tt-notice">
          {readableError(e)}
        </p>
      ))}
      {!semester ? (
        <section className="tt-panel tt-empty">
          <h2>Your semester, in one place.</h2>
          <p>
            Select a semester to view its timetable and reviewed academic dates.
          </p>
          {!semesters.isPending && !semesters.data?.length && (
            <Link to="/timetable">
              Create a semester in the timetable manager
            </Link>
          )}
        </section>
      ) : (
        <>
          <div className="cal-toolbar">
            <div role="group" aria-label="Calendar view" className="cal-tabs">
              {(["today", "week", "month"] as const).map((v) => (
                <button
                  key={v}
                  aria-pressed={view === v}
                  onClick={() => {
                    setView(v);
                    setSelected(null);
                    if (v === "today") setAnchor(null);
                  }}
                >
                  {v[0].toUpperCase() + v.slice(1)}
                </button>
              ))}
            </div>
            <div className="tt-actions">
              <button aria-label="Previous period" onClick={() => navigate(-1)}>
                ←
              </button>
              <button
                aria-label="Go to today"
                onClick={() => {
                  setAnchor(null);
                  setSelected(null);
                  setNavigationError("");
                }}
              >
                Today
              </button>
              <button aria-label="Next period" onClick={() => navigate(1)}>
                →
              </button>
              <label className="cal-date-label">
                Go to date
                <input
                  type="date"
                  aria-label="Go to date"
                  value={date}
                  onChange={(e) => {
                    if (e.target.value) {
                      try {
                        calendarWindow(view, e.target.value);
                        setAnchor(e.target.value);
                        setNavigationError("");
                      } catch {
                        setNavigationError("Enter a valid calendar date.");
                      }
                    }
                  }}
                />
              </label>
            </div>
          </div>
          <div className="cal-range">
            <h2 aria-live="polite">{label}</h2>
            <button
              disabled={busy || editor.saving}
              onClick={() => void editor.refresh()}
            >
              Refresh calendar
            </button>
          </div>
          <fieldset className="cal-filters">
            <legend>Show events</legend>
            {types.map((t) => (
              <label key={t.kind}>
                <input
                  type="checkbox"
                  checked={kinds.includes(t.kind)}
                  onChange={(e) =>
                    setKinds((old) =>
                      e.target.checked
                        ? [...old, t.kind]
                        : old.filter((k) => k !== t.kind),
                    )
                  }
                />
                <span className={"cal-dot cal-" + t.kind} aria-hidden="true" />
                {t.label}
              </label>
            ))}
            <label>
              <input
                type="checkbox"
                checked={drafts}
                onChange={(e) => setDrafts(e.target.checked)}
              />
              Include draft timetable previews
            </label>
          </fieldset>
          <p className="cal-context">
            Classes use {timezone}. Academic dates remain as documented; event
            times have no recorded source timezone. Semester-wide events appear
            for every section.
          </p>
          {navigationError && (
            <p role="alert" className="tt-notice">
              {navigationError}
            </p>
          )}
          {busy && <p role="status">Refreshing calendar…</p>}
          {[timetable.error, academic.error].filter(Boolean).map((e, i) => (
            <div key={i} role="alert" className="tt-notice">
              <strong>Calendar data incomplete.</strong> {readableError(e)} Use
              Refresh calendar to retry.
            </div>
          ))}
          {projectionError && (
            <p role="alert" className="tt-notice">
              Calendar could not be projected: {projectionError}
            </p>
          )}
          {result.warnings.map((w) => (
            <p className="tt-notice" role="status" key={w}>
              {w}
            </p>
          ))}
          {result.items.some((i) => i.conflicts.length) && (
            <p className="tt-notice" role="status">
              Potential conflicts need review. Filters may hide related events.
              No timetable data has been changed.
            </p>
          )}
          {!busy && !visible.length && (
            <p role="status" className="cal-empty">
              {!kinds.length
                ? "All event types are hidden. Enable a filter to see events."
                : "No events in this period. Active timetable date ranges and the selected section apply; drafts are hidden unless enabled."}
            </p>
          )}
          <p id="calendar-keys" className="cal-context">
            Use arrow keys between date headings, or Tab through events. Open a
            date for its full schedule.
          </p>
          {markRows.size > 0 && (
            <p className="mark-hint">
              {markHelp}{" "}
              {view !== "today" &&
                "Open a class to edit attendance or select a date for day actions."}
            </p>
          )}
          {view === "today" && markRows.size > 0 && (
            <DayActions
              key={semester + section + date + timezone}
              date={date}
              rows={[...markRows.values()]}
              editor={editor}
              disabled={busy}
            />
          )}
          {!item && <Feedback editor={editor} />}
          <div
            ref={daysRef}
            className={"cal-grid cal-view-" + view}
            role="group"
            aria-label={label}
            aria-describedby="calendar-keys"
          >
            {days.map((d) => {
              const events = visible.filter((i) => i.date === d),
                limit = view === "month" ? 3 : events.length;
              return (
                <section
                  key={d}
                  className={
                    "cal-day " +
                    (d === today ? "cal-is-today " : "") +
                    (view === "month" && d.slice(0, 7) !== date.slice(0, 7)
                      ? "cal-adjacent"
                      : "")
                  }
                  aria-label={dateLabel(d)}
                >
                  <button
                    className="cal-day-heading"
                    data-date={d}
                    aria-current={d === today ? "date" : undefined}
                    onKeyDown={(e) => dayKeys(e, d)}
                    onClick={() => {
                      setAnchor(d);
                      setView("today");
                    }}
                    aria-label={"Open " + dateLabel(d)}
                  >
                    <span>{dateLabel(d, { weekday: "short" })}</span>
                    <strong>
                      {dateLabel(d, {
                        day: "numeric",
                        month: view === "today" ? "long" : undefined,
                      })}
                    </strong>
                    {d === today && <span>Today</span>}
                  </button>
                  <div className="cal-day-events">
                    {events.slice(0, limit).map((i) => {
                      const ongoing =
                        i.origin === "timetable" &&
                        ["scheduled", "replacement"].includes(i.status) &&
                        d === today &&
                        i.start &&
                        i.end &&
                        clock(now, timezone) >= i.start.slice(0, 5) &&
                        clock(now, timezone) < i.end.slice(0, 5);
                      const row = markRows.get(i.id);
                      const card = (
                        <button
                          key={i.id}
                          className={
                            "cal-event cal-" +
                            i.kind +
                            " cal-verification-" +
                            i.verification +
                            (i.status === "cancelled" || i.status === "moved"
                              ? " cal-inactive"
                              : "")
                          }
                          onClick={(e) => {
                            trigger.current = e.currentTarget;
                            setSelected(i.id);
                          }}
                        >
                          <span className="cal-event-time">
                            {i.start
                              ? i.start.slice(0, 5) +
                                (i.end ? "–" + i.end.slice(0, 5) : "")
                              : "All day"}
                            {ongoing ? " · Now" : ""}
                          </span>
                          <strong>{i.title}</strong>
                          {view !== "today" && row && (
                            <span className="cal-label">{labelFor(row)}</span>
                          )}
                          <span className="cal-label">
                            {i.origin === "timetable"
                              ? (i.status !== "scheduled"
                                  ? i.status + " · "
                                  : "") +
                                i.units +
                                (i.units === 1 ? " unit" : " units")
                              : verification[i.verification]}
                          </span>
                          {i.origin === "academic" &&
                            i.rangeEnd !== addCalendarDays(i.rangeStart, 1) && (
                              <span className="cal-label">
                                {i.kind === "exam" ? "Exam window · " : ""}
                                {dateLabel(i.rangeStart)} –{" "}
                                {dateLabel(addCalendarDays(i.rangeEnd, -1))}
                              </span>
                            )}
                          {section === "*" && i.sectionId && (
                            <span className="cal-label">
                              {sectionLabel(i.sectionId)}
                            </span>
                          )}
                          {i.verification === "draft" && (
                            <span className="cal-label">
                              Draft · unconfirmed
                            </span>
                          )}
                          {i.conflicts.length > 0 && (
                            <span className="cal-warning">
                              ⚠ Review conflict
                            </span>
                          )}
                        </button>
                      );
                      return view === "today" && row ? (
                        <div key={i.id} className="mark-class">
                          {card}
                          {controls(i)}
                        </div>
                      ) : (
                        card
                      );
                    })}
                    {events.length > limit && (
                      <button
                        className="cal-more"
                        onClick={() => {
                          setAnchor(d);
                          setView("today");
                        }}
                      >
                        View {events.length - limit} more on {dateLabel(d)}
                      </button>
                    )}
                    {!events.length && (
                      <span className="cal-no-events">No events</span>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
          <p className="tt-footnote">
            Cancelled and moved originals remain visible as history, with
            replacement classes shown on their new dates. Timetable cards show
            planned units. Saved attendance retains its original subject and
            units. Only reviewed, active academic events are displayed.
            University authenticity remains unverified.
          </p>
        </>
      )}
      {item && (
        <Details
          key={item.id}
          attendance={
            item.origin === "timetable" ? (
              <>
                {controls(item)}
                <Feedback editor={editor} />
                {markRows.has(item.id) && (
                  <p className="mark-hint">{markHelp}</p>
                )}
              </>
            ) : null
          }
          returnFocus={trigger.current}
          item={item}
          event={academic.data?.events.find((e) => e.id === item.recordId)}
          evidence={
            academic.data?.evidence.filter(
              (e) => e.event_id === item.recordId,
            ) ?? []
          }
          semester={semester}
          owner={owner}
          section={sectionLabel(item.sectionId)}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}
export default function Calendar() {
  const { user, loading } = useAccount();
  return (
    <WorkspaceShell page="calendar">
      {loading ? (
        <p role="status">Loading your account…</p>
      ) : user ? (
        <Workspace key={user.id} owner={user.id} />
      ) : (
        <AccountGate destination="/calendar" />
      )}
    </WorkspaceShell>
  );
}
