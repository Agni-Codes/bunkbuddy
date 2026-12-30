import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { timetableRepository } from "./repository";
import { attendanceRepo } from "./attendance";
import { useMarking } from "./MarkControls";
import AttendanceHistory from "./AttendanceHistory";
import { attendanceTarget, attendanceTotals } from "./attendance-totals";
import { Icon } from "../ui/Icon";
import "./attendance-totals.css";

type Props = {
  owner: string;
  history: boolean;
  selected: string;
  onSelect: (id: string) => void;
  children: ReactNode;
};

function Failure({ retry }: { retry: () => void }) {
  return (
    <div className="panel totals-message" role="alert">
      Attendance could not be loaded. Check your connection and try again.{" "}
      <button className="button secondary" onClick={retry}>
        Retry
      </button>
    </div>
  );
}

export default function AttendanceWorkspace({
  owner,
  history,
  selected,
  onSelect,
  children,
}: Props) {
  const records = useQuery({
    queryKey: ["timetable", owner, "has-attendance-or-timetable"],
    queryFn: ({ signal }) => attendanceRepo.hasRecords(owner, signal),
    staleTime: 0,
  });
  const semesters = useQuery({
    queryKey: ["timetable", owner, "semesters"],
    queryFn: ({ signal }) => timetableRepository.semesters(owner, signal),
    staleTime: 0,
    enabled: records.data === true,
  });
  if (records.error) return <Failure retry={() => void records.refetch()} />;
  if (records.isPending || (!records.data && records.isFetching))
    return <p role="status">Checking attendance…</p>;
  if (!records.data)
    return (
      <>
        <div className="demo-notice">
          <Icon name="book" />
          <p>
            <strong>Sample data</strong> · No timetable or attendance marks yet.{" "}
            <Link to="/timetable">
              Create a semester in Timetable to start marking.
            </Link>
          </p>
        </div>
        {children}
      </>
    );
  if (semesters.error)
    return <Failure retry={() => void semesters.refetch()} />;
  if (!semesters.data) return <p role="status">Loading semesters…</p>;
  const choices = [...semesters.data].sort((a, b) => b.number - a.number);
  const semester = choices.find((s) => s.id === selected) ?? choices[0];
  if (!semester)
    return (
      <p role="status">
        No accessible semester.{" "}
        <Link to="/timetable">Check your timetable</Link>
      </p>
    );
  return (
    <SemesterAttendance owner={owner} history={history} semester={semester.id}>
      <label className="totals-picker">
        Semester
        <select
          aria-label="Semester"
          value={semester.id}
          onChange={(e) => onSelect(e.target.value)}
        >
          {choices.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label || "Semester " + s.number}
            </option>
          ))}
        </select>
      </label>
    </SemesterAttendance>
  );
}

function SemesterAttendance({
  owner,
  history,
  semester,
  children,
}: Pick<Props, "owner" | "history" | "children"> & { semester: string }) {
  const editor = useMarking(owner, semester);
  const roster = useQuery({
    queryKey: ["timetable", owner, semester, "roster"],
    staleTime: 0,
    queryFn: ({ signal }) => attendanceRepo.roster(owner, semester, signal),
  });
  const countable = useQuery({
    queryKey: ["marks", owner, semester, "countable"],
    staleTime: 0,
    queryFn: ({ signal }) => attendanceRepo.countable(owner, semester, signal),
  });
  const totals =
    roster.data &&
    editor.subjects &&
    editor.marks &&
    countable.data &&
    !roster.error &&
    !editor.error &&
    !countable.error
      ? attendanceTotals(
          editor.subjects,
          roster.data.entries.filter((e) =>
            roster.data.versions.some(
              (v) => v.id === e.version_id && !v.deleted_at,
            ),
          ),
          editor.marks,
          countable.data,
        )
      : null;
  return (
    <div className="totals-stack">
      <div className="totals-toolbar">
        <fieldset disabled={editor.saving}>{children}</fieldset>
        <Link className="text-link" to={history ? "/" : "/attendance"}>
          {history ? "Back to overview" : "View attendance history"}{" "}
          <Icon name="chevron" />
        </Link>
      </div>
      {roster.error || editor.error || countable.error ? (
        <Failure retry={() => void editor.refresh()} />
      ) : totals ? (
        <Totals key={semester} data={totals} />
      ) : (
        <p role="status">Loading attendance…</p>
      )}
      {history && roster.data && !roster.error && !editor.error && (
        <AttendanceHistory
          owner={owner}
          semester={semester}
          editor={editor}
          roster={roster.data}
          refreshing={roster.isFetching}
        />
      )}
    </div>
  );
}

