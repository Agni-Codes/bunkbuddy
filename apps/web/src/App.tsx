import { lazy, Suspense, useState } from "react";
import { Link, Route, Routes } from "react-router-dom";

const AcademicSettings = lazy(() => import("./AcademicSettings"));
const Timetable = lazy(() => import("./timetable/Timetable"));

function Home() {
  const [editing, setEditing] = useState(false);
  return (
    <main>
      <h1>BunkBuddy</h1>
      <p>Student dashboard preview</p>
      <p>
        <Link to="/timetable">Open timetable</Link>
      </p>
      <button onClick={() => setEditing(!editing)}>Academic rules</button>
      {editing && (
        <Suspense fallback={<p>Loading rules…</p>}>
          <AcademicSettings />
        </Suspense>
      )}
    </main>
  );
}
export function App() {
  return (
    <Suspense fallback={<p role="status">Loading workspace…</p>}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/index.html" element={<Home />} />
        <Route path="/timetable" element={<Timetable />} />
        <Route
          path="/settings"
          element={
            <main>
              <Link to="/timetable">Back to timetable</Link>
              <AcademicSettings />
            </main>
          }
        />
        <Route
          path="*"
          element={
            <main>
              <h1>Page not found</h1>
              <Link to="/">Return home</Link>
            </main>
          }
        />
      </Routes>
    </Suspense>
  );
}
