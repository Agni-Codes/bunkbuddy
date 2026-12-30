import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useAccount } from "./timetable/AccountContext";
import { supabaseKeyError } from "./lib/supabase-key";
import { demoSubjects } from "./demo";
import {
  defaultPreferences,
  readPreferences,
  type Preferences,
} from "./preferences";
import type { Activity } from "./screens/AcademicScreens";
import { Icon, type IconName } from "./ui/Icon";
import "./styles.css";

const Dashboard = lazy(() =>
  import("./screens/AcademicScreens").then((module) => ({
    default: module.Dashboard,
  })),
);
const AttendanceScreen = lazy(() =>
  import("./screens/AcademicScreens").then((module) => ({
    default: module.AttendanceScreen,
  })),
);
const AttendanceWorkspace = lazy(
  () => import("./timetable/AttendanceWorkspace"),
);
const Gallery = lazy(() =>
  import("./screens/AcademicScreens").then((module) => ({
    default: module.Gallery,
  })),
);
const MarksScreen = lazy(() =>
  import("./screens/AcademicScreens").then((module) => ({
    default: module.MarksScreen,
  })),
);
const TargetEditor = lazy(() =>
  import("./screens/AcademicScreens").then((module) => ({
    default: module.TargetEditor,
  })),
);
const AccountWorkspace = lazy(() => import("./timetable/AccountWorkspace"));
const Calendar = lazy(() => import("./timetable/Calendar"));
const Timetable = lazy(() => import("./timetable/Timetable"));
const AcademicSettings = lazy(() => import("./AcademicSettings"));
const AccountGate = lazy(() =>
  import("./timetable/Account").then((module) => ({
    default: module.AccountGate,
  })),
);
const navigation: {
  path: string;
  label: string;
  title: string;
  icon: IconName;
  description: string;
}[] = [
  {
    path: "/",
    label: "Overview",
    title: "Academic overview",
    icon: "home",
    description: "A clear view of your semester, all in one place.",
  },
  {
    path: "/attendance",
    label: "Attendance",
    title: "Attendance",
    icon: "attendance",
    description: "Understand your attendance. Plan your next class.",
  },
  {
    path: "/marks",
    label: "Performance",
    title: "Academic performance",
    icon: "marks",
    description: "Assessment results, grade points and semester progress.",
  },
  {
    path: "/planner",
    label: "Planner",
    title: "Target planner",
    icon: "planner",
    description: "Define your next academic goal.",
  },
  {
    path: "/calendar",
    label: "Calendar",
    title: "An academic rhythm.",
    icon: "attendance",
    description:
      "Classes, reviewed dates and the changes that shape your semester.",
  },
  {
    path: "/timetable",
    label: "Timetable",
    title: "Your week, considered.",
    icon: "attendance",
    description: "A clear view of classes, changes and the time between.",
  },
  {
    path: "/settings",
    label: "Settings",
    title: "Settings",
    icon: "settings",
    description: "Your workspace, preferences and academic configuration.",
  },
];

function Settings({
  preferences,
  update,
}: {
  preferences: Preferences;
  update: (next: Preferences) => void;
}) {
  const [editing, setEditing] = useState(false);
  const { user } = useAccount();
  return (
    <div className="settings-stack">
      {user ? (
        <section className="panel settings-panel account-summary">
          <h2>Your account</h2>
          <p>Signed in as {user.email}.</p>
        </section>
      ) : (
        <AccountGate destination="/settings" />
      )}
      <section className="panel settings-panel">
        <div className="settings-heading">
          <h2>Appearance</h2>
          <p>Customize this workspace. Preferences are saved on this device.</p>
        </div>
        <div className="setting-row">
          <div>
            <label htmlFor="theme">Theme</label>
            <p>Choose a comfortable environment for your work.</p>
          </div>
          <select
            id="theme"
            value={preferences.theme}
            onChange={(event) =>
              update({
                ...preferences,
                theme: event.target.value as Preferences["theme"],
              })
            }
          >
            <option value="light">Light · Warm cream</option>
            <option value="dark">Dark · Charcoal</option>
          </select>
        </div>
        <div className="setting-row">
          <div>
            <label htmlFor="animation">Animation</label>
            <p>System reduced-motion preferences always take priority.</p>
          </div>
          <select
            id="animation"
            value={preferences.animation}
            onChange={(event) =>
              update({
                ...preferences,
                animation: event.target.value as Preferences["animation"],
              })
            }
          >
            <option value="full">Full</option>
            <option value="reduced">Reduced</option>
            <option value="off">Off</option>
          </select>
        </div>
      </section>
      <section className="panel settings-panel" id="academic-rules">
        <div className="settings-heading">
          <span className="neutral-badge">Personal configuration</span>
          <h2>Academic rules</h2>
          <p>
            Assessment weights, grade boundaries, credits and rounding remain
            editable. Initial university rules are user-provided and
            provisional.
          </p>
        </div>
        <div className="setting-row">
          <div>
            <h3>Personal rule overrides</h3>
            <p>
              Advanced JSON editor for personal rule overrides. Validation,
              provisional labels and revision-aware account saving are
              preserved.
            </p>
          </div>
          <button
            className="button secondary"
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            Academic rules
          </button>
        </div>
        {editing && (
          <Suspense fallback={<p>Loading rules…</p>}>
            <AcademicSettings />
          </Suspense>
        )}
      </section>
    </div>
  );
}

