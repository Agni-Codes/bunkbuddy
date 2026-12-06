import { useState, type CSSProperties, type FormEvent } from "react";
import { NavLink } from "react-router-dom";
import {
  demoCgpa,
  demoComponents,
  demoGpa,
  demoMarks,
  demoOverall,
  demoSemesters,
  demoSubjects,
  number,
  percent,
} from "../demo";
import { Icon } from "../ui/Icon";

export interface Activity {
  id: number;
  text: string;
  time: string;
}

export function Status({ status }: { status: string }) {
  const tone =
    status === "Safe" ? "safe" : status === "Borderline" ? "caution" : "risk";
  return (
    <span className={`status ${tone}`}>
      <Icon name={tone === "safe" ? "check" : "warning"} />
      {status}
    </span>
  );
}

export function MetricCards() {
  return (
    <section className="metrics" aria-label="Sample academic metrics">
      <article className="metric">
        <div className="metric-label">
          Overall attendance
          <Icon name="attendance" />
        </div>
        <strong>{percent.format(demoOverall.percentage!)}</strong>
        <div className="metric-foot">
          <span className="positive">Above requirement</span>
          <span>75% minimum</span>
        </div>
      </article>
      <article className="metric">
        <div className="metric-label">
          Current SGPA
          <Icon name="marks" />
        </div>
        <strong>
          {demoGpa?.toFixed(2)}
          <small>/ 10</small>
        </strong>
        <div className="metric-foot">
          <span>Credit-weighted</span>
          <span>Current semester</span>
        </div>
      </article>
      <article className="metric">
        <div className="metric-label">
          Cumulative GPA
          <Icon name="book" />
        </div>
        <strong>
          {demoCgpa?.toFixed(2)}
          <small>/ 10</small>
        </strong>
        <div className="metric-foot">
          <span>Across 4 semesters</span>
          <span>Sample history</span>
        </div>
      </article>
      <article className="metric">
        <div className="metric-label">
          Subjects at risk
          <Icon name="warning" />
        </div>
        <strong>
          01<small>/ 04</small>
        </strong>
        <div className="metric-foot">
          <span className="risk-text">Requires attention</span>
          <NavLink to="/attendance">View subject</NavLink>
        </div>
      </article>
    </section>
  );
}

