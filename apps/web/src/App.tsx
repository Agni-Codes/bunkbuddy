import { lazy, Suspense, useState } from "react";

const AcademicSettings = lazy(() => import("./AcademicSettings"));

export function App() {
  const [editing, setEditing] = useState(false);
  return (
    <main>
      <h1>BunkBuddy</h1>
      <p>Student dashboard preview</p>
      <button onClick={() => setEditing(!editing)}>Academic rules</button>
      {editing && (
        <Suspense fallback={<p>Loading rules…</p>}>
          <AcademicSettings />
        </Suspense>
      )}
    </main>
  );
}
