import {
  useState,
  useEffect,
  useRef,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  addCalendarDays,
  localCalendarDate,
  projectTimetableWeek,
  weekStart,
} from "@bunkbuddy/core";
import type {
  TimetableEntryRow,
  TimetableExceptionRow,
} from "@bunkbuddy/shared";
import { AccountGate, AccountProvider, useAccount } from "./Account";
import { Editor, type EditorSpec } from "./Editor";
import {
  entryFields,
  exceptionFields,
  versionFields,
  weekdays,
} from "./fields";
import { timetableRepository as repository, readableError } from "./repository";
import { supabase } from "../lib/supabase";
import "@fontsource/figtree/400.css";
import "@fontsource/figtree/500.css";
import "@fontsource/figtree/600.css";
import "./timetable.css";
import { Sources } from "./Sources";
import { CsvImport } from "./CsvImport";
import { academicApi, downloadBlob } from "./academic-api";

function initialTheme() {
  try {
    return JSON.parse(localStorage.getItem("bunkbuddy.appearance") ?? "{}")
      .theme === "dark"
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}
function Shell({ children }: { children: ReactNode }) {
  const { user } = useAccount();
  const [theme, setTheme] = useState(initialTheme),
    [collapsed, setCollapsed] = useState(false),
    [issue, setIssue] = useState("");
  function toggleTheme() {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    try {
      const old = JSON.parse(
        localStorage.getItem("bunkbuddy.appearance") ?? "{}",
      );
      localStorage.setItem(
        "bunkbuddy.appearance",
        JSON.stringify({ ...old, theme: next }),
      );
    } catch {
      /* Appearance is optional. */
    }
  }
  return (
    <div
      className={"tt-app " + (collapsed ? "tt-collapsed" : "")}
      data-theme={theme}
    >
      <a className="tt-skip" href="#timetable-main">
        Skip to timetable
      </a>
      <aside className="tt-sidebar" aria-label="Main navigation">
        <Link className="tt-brand" to="/" aria-label="BunkBuddy home">
          <span className="tt-brand-mark">B</span>
          <span className="tt-nav-label">BunkBuddy</span>
        </Link>
        <button
          className="tt-collapse"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? "→" : "←"}
          <span className="tt-nav-label">Collapse</span>
        </button>
        <p className="tt-nav-label tt-kicker">WORKSPACE</p>
        <nav>
          <Link to="/" aria-label="Overview">
            <span aria-hidden="true">▦</span>
            <span className="tt-nav-label">Overview</span>
          </Link>
          <Link to="/timetable" aria-current="page" aria-label="Timetable">
            <span aria-hidden="true">▤</span>
            <span className="tt-nav-label">Timetable</span>
          </Link>
          <Link to="/settings" aria-label="Academic rules">
            <span aria-hidden="true">⚙</span>
            <span className="tt-nav-label">Academic rules</span>
          </Link>
        </nav>
        <div className="tt-sidebar-foot">
          <span className="tt-nav-label">
            Your academic workspace.
            <br />
            Planned with intention.
          </span>
        </div>
      </aside>
      <div className="tt-main">
        <header className="tt-topbar">
          <span>
            Workspace <span className="tt-muted">/ Timetable</span>
          </span>
          <div className="tt-actions">
            <button
              onClick={toggleTheme}
              aria-label={
                theme === "light" ? "Use dark theme" : "Use light theme"
              }
            >
              {theme === "light" ? "◐" : "◑"}
              <span className="tt-hide-mobile"> Appearance</span>
            </button>
            {user && (
              <>
                <span className="tt-account">{user.email}</span>
                <button
                  onClick={async () => {
                    try {
                      const result = await supabase?.auth.signOut();
                      if (result?.error) setIssue(result.error.message);
                    } catch {
                      setIssue("Unable to sign out. Please try again.");
                    }
                  }}
                >
                  Sign out
                </button>
              </>
            )}
          </div>
        </header>
        <main id="timetable-main" className="tt-content" tabIndex={-1}>
          <div className="tt-heading">
            <div>
              <span className="tt-kicker">ACADEMIC PLANNING</span>
              <h1>Your week, considered.</h1>
              <p>A clear view of classes, changes and the time between.</p>
            </div>
            <span className="tt-badge">Manual timetable</span>
          </div>
          {issue && (
            <p role="alert" className="tt-notice">
              {issue}
            </p>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
function SemesterDialog({
  userId,
  onClose,
  onSaved,
}: {
  userId: string;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const [number, setNumber] = useState(""),
    [label, setLabel] = useState(""),
    [id] = useState(() => crypto.randomUUID()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const row = await repository.createSemester(
        userId,
        id,
        Number(number),
        label,
      );
      onSaved(row.id);
    } catch (error) {
      setError(readableError(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="tt-dialog"
      aria-labelledby="semester-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <header>
          <h2 id="semester-title">New semester</h2>
        </header>
        <div className="tt-form-grid">
          <label>
            Semester number
            <input
              type="number"
              min="1"

              step="1"
              required
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
          </label>
          <label>
            Semester label
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Optional"
            />
          </label>
        </div>
        {error && (
          <p role="alert" className="tt-notice">
            {error}
          </p>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="tt-primary" disabled={busy}>
            {busy ? "Saving…" : "Create semester"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
function Workspace({ userId }: { userId: string }) {
  const cache = useQueryClient();
  const [importing, setImporting] = useState(false),
    [exportError, setExportError] = useState("");
  const [semester, setSemester] = useState(""),
    [section, setSection] = useState(""),
    [versionId, setVersion] = useState("");
  const [editor, setEditor] = useState<EditorSpec | null>(null),
    [newSemester, setNewSemester] = useState(false);
  const [chosenDate, setChosenDate] = useState(""),
    [tab, setTab] = useState<"week" | "entries" | "exceptions">("week");
  const semesters = useQuery({
    queryKey: ["timetable", userId, "semesters"],
    queryFn: ({ signal }) => repository.semesters(userId, signal),
  });
  const sections = useQuery({
    queryKey: ["timetable", userId, semester, "sections"],
    queryFn: ({ signal }) => repository.sections(userId, semester, signal),
    enabled: !!semester,
  });
  const versions = useQuery({
    queryKey: ["timetable", userId, semester, section, "versions"],
    queryFn: ({ signal }) =>
      repository.versions(userId, semester, section, signal),
    enabled: !!semester && !!section,
  });
  const schedule = useQuery({
    queryKey: ["timetable", userId, semester, section, versionId, "schedule"],
    queryFn: ({ signal }) =>
      repository.schedule(userId, semester, section, versionId, signal),
    enabled: !!semester && !!section && !!versionId,
  });
  const version = versions.data?.find((v) => v.id === versionId);
  const entries = schedule.data?.entries ?? [],
    exceptions = schedule.data?.exceptions ?? [];
  const scope = {
    semester_id: semester,
    section_id: section,
    version_id: versionId,
  };
  const date =
    chosenDate ||
    localCalendarDate(new Date(), version?.timezone ?? "Asia/Kolkata");
  const first = weekStart(date);
  const occurrences = version
    ? projectTimetableWeek(entries, exceptions, date, version)
    : [];
  const failure = [semesters, sections, versions, schedule].find(
    (q) => q.isError,
  );
  const loading =
    semesters.isFetching ||
    sections.isFetching ||
    versions.isFetching ||
    schedule.isFetching;
  const ready = !!version && schedule.isSuccess && !schedule.isFetching;
  function openEntry(entry?: TimetableEntryRow, remove = false) {
    setEditor({
      title: remove ? "Delete class" : entry ? "Edit class" : "New class",
      entity: "timetable_entries",
      id: entry?.id ?? crypto.randomUUID(),
      revision: entry?.revision ?? 0,
      data: entry ?? { weekday: 1 },
      scope,
      fields: entryFields,
      remove,
    });
  }
  function openException(exception?: TimetableExceptionRow, remove = false) {
    setEditor({
      title: remove
        ? "Delete exception"
        : exception
          ? "Edit exception"
          : "New exception",
      entity: "timetable_exceptions",
      id: exception?.id ?? crypto.randomUUID(),
      revision: exception?.revision ?? 0,
      data: exception ?? {
        kind: "cancellation",
        entry_id: entries[0]?.id ?? "",
        recurrence_mode: "once",
        teaching_effect: "cancel",
      },
      scope,
      fields: exceptionFields(entries),
      remove,
    });
  }
  function openVersion(edit = false) {
    setEditor({
      title: edit ? "Timetable settings" : "New timetable",
      entity: "timetable_versions",
      id: edit && version ? version.id : crypto.randomUUID(),
      revision: edit && version ? version.revision : 0,
      data:
        edit && version
          ? version
          : { timezone: "Asia/Kolkata", status: "draft" },
      scope: { semester_id: semester, section_id: section },
      fields: versionFields,
    });
  }
  function saved(id: string) {
    if (editor?.entity === "academic_sections") {
      setSection(id);
      setVersion("");
    }
    if (editor?.entity === "timetable_versions") setVersion(id);
    setEditor(null);
    void cache.invalidateQueries({ queryKey: ["timetable", userId] });
  }
  function describeRecord(id: string) {
    const entry = entries.find((e) => e.id === id);
    return entry
      ? entry.subject_label +
          " · " +
          weekdays[entry.weekday - 1] +
          " " +
          entry.starts_at.slice(0, 5)
      : (exceptions.find((e) => e.id === id)?.reason ??
          versions.data?.find((v) => v.id === id)?.label ??
          id);
  }
  return (
    <>
      <section className="tt-panel tt-selectors" aria-label="Timetable scope">
        <label>
          Semester
          <select
            aria-label="Semester"
            value={semester}
            onChange={(e) => {
              setSemester(e.target.value);
              setSection("");
              setVersion("");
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
            disabled={!semester || !sections.isSuccess}
            onChange={(e) => {
              setSection(e.target.value);
              setVersion("");
            }}
          >
            <option value="">Select section</option>
            {sections.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Timetable
          <select
            aria-label="Timetable"
            value={versionId}
            disabled={!section || !versions.isSuccess}
            onChange={(e) => setVersion(e.target.value)}
          >
            <option value="">Select timetable</option>
            {versions.data?.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label + " · " + v.status}
              </option>
            ))}
          </select>
        </label>
        <div className="tt-actions tt-scope-actions">
          <button
            onClick={() => setNewSemester(true)}
            disabled={!semesters.isSuccess}
          >
            New semester
          </button>
          <button
            disabled={!semester || !sections.isSuccess}
            onClick={() =>
              setEditor({
                title: "New section",
                entity: "academic_sections",
                id: crypto.randomUUID(),
                revision: 0,
                data: {},
                scope: { semester_id: semester },
                fields: [
                  { key: "label", label: "Section name", required: true },
                ],
              })
            }
          >
            New section
          </button>
          <button
            disabled={!section || !versions.isSuccess}
            onClick={() => openVersion()}
          >
            New timetable
          </button>
        </div>
      </section>
      {semester && (
        <Sources key={semester} userId={userId} semester={semester} />
      )}
      {failure && (
        <div role="alert" className="tt-notice tt-error">
          <strong>Unable to load this workspace</strong>
          <p>{readableError(failure.error)}</p>
          <button
            onClick={() =>
              void cache.invalidateQueries({ queryKey: ["timetable", userId] })
            }
          >
            Retry loading
          </button>
        </div>
      )}
      {loading && (
        <p role="status" className="tt-muted">
          Refreshing saved timetable…
        </p>
      )}
      {!version && !failure && (
        <section className="tt-panel tt-empty">
          <span className="tt-kicker">A PLACE FOR EVERY CLASS</span>
          <h2>Start with a semester and section.</h2>
          <p>
            Select an existing timetable or create one. Faculty and room can
            stay unknown; dates stay yours to confirm.
          </p>
        </section>
      )}
      {version && (
        <>
          <div className="tt-section-heading">
            <div>
              <h2>{version.label}</h2>
              <p className="tt-muted">
                {version.timezone} · {version.starts_on ?? "Start unknown"} →{" "}
                {version.ends_on_exclusive
                  ? version.ends_on_exclusive + " (exclusive)"
                  : "End unknown"}{" "}
                · revision {version.revision}
              </p>
            </div>
            <div className="tt-actions">
              <button onClick={() => openVersion(true)}>
                Timetable settings
              </button>
              <button
                className="tt-primary"
                disabled={!ready}
                onClick={() => openEntry()}
              >
                + Add class
              </button>
            </div>
          </div>
          {(version.status !== "active" ||
            !version.starts_on ||
            !version.ends_on_exclusive) && (
            <p className="tt-notice">
              This is a {version.status} timetable. The weekly view is a
              planning preview; no official term dates or attendance totals are
              inferred.
            </p>
          )}
          <div className="tt-actions tt-csv-actions">
            <button disabled={!ready} onClick={() => setImporting(true)}>
              Import CSV
            </button>
            <button
              disabled={!ready}
              onClick={async () => {
                try {
                  setExportError("");
                  downloadBlob(
                    await academicApi.export(versionId),
                    "bunkbuddy-timetable-v1.csv",
                  );
                } catch (error) {
                  setExportError(
                    error instanceof Error ? error.message : "Export failed.",
                  );
                }
              }}
            >
              Export CSV
            </button>
          </div>
          {exportError && (
            <p role="alert" className="tt-notice">
              {exportError}
            </p>
          )}
          {importing && (
            <CsvImport
              key={versionId}
              version={versionId}
              existingEntries={entries}
              targetLabel={
                (semesters.data?.find((s) => s.id === semester)?.label ??
                  "Selected semester") +
                " / Section " +
                (sections.data?.find((s) => s.id === section)?.label ?? "") +
                " / " +
                version.label
              }
              section={
                sections.data?.find((s) => s.id === section)?.label ?? ""
              }
              onClose={() => setImporting(false)}
              onCommitted={() => {
                void cache.invalidateQueries({
                  queryKey: ["timetable", userId],
                });
                void cache.invalidateQueries({
                  queryKey: ["academic", userId],
                });
              }}
            />
          )}
          <div className="tt-viewbar">
            <div className="tt-tabs" aria-label="Timetable views">
              {(["week", "entries", "exceptions"] as const).map((value) => (
                <button
                  key={value}
                  aria-pressed={tab === value}
                  onClick={() => setTab(value)}
                >
                  {value === "week"
                    ? "Weekly view"
                    : value === "entries"
                      ? "Classes"
                      : "Exceptions"}
                </button>
              ))}
            </div>
            {tab === "week" && (
              <div className="tt-actions">
                <button
                  aria-label="Previous week"
                  onClick={() => setChosenDate(addCalendarDays(first, -7))}
                >
                  ←
                </button>
                <label className="tt-date">
                  Week containing
                  <input
                    aria-label="Week containing"
                    type="date"
                    value={date}
                    required
                    onChange={(e) => {
                      if (e.target.value) setChosenDate(e.target.value);
                    }}
                  />
                </label>
                <button
                  aria-label="Next week"
                  onClick={() => setChosenDate(addCalendarDays(first, 7))}
                >
                  →
                </button>
                <button onClick={() => setChosenDate("")}>Today</button>
              </div>
            )}
          </div>
          {schedule.isSuccess && tab === "week" && (
            <section className="tt-week" aria-label="Weekly timetable">
              {weekdays.map((day, index) => {
                const dayDate = addCalendarDays(first, index),
                  rows = occurrences.filter((o) => o.date === dayDate);
                const notes = exceptions.filter(
                  (x) =>
                    !x.entry_id &&
                    dayDate >= x.starts_on &&
                    dayDate < x.ends_on_exclusive,
                );
                return (
                  <div className="tt-day" key={day}>
                    <header>
                      <span>{day.slice(0, 3)}</span>
                      <strong>
                        {dayDate.slice(8)}
                        <small> / {dayDate.slice(5, 7)}</small>
                      </strong>
                    </header>
                    {notes.map((x) => (
                      <div className="tt-day-note" key={x.id}>
                        {x.kind.replace("_", " ")} · {x.reason}
                      </div>
                    ))}
                    {rows.length ? (
                      rows.map((row) => (
                        <article
                          className={"tt-class tt-" + row.status}
                          key={row.key}
                        >
                          <div className="tt-class-time">
                            {row.start} — {row.end}
                          </div>
                          <h3>{row.subject}</h3>
                          <p>{row.faculty ?? "Faculty unknown"}</p>
                          <p>{row.room ?? "Room unknown"}</p>
                          <span className="tt-units">
                            {row.units} attendance{" "}
                            {row.units === 1 ? "unit" : "units"}
                          </span>
                          {row.status !== "scheduled" && (
                            <strong className="tt-state">
                              {row.status === "unresolved"
                                ? "Conflicting exceptions — review"
                                : row.status === "replacement"
                                  ? "Rescheduled class"
                                  : row.status}
                            </strong>
                          )}
                          {row.notes.map((note, i) => (
                            <small key={i}>{note}</small>
                          ))}
                        </article>
                      ))
                    ) : (
                      <p className="tt-no-class">No classes</p>
                    )}
                  </div>
                );
              })}
            </section>
          )}
          {schedule.isSuccess && tab === "entries" && (
            <section className="tt-panel tt-list" aria-label="Saved classes">
              {entries.length ? (
                entries.map((e) => (
                  <article className="tt-list-row" key={e.id}>
                    <div>
                      <span className="tt-kicker">
                        {weekdays[e.weekday - 1]} · {e.starts_at.slice(0, 5)}–
                        {e.ends_at.slice(0, 5)}
                      </span>
                      <h3>{e.subject_label}</h3>
                      <p>
                        {e.faculty ?? "Faculty unknown"} ·{" "}
                        {e.room ?? "Room unknown"} · {e.attendance_units} units
                        · revision {e.revision}
                      </p>
                    </div>
                    <div className="tt-actions">
                      <button
                        aria-label={"Edit " + e.subject_label}
                        onClick={() => openEntry(e)}
                      >
                        Edit
                      </button>
                      <button
                        aria-label={"Delete " + e.subject_label}
                        onClick={() => openEntry(e, true)}
                      >
                        Delete
                      </button>
                    </div>
                  </article>
                ))
              ) : (
                <div className="tt-empty">
                  <h3>No classes yet.</h3>
                  <p>Add the first class to this version.</p>
                </div>
              )}
            </section>
          )}
          {schedule.isSuccess && tab === "exceptions" && (
            <section className="tt-panel tt-list" aria-label="Saved exceptions">
              <div className="tt-list-row">
                <div>
                  <h3>Changes to the usual week</h3>
                  <p>
                    Manual records. Dates and teaching effects must be confirmed
                    by you.
                  </p>
                </div>
                <button className="tt-primary" onClick={() => openException()}>
                  + Add exception
                </button>
              </div>
              {exceptions.length ? (
                exceptions.map((x) => (
                  <article className="tt-list-row" key={x.id}>
                    <div>
                      <span className="tt-kicker">
                        {x.kind.replace("_", " ")} ·{" "}
                        {x.recurrence_mode === "weekly"
                          ? "Every " + x.interval_weeks + " weeks"
                          : x.recurrence_mode}
                      </span>
                      <h3>{x.reason}</h3>
                      <p>
                        {x.starts_on} → {x.ends_on_exclusive} (exclusive) ·{" "}
                        {x.entry_id
                          ? describeRecord(x.entry_id)
                          : "All entries"}{" "}
                        ·{" "}
                        {x.teaching_effect === "none"
                          ? "Information only"
                          : x.teaching_effect}
                      </p>
                      {x.replacement_on && (
                        <p>
                          Replacement: {x.replacement_on} ·{" "}
                          {x.replacement_starts_at?.slice(0, 5)}–
                          {x.replacement_ends_at?.slice(0, 5)}
                        </p>
                      )}
                    </div>
                    <div className="tt-actions">
                      <button
                        aria-label={"Edit " + x.reason}
                        onClick={() => openException(x)}
                      >
                        Edit
                      </button>
                      <button
                        aria-label={"Delete " + x.reason}
                        onClick={() => openException(x, true)}
                      >
                        Delete
                      </button>
                    </div>
                  </article>
                ))
              ) : (
                <div className="tt-empty">
                  <p>No exceptions recorded.</p>
                </div>
              )}
            </section>
          )}
          <p className="tt-footnote">
            Timetable changes do not change recorded attendance. Every subject
            can be scheduled; theory and lab entries stay separate.
          </p>
        </>
      )}
      {editor && (
        <Editor
          key={editor.id}
          spec={editor}
          userId={userId}
          onClose={() => setEditor(null)}
          onSaved={saved}
          describeRecord={describeRecord}
        />
      )}
      {newSemester && (
        <SemesterDialog
          userId={userId}
          onClose={() => setNewSemester(false)}
          onSaved={(id) => {
            setNewSemester(false);
            setSemester(id);
            setSection("");
            setVersion("");
            void cache.invalidateQueries({ queryKey: ["timetable", userId] });
          }}
        />
      )}
    </>
  );
}
function Page() {
  const { user, loading } = useAccount();
  return (
    <Shell>
      {loading ? (
        <p role="status">Loading your account…</p>
      ) : user ? (
        <Workspace key={user.id} userId={user.id} />
      ) : (
        <AccountGate />
      )}
    </Shell>
  );
}
export default function Timetable() {
  const [cache] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            staleTime: 10_000,
            refetchOnWindowFocus: true,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={cache}>
      <AccountProvider>
        <Page />
      </AccountProvider>
    </QueryClientProvider>
  );
}