const formatter = new Intl.NumberFormat("en-IN", {
  style: "percent",
  maximumFractionDigits: 2,
});
const target = formatter.format(attendanceTarget);
const units = (value: number) => value + (value === 1 ? " unit" : " units");
type Summary = ReturnType<typeof attendanceTotals>;
function Totals({ data }: { data: Summary }) {
  const [lowFirst, setLowFirst] = useState(false);
  const [atRisk, setAtRisk] = useState(false);
  const { overall, subjects } = data;
  const measured = overall.percentage !== null;
  const onlyExcluded = !measured && subjects.some((s) => s.hasMark);
  const below =
    overall.percentage !== null && overall.percentage < attendanceTarget;
  const rows = subjects.filter(
    (s) => !atRisk || (s.totals?.percentage ?? 1) < attendanceTarget,
  );
  if (lowFirst)
    rows.sort(
      (a, b) => (a.totals?.percentage ?? 2) - (b.totals?.percentage ?? 2),
    );
  return (
    <>
      <section
        aria-label="Attendance totals"
        aria-live="polite"
        className="panel totals-summary"
      >
        <div className="totals-primary">
          <h2>Overall attendance</h2>
          {overall.percentage === null ? (
            <strong className="totals-none">
              {onlyExcluded
                ? "No counted classes yet"
                : "No classes marked yet"}
            </strong>
          ) : (
            <strong className="totals-rate">
              {formatter.format(overall.percentage)}
            </strong>
          )}
          <p>
            {measured
              ? overall.attended + " of " + units(overall.held) + " attended"
              : onlyExcluded
                ? "Review cancelled or excluded records in Attendance."
                : "Mark a class in Calendar to begin."}
          </p>
          <div className="totals-meter" aria-hidden="true">
            <span
              className={below ? "risk-fill" : ""}
              style={{ width: formatter.format(overall.percentage ?? 0) }}
            />
            <i style={{ left: target }} />
          </div>
          <div className="totals-caption">
            <span>Target {target}</span>
            {measured && (
              <strong className={below ? "risk-text" : "positive"}>
                {below ? "Below target" : "Target met"}
              </strong>
            )}
          </div>
        </div>
        <div className="totals-guide">
          <div>
            <h3>Safe leaves</h3>
            <strong>
              {overall.safeLeaves === null ? "—" : units(overall.safeLeaves)}
            </strong>
          </div>
          <div>
            <h3>Classes to recover</h3>
            <strong>
              {!measured
                ? "—"
                : overall.classesToAttend
                  ? units(overall.classesToAttend)
                  : "None needed"}
            </strong>
          </div>
          <p>
            One hour counts as one unit. A two-hour class uses two units.
            Unmarked and cancelled classes are excluded.
          </p>
        </div>
      </section>
      <section className="panel subject-panel totals-subjects">
        <div className="panel-heading">
          <div>
            <h2>Subject attendance</h2>
            <p>Each subject is compared with your {target} target.</p>
          </div>
          <div className="table-controls">
            <button
              className="icon-button"
              type="button"
              aria-label="Sort attendance"
              title="Lowest attendance first"
              aria-pressed={lowFirst}
              onClick={() => setLowFirst(!lowFirst)}
            >
              <Icon name="filter" />
            </button>
            <label className="filter-select">
              <select
                aria-label="Filter subjects"
                value={atRisk ? "risk" : "all"}
                onChange={(e) => setAtRisk(e.target.value === "risk")}
              >
                <option value="all">All subjects</option>
                <option value="risk">Below target</option>
              </select>
            </label>
          </div>
        </div>
        {rows.length ? (
          <div
            className="table-scroll"
            role="region"
            tabIndex={0}
            aria-label="Subject attendance table"
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">Subject</th>
                  <th scope="col">Attended units</th>
                  <th scope="col">Held units</th>
                  <th scope="col" aria-sort={lowFirst ? "ascending" : "none"}>
                    Attendance
                  </th>
                  <th scope="col">Next step</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ key, name, code, totals, hasMark }) => (
                  <tr key={key}>
                    <th scope="row">
                      <span>
                        {name || code}
                        <small>{code || "Subject code pending"}</small>
                      </span>
                    </th>
                    <td data-label="Attended units">{totals?.attended ?? 0}</td>
                    <td data-label="Held units">{totals?.held ?? 0}</td>
                    {totals && totals.percentage !== null ? (
                      <>
                        <td data-label="Attendance">
                          <div className="table-percentage">
                            <strong>
                              {formatter.format(totals.percentage)}
                            </strong>
                            <div className="mini-track">
                              <span
                                className={
                                  totals.percentage < attendanceTarget
                                    ? "risk-fill"
                                    : ""
                                }
                                style={{
                                  width: formatter.format(totals.percentage),
                                }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="next-step" data-label="Next step">
                          {totals.classesToAttend ? (
                            <span className="risk-text">
                              Attend {units(totals.classesToAttend)} to recover
                            </span>
                          ) : (
                            <span className="positive">
                              Safe leaves · {units(totals.safeLeaves ?? 0)}
                            </span>
                          )}
                        </td>
                      </>
                    ) : (
                      <td colSpan={2} className="totals-unmarked">
                        {hasMark
                          ? "No counted classes yet"
                          : "No classes marked yet"}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="totals-message">
            {atRisk
              ? "No marked subjects below target."
              : "Your subjects will appear here once added to your timetable."}
          </p>
        )}
      </section>
    </>
  );
}