export function PerformanceChart({ target }: { target: number }) {
  const [view, setView] = useState("sgpa");
  const chartValues = demoSemesters.map((semester) => semester.value);
  const minimum = target < 6 ? 0 : 6;
  const ticks = minimum === 0 ? [0, 2, 4, 6, 8, 10] : [6, 7, 8, 9, 10];
  const chartY = (value: number) =>
    172 - ((value - minimum) / (10 - minimum)) * 152;
  return (
    <article className="panel performance-panel">
      <div className="panel-heading">
        <div>
          <h2>Academic performance</h2>
          <p>Semester results and cumulative progress</p>
        </div>
        <div className="segmented" aria-label="Chart metric">
          <button
            aria-pressed={view === "sgpa"}
            onClick={() => setView("sgpa")}
          >
            SGPA
          </button>
          <button
            aria-pressed={view === "cgpa"}
            onClick={() => setView("cgpa")}
          >
            CGPA
          </button>
        </div>
      </div>
      {view === "sgpa" ? (
        <>
          <div className="chart-summary">
            <strong>{demoGpa?.toFixed(2)}</strong>
            <span>Current semester</span>
            <span className="chart-key">
              <i />
              Semester GPA <i className="target-key" />
              Target {target.toFixed(2)}
            </span>
          </div>
          <div className="line-chart">
            <svg
              viewBox="0 0 640 210"
              role="img"
              aria-label={`Sample semester GPA: ${chartValues.join(", ")}. Session target ${target.toFixed(2)}.`}
            >
              {ticks.map((value) => (
                <g key={value}>
                  <text x="0" y={chartY(value) + 5}>
                    {value.toFixed(1)}
                  </text>
                  <line
                    x1="38"
                    x2="628"
                    y1={chartY(value)}
                    y2={chartY(value)}
                    className="chart-grid"
                  />
                </g>
              ))}
              <line
                x1="38"
                x2="628"
                y1={chartY(target)}
                y2={chartY(target)}
                className="chart-target"
              />
              <polyline
                className="chart-line"
                points={chartValues
                  .map((value, i) => `${56 + i * 181},${chartY(value)}`)
                  .join(" ")}
              />
              {demoSemesters.map((semester, i) => (
                <g key={semester.label}>
                  <circle
                    className="chart-point"
                    cx={56 + i * 181}
                    cy={chartY(semester.value)}
                    r="4"
                  />
                  <text x={56 + i * 181} y="204" textAnchor="middle">
                    {semester.label}
                  </text>
                </g>
              ))}
            </svg>
          </div>
        </>
      ) : (
        <div className="cumulative-view">
          <strong>
            {demoCgpa?.toFixed(2)}
            <small>/ 10</small>
          </strong>
          <p>
            Cumulative credit-weighted GPA across the four sample semesters.
          </p>
          <div className="history-list">
            {demoSemesters.map((semester) => (
              <div key={semester.label}>
                <span>{semester.label}</span>
                <strong>{semester.value.toFixed(2)}</strong>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="panel-footer">
        <span>Illustrative results · provisional grading configuration</span>
        <NavLink to="/marks">View performance</NavLink>
      </div>
    </article>
  );
}

export function TargetCard({
  target,
  onEdit,
}: {
  target: number;
  onEdit: () => void;
}) {
  return (
    <article className="panel target-card">
      <div className="panel-heading">
        <h2>Semester target</h2>
        <Icon name="planner" />
      </div>
      <div className="target-number">
        {target.toFixed(2)}
        <small>/ 10 SGPA</small>
      </div>
      <div className="target-comparison">
        <span>
          Current <b>{demoGpa?.toFixed(2)}</b>
        </span>
        <span>
          Target <b>{target.toFixed(2)}</b>
        </span>
      </div>
      <div
        className="progress-track"
        role="img"
        aria-label={`Sample SGPA ${demoGpa?.toFixed(2)} out of 10`}
      >
        <span style={{ width: `${demoGpa! * 10}%` }} />
      </div>
      <p>
        A session target for this preview. Forecasts and account saving are not
        connected yet.
      </p>
      <button className="button secondary" onClick={onEdit}>
        Edit target
      </button>
    </article>
  );
}

export function SubjectTable({ compact = false }: { compact?: boolean }) {
  const [filter, setFilter] = useState("all");
  const [ascending, setAscending] = useState(false);
  const subjects = [...demoSubjects].filter(
    (subject) => filter === "all" || subject.status !== "Safe",
  );
  if (ascending) subjects.sort((a, b) => a.percentage! - b.percentage!);
  return (
    <section className="panel subject-panel">
      <div className="panel-heading">
        <div>
          <h2>{compact ? "Subject overview" : "Subject attendance"}</h2>
          <p>Attendance requirement: 75% · sample configuration</p>
        </div>
        <div className="table-controls">
          <button
            className="icon-button"
            aria-label="Sort attendance"
            title="Lowest attendance first"
            aria-pressed={ascending}
            onClick={() => setAscending(!ascending)}
          >
            <Icon name="filter" />
          </button>
          {compact ? (
            <NavLink className="text-link" to="/attendance">
              View all
            </NavLink>
          ) : (
            <label className="filter-select">
              <Icon name="filter" />
              <span className="sr-only">Filter subjects</span>
              <select
                aria-label="Filter subjects"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              >
                <option value="all">All subjects</option>
                <option value="attention">Needs attention</option>
              </select>
            </label>
          )}
        </div>
      </div>
      <div
        className="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Subject attendance table"
      >
        <table>
          <thead>
            <tr>
              <th scope="col">Subject</th>
              <th scope="col">Classes</th>
              <th scope="col" aria-sort={ascending ? "ascending" : "none"}>
                Attendance
              </th>
              <th scope="col">Status</th>
              {!compact && <th scope="col">Next step</th>}
            </tr>
          </thead>
          <tbody>
            {subjects.map((subject) => (
              <tr key={subject.code}>
                <th scope="row">
                  <span className="subject-code">{subject.code}</span>
                  <span>
                    {subject.name}
                    <small>{subject.code} · Theory</small>
                  </span>
                </th>
                <td data-label="Classes">
                  {subject.attended}
                  <span className="muted"> / {subject.held}</span>
                </td>
                <td data-label="Attendance">
                  <div className="table-percentage">
                    <strong>{percent.format(subject.percentage!)}</strong>
                    <div className="mini-track">
                      <span
                        className={
                          subject.status === "At risk" ? "risk-fill" : ""
                        }
                        style={{ width: percent.format(subject.percentage!) }}
                      />
                    </div>
                  </div>
                </td>
                <td data-label="Status">
                  <Status status={subject.status} />
                </td>
                {!compact && (
                  <td className="next-step" data-label="Next step">
                    {subject.classesToAttend
                      ? `Attend ${subject.classesToAttend} classes to recover`
                      : `${subject.safeLeaves} safe leaves`}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel-footer">
        <span>
          {subjects.length} subjects ·{" "}
          {ascending ? "Lowest attendance first" : "Default order"}
        </span>
        <span>121 / 152 classes overall</span>
      </div>
    </section>
  );
}

function AttentionCard() {
  return (
    <article className="panel attention-card">
      <div className="panel-heading">
        <h2>Needs attention</h2>
        <span className="count-badge">1</span>
      </div>
      <div className="attention-body">
        <span className="attention-icon">
          <Icon name="warning" />
        </span>
        <div>
          <strong>Engineering Physics</strong>
          <p>
            {percent.format(demoSubjects[0].percentage!)} attendance · below 75%
          </p>
        </div>
      </div>
      <p>
        Attend the next {demoSubjects[0].classesToAttend} classes to recover to
        the sample requirement.
      </p>
      <NavLink className="text-link" to="/attendance">
        Review attendance
      </NavLink>
    </article>
  );
}

export function Dashboard({
  target,
  onEditTarget,
  activity,
}: {
  target: number;
  onEditTarget: () => void;
  activity: Activity[];
}) {
  return (
    <>
      <MetricCards />
      <div className="dashboard-grid">
        <div className="dashboard-main">
          <PerformanceChart target={target} />
          <SubjectTable compact />
        </div>
        <div className="dashboard-aside">
          <TargetCard target={target} onEdit={onEditTarget} />
          <AttentionCard />
          <section className="panel activity-panel">
            <div className="panel-heading">
              <h2>Recent activity</h2>
              <Icon name="clock" />
            </div>
            <ol>
              {activity.slice(0, 3).map((event) => (
                <li key={event.id}>
                  <span className="activity-marker" />
                  <div>
                    <strong>{event.text}</strong>
                    <small>{event.time} · This session</small>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </>
  );
}

export function AttendanceScreen() {
  return (
    <>
      <div className="attendance-summary panel">
        <div
          className="attendance-ring"
          style={
            {
              "--progress": percent.format(demoOverall.percentage!),
            } as CSSProperties
          }
        >
          <div>
            <strong>{percent.format(demoOverall.percentage!)}</strong>
            <span>Overall</span>
          </div>
        </div>
        <div className="attendance-summary-copy">
          <span className="eyebrow">ATTENDANCE SUMMARY</span>
          <h2>Above the overall requirement.</h2>
          <p>
            121 of 152 classes attended. Check each subject before planning a
            leave.
          </p>
          <Status status="Safe" />
        </div>
        <div className="attendance-budget">
          <strong>{demoOverall.safeLeaves}</strong>
          <span>Safe leaves, overall</span>
          <small>Subject requirements still apply</small>
        </div>
      </div>
      <SubjectTable />
      <div className="inline-note">
        <Icon name="warning" />
        <p>
          The 75% threshold is illustrative. Eligibility, condonation and
          official attendance regulations remain unverified.
        </p>
      </div>
    </>
  );
}

export function MarksScreen({ target }: { target: number }) {
  const [tab, setTab] = useState("assessments");
  return (
    <>
      <div className="page-tabs" aria-label="Performance view">
        <button
          aria-pressed={tab === "assessments"}
          onClick={() => setTab("assessments")}
        >
          Assessments
        </button>
        <button aria-pressed={tab === "gpa"} onClick={() => setTab("gpa")}>
          GPA history
        </button>
      </div>
      {tab === "gpa" ? (
        <PerformanceChart target={target} />
      ) : (
        <>
          <div className="marks-grid">
            <article className="panel marks-summary">
              <div className="panel-heading">
                <div>
                  <h2>Engineering Physics</h2>
                  <p>PHY · Theory · Sample assessment</p>
                </div>
                <span className="neutral-badge">In progress</span>
              </div>
              <div className="secured-marks">
                <strong>
                  {number.format(demoMarks.earned)}
                  <small>/ 100</small>
                </strong>
                <span>Weighted marks secured</span>
              </div>
              <div
                className="marks-bar"
                role="img"
                aria-label={`${number.format(demoMarks.earned)} earned, ${number.format(demoMarks.lost)} lost, ${number.format(demoMarks.available)} available`}
              >
                <span
                  className="earned"
                  style={{ width: `${demoMarks.earned}%` }}
                />
                <span
                  className="lost"
                  style={{ width: `${demoMarks.lost}%` }}
                />
                <span
                  className="available"
                  style={{ width: `${demoMarks.available}%` }}
                />
              </div>
              <div className="marks-legend">
                <span>
                  <i className="earned" />
                  Earned <b>{number.format(demoMarks.earned)}</b>
                </span>
                <span>
                  <i className="lost" />
                  Lost <b>{number.format(demoMarks.lost)}</b>
                </span>
                <span>
                  <i className="available" />
                  Available <b>{number.format(demoMarks.available)}</b>
                </span>
              </div>
            </article>
            <article className="panel rules-summary">
              <Icon name="book" />
              <h2>Rules remain editable.</h2>
              <p>
                This preview uses the user-provided initial template. Your
                account’s personal overrides remain available in Settings.
              </p>
              <NavLink className="button secondary" to="/settings">
                Academic settings
              </NavLink>
            </article>
          </div>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>Assessment breakdown</h2>
                <p>Missing marks remain pending and do not count as zero.</p>
              </div>
            </div>
            <div
              className="table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Assessment breakdown"
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">Assessment</th>
                    <th scope="col">Raw score</th>
                    <th scope="col">Weight</th>
                    <th scope="col">Publication</th>
                  </tr>
                </thead>
                <tbody>
                  {demoComponents.map((component) => (
                    <tr key={component.id}>
                      <th scope="row">{component.name}</th>
                      <td>
                        {component.score ?? "—"}
                        <span className="muted"> / {component.maxMarks}</span>
                      </td>
                      <td>{component.weightPercent}%</td>
                      <td>
                        <span className="neutral-badge">
                          {component.score === null ? "Pending" : "Published"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <div className="inline-note">
            <Icon name="book" />
            <p>
              Grading and pass regulations are provisional. This unfinished
              assessment has no final grade.
            </p>
          </div>
        </>
      )}
    </>
  );
}

export function TargetEditor({
  target,
  onSave,
}: {
  target: number;
  onSave: (value: number) => void;
}) {
  const [draft, setDraft] = useState(target.toFixed(2));
  const [saved, setSaved] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    onSave(Number(draft));
    setSaved(true);
  }
  return (
    <div className="planner-grid">
      <section className="panel target-editor">
        <div className="panel-heading">
          <div>
            <h2>Set your semester target</h2>
            <p>A reference point for your academic planning.</p>
          </div>
          <Icon name="planner" />
        </div>
        <form onSubmit={submit}>
          <label htmlFor="target-sgpa">Target SGPA</label>
          <div className="target-input">
            <input
              id="target-sgpa"
              type="number"
              min="0"
              max="10"
              step="0.01"
              required
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setSaved(false);
              }}
            />
            <span>/ 10</span>
          </div>
          <p>
            This target applies to the sample dashboard for this session. It is
            not saved to your account.
          </p>
          <button className="button primary">Update session target</button>
          {saved && (
            <p role="status">Session target updated to {target.toFixed(2)}.</p>
          )}
        </form>
      </section>
      <section className="panel planner-context">
        <h2>Plan with the full picture.</h2>
        <div className="context-row">
          <span>Sample current SGPA</span>
          <strong>{demoGpa?.toFixed(2)}</strong>
        </div>
        <div className="context-row">
          <span>Session target</span>
          <strong>{target.toFixed(2)}</strong>
        </div>
        <p>
          Per-subject required marks and feasibility forecasts are not connected
          in this UI yet. They require finalized internal contributions and
          verified pass requirements.
        </p>
        <NavLink className="text-link" to="/marks">
          Review assessments
        </NavLink>
      </section>
    </div>
  );
}

export function Gallery() {
  return (
    <section className="panel gallery">
      <h2>Interface components</h2>
      <p>Typography, controls and accessible academic statuses.</p>
      <div className="gallery-row">
        <Status status="Safe" />
        <Status status="Borderline" />
        <Status status="At risk" />
      </div>
      <div className="gallery-row">
        <button className="button primary">Primary action</button>
        <button className="button secondary">Secondary action</button>
        <button className="button secondary" disabled>
          Unavailable
        </button>
      </div>
    </section>
  );
}