function CommandPalette({ open, close }: { open: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const { user, loading } = useAccount();
  const options = [
    ...navigation.map((item) => ({
      label: item.label,
      path: item.path,
      icon: item.icon,
    })),
    ...(user || loading ? [] : demoSubjects).map((subject) => ({
      label: subject.name,
      path: "/attendance",
      icon: "attendance" as IconName,
    })),
  ].filter((item) => item.label.toLowerCase().includes(query.toLowerCase()));
  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement;
    if (open) {
      setQuery("");
      element?.showModal();
      element?.querySelector<HTMLInputElement>("input")?.focus();
    } else element?.close();
    return () => {
      element?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus();
    };
  }, [open]);
  return (
    <dialog
      ref={dialog}
      className="command-dialog"
      aria-labelledby="command-title"
      onCancel={close}
      onClose={() => {
        if (!dialog.current?.open) close();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
    >
      <div className="command-header">
        <h2 id="command-title">Search workspace</h2>
        <button
          className="icon-button"
          onClick={close}
          aria-label="Close search"
        >
          <Icon name="close" />
        </button>
      </div>
      <label className="search-field">
        <Icon name="search" />
        <input
          aria-label="Search pages and subjects"
          placeholder="Search pages or subjects…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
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
            <Icon name={option.icon} />
            <span>{option.label}</span>
            <Icon name="chevron" />
          </button>
        ))}
        {!options.length && <p>No matching pages or subjects.</p>}
      </div>
      <footer>
        Tab to browse <span>Enter to open · Esc to close</span>
      </footer>
    </dialog>
  );
}

