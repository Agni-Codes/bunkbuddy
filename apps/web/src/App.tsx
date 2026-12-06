import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  demoGpa,
  demoMarks,
  demoOverall,
  demoSubjects,
  percent,
  number,
} from "./demo";
import {
  defaultPreferences,
  readPreferences,
  type Preferences,
} from "./preferences";
import { Icon, type IconName } from "./ui/Icon";
import { Mascot, type MascotState } from "./ui/Mascot";
import "./styles.css";

const AcademicSettings = lazy(() => import("./AcademicSettings"));
const navigation: { path: string; label: string; icon: IconName }[] = [
  { path: "/", label: "Home", icon: "home" },
  { path: "/attendance", label: "Attendance", icon: "attendance" },
  { path: "/marks", label: "Marks", icon: "marks" },
  { path: "/planner", label: "Planner", icon: "planner" },
  { path: "/settings", label: "Settings", icon: "settings" },
];

function SubjectRows() {
  return (
    <div className="subject-list">
      {demoSubjects.map((subject) => (
        <div className="subject-row" key={subject.code}>
          <span className={`subject-icon ${subject.tone}`}>{subject.code}</span>
          <div className="subject-name">
            <strong>{subject.name}</strong>
            <small>
              {subject.attended} of {subject.held} classes attended
            </small>
          </div>
          <div className="subject-result">
            <strong>{percent.format(subject.percentage!)}</strong>
            <span className={`status ${subject.tone}`}>
              <Icon name={subject.status === "Safe" ? "check" : "warning"} />
              {subject.status}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

function AttendanceCard() {
  return (
    <article className="panel attendance-card">
      <div className="card-top">
        <span className="eyebrow">01 / ATTENDANCE</span>
        <span className="status mint">
          <Icon name="check" />
          Overall safe
        </span>
      </div>
      <div className="attendance-content">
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
            <span>overall attendance</span>
          </div>
        </div>
        <div className="attendance-detail">
          <h3>A little room to breathe.</h3>
          <p>
            The sample overall requirement is 75%. Check individual subjects
            before planning a leave.
          </p>
          <NavLink className="text-link" to="/attendance">
            View all subjects
          </NavLink>
        </div>
      </div>
      <div className="card-footer">
        <Icon name="warning" />
        <span>
          Physics needs attention. Overall attendance can hide a subject at
          risk.
        </span>
      </div>
    </article>
  );
}

function MarksCard() {
  return (
    <article className="panel marks-card">
      <div className="card-top">
        <span className="eyebrow">02 / MARKS</span>
        <span className="pill lavender">Theory sample</span>
      </div>
      <h3>Every mark adds up.</h3>
      <p>Engineering Physics</p>
      <div className="marks-figure">
        <strong>
          {demoMarks.earned}
          <span>/ 100</span>
        </strong>
        <span className="muted">secured so far</span>
      </div>
      <div
        className="marks-bar"
        role="img"
        aria-label={`${number.format(demoMarks.earned)} earned, ${number.format(demoMarks.lost)} lost, ${number.format(demoMarks.available)} still available`}
      >
        <span className="mint" style={{ width: `${demoMarks.earned}%` }} />
        <span className="coral" style={{ width: `${demoMarks.lost}%` }} />
        <span
          className="available"
          style={{ width: `${demoMarks.available}%` }}
        />
      </div>
      <div className="legend">
        <span>
          <i className="mint" />
          Earned {demoMarks.earned}
        </span>
        <span>
          <i className="coral" />
          Lost {number.format(demoMarks.lost)}
        </span>
        <span>
          <i className="available" />
          Available {demoMarks.available}
        </span>
      </div>
      <NavLink className="text-link" to="/marks">
        Explore marks
      </NavLink>
    </article>
  );
}

function Home({ anime }: { anime: Preferences["anime"] }) {
  return (
    <>
      <section className="hero">
        <div>
          <span className="eyebrow">A LITTLE PLANNING GOES A LONG WAY</span>
          <h2>
            Your semester,
            <br />
            <em>at a glance.</em>
          </h2>
          <p>
            Attendance, marks, and your next academic goal.
            <br className="desktop-break" /> A calmer place to keep track of it
            all.
          </p>
          <NavLink className="button primary" to="/attendance">
            <Icon name="attendance" />
            Check attendance
          </NavLink>
        </div>
        {anime !== "off" && (
          <div className="hero-art">
            <span className="orbit orbit-one" />
            <span className="orbit orbit-two" />
            <Mascot />
            <span className="art-note">One class at a time.</span>
          </div>
        )}
      </section>
      <section className="stat-strip" aria-label="Sample semester statistics">
        <div>
          <span>
            <Icon name="attendance" />
            Overall attendance
          </span>
          <strong>{percent.format(demoOverall.percentage!)}</strong>
          <small>121 of 152 classes</small>
        </div>
        <div>
          <span>
            <Icon name="sparkles" />
            Safe leaves, overall
          </span>
          <strong>
            {demoOverall.safeLeaves}
            <small> classes</small>
          </strong>
          <small>Subject requirements still apply</small>
        </div>
        <div>
          <span>
            <Icon name="planner" />
            Current SGPA
          </span>
          <strong>
            {demoGpa?.toFixed(2)}
            <small> / 10</small>
          </strong>
          <small>
            Sample target <b>8.50</b>
          </small>
        </div>
      </section>
      <div className="section-heading">
        <h2>The bigger picture</h2>
        <span className="muted">Small steps, steady progress</span>
      </div>
      <div className="card-grid">
        <AttendanceCard />
        <MarksCard />
      </div>
      <div className="lower-grid">
        <article className="panel focus-card">
          <div className="card-top">
            <span className="eyebrow">YOUR FOCUS LIST</span>
            <span className="pill butter">Sample priorities</span>
          </div>
          <h3>Start with what needs you.</h3>
          <div className="focus-row">
            <span className="focus-number">01</span>
            <div>
              <strong>Engineering Physics</strong>
              <p>
                Attend {demoSubjects[0].classesToAttend} consecutive classes to
                recover to 75%.
              </p>
            </div>
            <span className="status coral">
              <Icon name="warning" />
              At risk
            </span>
          </div>
          <div className="focus-row">
            <span className="focus-number">02</span>
            <div>
              <strong>Applied Mathematics</strong>
              <p>Exactly at the sample requirement. Keep your next class.</p>
            </div>
            <span className="status butter">
              <Icon name="clock" />
              Borderline
            </span>
          </div>
        </article>
        <article className="panel planner-teaser">
          <span className="eyebrow">03 / PLANNER</span>
          <div className="target-art">
            <Icon name="planner" />
          </div>
          <h3>A goal worth showing up for.</h3>
          <p>Explore your semester target in the planner preview.</p>
          <NavLink className="button secondary" to="/planner">
            Open planner
          </NavLink>
        </article>
      </div>
      <section className="import-panel">
        <span className="import-icon">
          <Icon name="upload" />
        </span>
        <div>
          <h3>Your semester starts with your data.</h3>
          <p>
            CSV and backup import are coming soon. Your academic rules stay
            editable in Settings.
          </p>
        </div>
        <span className="pill">Import preview</span>
      </section>
    </>
  );
}

function Settings({
  preferences,
  update,
}: {
  preferences: Preferences;
  update: (next: Preferences) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <section className="panel settings-panel">
        <span className="eyebrow">MAKE YOURSELF AT HOME</span>
        <h2>A little more you.</h2>
        <p>
          Appearance preferences stay on this device. Academic rules use the
          existing account-saving flow.
        </p>
        <div className="preference-grid">
          <label>
            <span id="theme-label">Theme</span>
            <select
              aria-labelledby="theme-label"
              value={preferences.theme}
              onChange={(e) =>
                update({
                  ...preferences,
                  theme: e.target.value as Preferences["theme"],
                })
              }
            >
              <option value="light">Warm light</option>
              <option value="dark">Matcha night</option>
            </select>
          </label>
          <label>
            <span id="animation-label">Animation</span>
            <select
              aria-labelledby="animation-label"
              value={preferences.animation}
              onChange={(e) =>
                update({
                  ...preferences,
                  animation: e.target.value as Preferences["animation"],
                })
              }
            >
              <option value="full">Full</option>
              <option value="reduced">Reduced</option>
              <option value="off">Off</option>
            </select>
          </label>
          <label>
            <span id="anime-label">Anime layer</span>
            <select
              aria-labelledby="anime-label"
              value={preferences.anime}
              onChange={(e) =>
                update({
                  ...preferences,
                  anime: e.target.value as Preferences["anime"],
                })
              }
            >
              <option value="light">Light</option>
              <option value="full">Full</option>
              <option value="off">Off</option>
            </select>
          </label>
        </div>
        <p className="muted">
          Your system’s reduced-motion preference takes priority. Full anime
          adds decorative Japanese labels; Light keeps the mascot and status
          words.
        </p>
      </section>
      <section className="panel settings-panel">
        <span className="eyebrow">YOUR ACADEMIC CONFIGURATION</span>
        <h2>Rules that can change with you.</h2>
        <p>
          The initial university rules remain user-provided and provisional.
        </p>
        <button
          className="button primary"
          onClick={() => setEditing(!editing)}
          aria-expanded={editing}
        >
          Academic rules
        </button>
        {editing && (
          <Suspense fallback={<p>Loading rules…</p>}>
            <AcademicSettings />
          </Suspense>
        )}
      </section>
    </>
  );
}

function Gallery() {
  return (
    <section className="panel settings-panel">
      <h2>UI gallery</h2>
      <p>Original mascot placeholders and status treatments.</p>
      <div className="mascot-gallery">
        {(["calm", "smug", "nervous", "panic", "cheer"] as MascotState[]).map(
          (state) => (
            <figure key={state}>
              <Mascot state={state} />
              <figcaption>{state}</figcaption>
            </figure>
          ),
        )}
      </div>
      <div className="legend">
        <span className="status mint">
          <Icon name="check" />
          Safe
        </span>
        <span className="status butter">
          <Icon name="clock" />
          Borderline
        </span>
        <span className="status coral">
          <Icon name="warning" />
          At risk
        </span>
      </div>
    </section>
  );
}

function CommandPalette({ open, close }: { open: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const options = [
    ...navigation.map((item) => ({ label: item.label, path: item.path })),
    ...demoSubjects.map((subject) => ({
      label: subject.name,
      path: "/attendance",
    })),
    { label: "Set target SGPA", path: "/planner" },
    { label: "Can I bunk today?", path: "/attendance" },
  ].filter((item) => item.label.toLowerCase().includes(query.toLowerCase()));
  useEffect(() => {
    const element = dialog.current;
    if (open) {
      setQuery("");
      element?.showModal();
    } else element?.close();
  }, [open]);
  return (
    <dialog
      className="command-dialog"
      ref={dialog}
      onCancel={close}
      onClose={close}
      aria-labelledby="command-title"
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
    >
      <div className="command-header">
        <h2 id="command-title">Where would you like to go?</h2>
        <button aria-label="Close search" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <label className="search-field">
        <Icon name="search" />
        <input
          aria-label="Search pages and subjects"
          placeholder="Search pages and subjects…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoFocus
        />
      </label>
      <div className="command-results">
        {options.map((option) => (
          <button
            key={option.label}
            onClick={() => {
              navigate(option.path);
              close();
            }}
          >
            <span>{option.label}</span>
            <span aria-hidden="true">↵</span>
          </button>
        ))}
        {options.length === 0 && <p>No matching pages or subjects.</p>}
      </div>
      <small>Tab to browse · Enter to open · Esc to close</small>
    </dialog>
  );
}

export function App() {
  const [preferences, setPreferences] = useState<Preferences>(() =>
    typeof window === "undefined" ? defaultPreferences : readPreferences(),
  );
  const [searching, setSearching] = useState(false);
  const [storageMessage, setStorageMessage] = useState("");
  const location = useLocation();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const firstRoute = useRef(true);
  const title =
    navigation.find((item) => item.path === location.pathname)?.label ??
    (location.pathname === "/dev/ui" ? "UI gallery" : "Page not found");
  useEffect(() => {
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.dataset.animation = preferences.animation;
    try {
      localStorage.setItem("bunkbuddy.appearance", JSON.stringify(preferences));
      setStorageMessage("");
    } catch {
      setStorageMessage(
        "Appearance changes apply for this visit; device storage is unavailable.",
      );
    }
  }, [preferences]);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearching((value) => !value);
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  useEffect(() => {
    if (firstRoute.current) firstRoute.current = false;
    else titleRef.current?.focus();
    window.scrollTo(0, 0);
  }, [location.pathname]);
  return (
    <div className="app-shell" data-anime={preferences.anime}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="sidebar">
        <NavLink className="brand" to="/">
          <span className="brand-flower">✿</span>
          <span>
            BunkBuddy<span className="brand-subtitle">A little balance.</span>
          </span>
        </NavLink>
        <span className="nav-caption">YOUR SPACE</span>
        <nav aria-label="Main navigation">
          {navigation.map((item) => (
            <NavLink
              aria-label={item.label}
              aria-describedby={
                item.path === "/attendance" ? "sample-risk-count" : undefined
              }
              key={item.path}
              to={item.path}
              end
              className={({ isActive }) =>
                isActive ? "nav-item active" : "nav-item"
              }
            >
              <Icon name={item.icon} />
              <span className="desktop-nav-label">{item.label}</span>
              <span className="mobile-nav-label">
                {item.label === "Settings" ? "Me" : item.label}
              </span>
              {item.path === "/attendance" && (
                <span
                  className="nav-badge"
                  id="sample-risk-count"
                  aria-label="1 sample subject at risk"
                >
                  1
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-note">
          <Icon name="sparkles" />
          <strong>Progress, at your pace.</strong>
          <p>
            One class. One goal.
            <br />
            One semester at a time.
          </p>
        </div>
        <div className="profile">
          <span className="avatar">D</span>
          <div>
            <strong>Demo student</strong>
            <small>Explore your space</small>
          </div>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <h1 ref={titleRef} tabIndex={-1}>
            {title}
          </h1>
          <div className="topbar-actions">
            <span className="pill demo-pill">
              <span className="status-dot" />
              Demo semester
            </span>
            <button
              className="search-button"
              onClick={() => setSearching(true)}
              aria-label="Search pages and subjects"
            >
              <Icon name="search" />
              <span>Find anything</span>
              <kbd>Ctrl K</kbd>
            </button>
            <NavLink
              className="avatar"
              to="/settings"
              aria-label="Open settings"
            >
              D
            </NavLink>
          </div>
        </header>
        <main id="main-content" className="main-content">
          <div className="demo-notice">
            <Icon name="sparkles" />
            <span>
              You’re exploring sample data. Your saved academic rules are
              available in Settings.
            </span>
          </div>
          {preferences.anime === "full" &&
            location.pathname === "/attendance" && (
              <span className="japanese-label">
                <span lang="ja">出席</span> · Attendance
              </span>
            )}
          <Routes>
            <Route path="/" element={<Home anime={preferences.anime} />} />
            <Route
              path="/attendance"
              element={
                <>
                  <div className="section-heading">
                    <h2>Every class counts.</h2>
                    <span className="pill">Sample requirement · 75%</span>
                  </div>
                  <AttendanceCard />
                  <section className="panel subject-panel">
                    <h2>Your subjects</h2>
                    <SubjectRows />
                  </section>
                </>
              }
            />
            <Route
              path="/marks"
              element={
                <>
                  <div className="section-heading">
                    <h2>Your work, coming together.</h2>
                    <span className="pill">Sample marks</span>
                  </div>
                  <MarksCard />
                  <section className="panel settings-panel">
                    <h3>Pending means there’s more to come.</h3>
                    <p>
                      The end-semester score is unpublished in this example. Its
                      marks remain available.
                    </p>
                    <NavLink className="button secondary" to="/settings">
                      Edit academic rules
                    </NavLink>
                  </section>
                </>
              }
            />
            <Route
              path="/planner"
              element={
                <section className="panel settings-panel">
                  <span className="eyebrow">PLANNER PREVIEW</span>
                  <h2>Aim for your next milestone.</h2>
                  <div className="planner-value">
                    8.50 <span>target SGPA</span>
                  </div>
                  <p>
                    Sample current SGPA {demoGpa?.toFixed(2)}. The interactive
                    target planner and predictions are coming soon.
                  </p>
                  <NavLink className="button secondary" to="/marks">
                    Review sample marks
                  </NavLink>
                </section>
              }
            />
            <Route
              path="/settings"
              element={
                <Settings preferences={preferences} update={setPreferences} />
              }
            />
            <Route path="/dev/ui" element={<Gallery />} />
            <Route
              path="*"
              element={
                <section className="panel settings-panel">
                  <h2>That page isn’t here.</h2>
                  <NavLink className="button primary" to="/">
                    Back to Home
                  </NavLink>
                </section>
              }
            />
          </Routes>
          <footer className="page-footer">
            <span>
              BunkBuddy <span aria-hidden="true">✿</span> A little balance for
              student life.
            </span>
            <span>Sample data · Personal rules stay editable</span>
          </footer>
          {storageMessage && <p role="status">{storageMessage}</p>}
        </main>
      </div>
      <CommandPalette open={searching} close={() => setSearching(false)} />
    </div>
  );
}