function SharedWorkspace() {
  const { user, signOut, loading } = useAccount();
  const [signOutError, setSignOutError] = useState("");
  const [preferences, setPreferences] = useState<Preferences>(() =>
    typeof window === "undefined" ? defaultPreferences : readPreferences(),
  );
  const [searching, setSearching] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [storageMessage, setStorageMessage] = useState("");
  const [target, setTarget] = useState(8.5);
  const [activity, setActivity] = useState<Activity[]>([
    { id: 0, text: "Preview workspace opened", time: "Just now" },
  ]);
  const eventId = useRef(0);
  const previousUserId = useRef(user?.id);
  useEffect(() => {
    if (previousUserId.current === user?.id) return;
    previousUserId.current = user?.id;
    setTarget(8.5);
    setSelection(null);
    eventId.current = 0;
    setActivity([
      { id: 0, text: "Preview workspace opened", time: "Just now" },
    ]);
    setProfileOpen(false);
    setSignOutError("");
  }, [user?.id]);
  const location = useLocation();
  const navigate = useNavigate();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const profileMenu = useRef<HTMLDivElement>(null);
  const firstRoute = useRef(true);
  const current = navigation.find(
    (item) =>
      item.path ===
      (location.pathname === "/index.html" ? "/" : location.pathname),
  );
  const [selection, setSelection] = useState<{
    owner: string;
    semester: string;
  } | null>(null);
  const privateAttendance =
    ["/", "/index.html", "/attendance"].includes(location.pathname) &&
    (!!user || loading);
  const history = location.pathname === "/attendance";
  const sample = history ? (
    <AttendanceScreen />
  ) : (
    <Dashboard
      target={target}
      onEditTarget={() => navigate("/planner")}
      activity={activity}
    />
  );
  const attendancePage = loading ? (
    <p role="status">Loading attendance…</p>
  ) : user ? (
    <AttendanceWorkspace
      key={user.id}
      owner={user.id}
      history={history}
      selected={selection?.owner === user.id ? selection.semester : ""}
      onSelect={(semester) => setSelection({ owner: user.id, semester })}
    >
      {sample}
    </AttendanceWorkspace>
  ) : (
    sample
  );
  const preview =
    !privateAttendance &&
    [
      "/",
      "/index.html",
      "/attendance",
      "/marks",
      "/planner",
      "/dev/ui",
    ].includes(location.pathname);
  const title =
    current?.title ??
    (location.pathname === "/dev/ui" ? "UI gallery" : "Page not found");
  function record(text: string) {
    setActivity((events) =>
      [
        {
          id: ++eventId.current,
          text,
          time: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
        },
        ...events,
      ].slice(0, 8),
    );
  }
  function updatePreferences(next: Preferences) {
    setPreferences(next);
    record("Workspace appearance updated");
  }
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
        setMobileOpen(false);
        setProfileOpen(false);
        setSearching((value) => !value);
      }
      if (event.key === "Escape") {
        if (profileMenu.current?.contains(document.activeElement))
          profileMenu.current
            .querySelector<HTMLButtonElement>("button")
            ?.focus();
        setMobileOpen(false);
        setProfileOpen(false);
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  useEffect(() => {
    if (firstRoute.current) firstRoute.current = false;
    else titleRef.current?.focus();
    setMobileOpen(false);
    setProfileOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);
  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebar.current?.querySelector<HTMLAnchorElement>("a")?.focus();
    function trap(event: KeyboardEvent) {
      if (event.key !== "Tab" || !sidebar.current) return;
      const controls = Array.from(
        sidebar.current.querySelectorAll<HTMLElement>("a, button"),
      );
      const first = controls[0],
        last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", trap);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", trap);
      if (sidebar.current?.contains(document.activeElement))
        mobileToggle.current?.focus();
    };
  }, [mobileOpen]);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 761px)");
    const closeMobile = () => {
      if (desktop.matches) setMobileOpen(false);
    };
    desktop.addEventListener("change", closeMobile);
    return () => desktop.removeEventListener("change", closeMobile);
  }, []);
  useEffect(() => {
    if (!profileOpen) return;
    function outside(event: PointerEvent) {
      if (!profileMenu.current?.contains(event.target as Node))
        setProfileOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [profileOpen]);
  return (
    <div
      className={`app-shell${preferences.sidebarCollapsed ? " sidebar-collapsed" : ""}${mobileOpen ? " mobile-open" : ""}`}
    >
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      {mobileOpen && (
        <button
          className="nav-overlay"
          aria-label="Close navigation"
          tabIndex={-1}
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside
        className="sidebar"
        id="workspace-navigation"
        ref={sidebar}
        aria-label="Workspace sidebar"
        role={mobileOpen ? "dialog" : undefined}
        aria-modal={mobileOpen || undefined}
      >
        <div className="brand-row">
          <NavLink className="brand" to="/" aria-label="BunkBuddy overview">
            <span className="brand-mark">
              <Icon name="book" />
            </span>
            <span className="sidebar-text">
              BunkBuddy
              <span className="brand-subtitle">ACADEMIC WORKSPACE</span>
            </span>
          </NavLink>
          <button
            className="icon-button mobile-close"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="workspace-picker">
          <span className="workspace-emblem">B</span>
          <div className="sidebar-text">
            <strong>
              {user
                ? "Personal workspace"
                : preview
                  ? "Demo workspace"
                  : "BunkBuddy workspace"}
            </strong>
            <small>Personal workspace</small>
          </div>
        </div>
        <span className="nav-caption sidebar-text">WORKSPACE</span>
        <nav aria-label="Main navigation">
          {navigation
            .filter((item) => item.path !== "/settings")
            .map((item) => (
              <NavLink
                title={item.label}
                aria-label={item.label}
                key={item.path}
                to={item.path}
                end
                className={({ isActive }) =>
                  `nav-item${isActive ? " active" : ""}`
                }
              >
                <Icon name={item.icon} />
                <span className="sidebar-text">{item.label}</span>
                {preview && !user && item.path === "/attendance" && (
                  <span
                    className="nav-count sidebar-text"
                    aria-label="1 sample subject at risk"
                  >
                    1
                  </span>
                )}
              </NavLink>
            ))}
          <div className="nav-divider" />
          <NavLink
            className={({ isActive }) => `nav-item${isActive ? " active" : ""}`}
            to="/settings"
            title="Settings"
            aria-label="Settings"
          >
            <Icon name="settings" />
            <span className="sidebar-text">Settings</span>
          </NavLink>
        </nav>
        <div className="sidebar-bottom">
          <div className="preview-note sidebar-text">
            <span className="eyebrow">
              {user ? "ATTENDANCE" : "PREVIEW WORKSPACE"}
            </span>
            <p>
              {user
                ? "Record classes in Calendar. Review attendance by semester and correct earlier marks in Attendance."
                : "Sign in to manage your timetable, calendar and attendance."}
            </p>
            <NavLink to="/settings">Manage academic rules</NavLink>
          </div>
          <button
            className="collapse-button"
            aria-label={
              preferences.sidebarCollapsed
                ? "Expand sidebar"
                : "Collapse sidebar"
            }
            aria-expanded={!preferences.sidebarCollapsed}
            onClick={() =>
              updatePreferences({
                ...preferences,
                sidebarCollapsed: !preferences.sidebarCollapsed,
              })
            }
          >
            <Icon name="panel" />
            <span className="sidebar-text">Collapse sidebar</span>
            <kbd className="sidebar-text">‹</kbd>
          </button>
          <NavLink className="sidebar-profile" to="/settings">
            <span className="avatar">
              {user?.email?.slice(0, 2).toUpperCase() ?? "BB"}
            </span>
            <div className="sidebar-text">
              <strong>{user?.email ?? "Sign in to your account"}</strong>
              <small>Account settings</small>
            </div>
            <span className="sidebar-text">
              <Icon name="settings" />
            </span>
          </NavLink>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="breadcrumbs">
            <button
              className="icon-button mobile-menu"
              ref={mobileToggle}
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
              aria-controls="workspace-navigation"
              onClick={() => setMobileOpen(true)}
            >
              <Icon name="menu" />
            </button>
            <span className="breadcrumb-workspace">Workspace</span>
            <Icon name="chevron" />
            <span>{current?.label ?? title}</span>
          </div>
          <div className="topbar-actions">
            <button
              className="global-search"
              onClick={() => setSearching(true)}
              aria-label="Search pages and subjects"
            >
              <Icon name="search" />
              <span>Search anything…</span>
              <kbd>Ctrl K</kbd>
            </button>
            <span className="topbar-divider" />
            <button
              className="icon-button"
              aria-label={
                preferences.theme === "light"
                  ? "Switch to dark theme"
                  : "Switch to light theme"
              }
              onClick={() =>
                updatePreferences({
                  ...preferences,
                  theme: preferences.theme === "light" ? "dark" : "light",
                })
              }
            >
              <Icon name={preferences.theme === "light" ? "moon" : "sun"} />
            </button>
            <NavLink
              className="icon-button topbar-settings"
              to="/settings"
              aria-label="Open settings"
            >
              <Icon name="settings" />
            </NavLink>
            {user && (
              <button
                className="button secondary topbar-signout"
                onClick={async () => {
                  setSignOutError("");
                  try {
                    const error = await signOut();
                    if (error) setSignOutError(error);
                  } catch {
                    setSignOutError("Unable to sign out. Please try again.");
                  }
                }}
              >
                Sign out
              </button>
            )}
            <div className="profile-menu" ref={profileMenu}>
              <button
                className="avatar"
                aria-label="Open profile"
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen(!profileOpen)}
              >
                {user?.email?.slice(0, 2).toUpperCase() ?? "BB"}
              </button>
              {profileOpen && (
                <div className="profile-popover">
                  <strong>{user?.email ?? "Your account"}</strong>
                  <p>
                    {user
                      ? "Your private BunkBuddy account"
                      : "Preview workspace · not an account profile"}
                  </p>
                  <NavLink to="/settings" onClick={() => setProfileOpen(false)}>
                    Sign in & account settings
                  </NavLink>
                </div>
              )}
            </div>
          </div>
        </header>
        <main
          className="main-content"
          id="main-content"
          inert={mobileOpen || undefined}
        >
          {signOutError && <p role="alert">{signOutError}</p>}
          <div className="page-heading">
            <div>
              <span className="eyebrow">YOUR WORKSPACE, IN FOCUS</span>
              <h1 ref={titleRef} tabIndex={-1}>
                {title}
              </h1>
              <p>{current?.description}</p>
            </div>
            <div className="page-heading-actions">
              <span className="semester-label">
                <Icon name="attendance" />
                {preview ? "Demo semester" : "Private workspace"}
              </span>
              <NavLink
                className="button primary"
                to={
                  location.pathname === "/settings"
                    ? "/"
                    : privateAttendance
                      ? "/calendar"
                      : preview
                        ? "/planner"
                        : location.pathname === "/timetable"
                          ? "/calendar"
                          : "/timetable"
                }
              >
                {location.pathname === "/settings"
                  ? "Back to overview"
                  : privateAttendance
                    ? "Mark in calendar"
                    : preview
                      ? "Set target"
                      : location.pathname === "/timetable"
                        ? "Open calendar"
                        : "Manage timetable"}
              </NavLink>
            </div>
          </div>
          {preview && (
            <div className="demo-notice">
              <Icon name="book" />
              <p>
                You’re exploring sample data.{" "}
                <NavLink to="/settings">
                  Your saved academic rules are available in Settings.
                </NavLink>
              </p>
              <span className="neutral-badge">Sample data</span>
            </div>
          )}
          <Suspense
            key={location.pathname}
            fallback={
              <p role="status" className="route-loading">
                Loading workspace…
              </p>
            }
          >
            <Routes>
              <Route path="/calendar" element={<Calendar />} />
              <Route path="/timetable" element={<Timetable />} />
              <Route path="/index.html" element={attendancePage} />
              <Route path="/" element={attendancePage} />
              <Route path="/attendance" element={attendancePage} />
              <Route path="/marks" element={<MarksScreen target={target} />} />
              <Route
                path="/planner"
                element={
                  <TargetEditor
                    target={target}
                    onSave={(value) => {
                      setTarget(value);
                      record(`Session target set to ${value.toFixed(2)}`);
                    }}
                  />
                }
              />
              <Route
                path="/settings"
                element={
                  <Settings
                    preferences={preferences}
                    update={updatePreferences}
                  />
                }
              />
              <Route path="/dev/ui" element={<Gallery />} />
              <Route
                path="*"
                element={
                  <section className="panel empty-state">
                    <h2>This page could not be found.</h2>
                    <NavLink className="button secondary" to="/">
                      Return to overview
                    </NavLink>
                  </section>
                }
              />
            </Routes>
          </Suspense>
          <footer className="page-footer">
            <span>
              BunkBuddy <span className="footer-separator">/</span> Academic
              workspace
            </span>
            <span>
              {preview
                ? "Sample data · Rules remain provisional"
                : "Private workspace · Rules remain provisional"}
            </span>
          </footer>
          {storageMessage && <p role="status">{storageMessage}</p>}
        </main>
      </div>
      {searching && (
        <CommandPalette open={searching} close={() => setSearching(false)} />
      )}
    </div>
  );
}

export function App() {
  const error = supabaseKeyError(import.meta.env.VITE_SUPABASE_ANON_KEY);
  if (error)
    return (
      <main className="main-content">
        <section className="panel settings-heading" role="alert">
          <h1>Account configuration error</h1>
          <p>{error}</p>
        </section>
      </main>
    );
  if (
    !import.meta.env.VITE_SUPABASE_URL ||
    !import.meta.env.VITE_SUPABASE_ANON_KEY
  )
    return <SharedWorkspace />;
  return (
    <Suspense
      fallback={
        <main className="main-content" role="status">
          Loading your workspace…
        </main>
      }
    >
      <AccountWorkspace>
        <SharedWorkspace />
      </AccountWorkspace>
    </Suspense>
  );
}
