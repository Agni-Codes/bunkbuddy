import type { ReactNode } from "react";
import "./timetable.css";

// The application owns navigation, appearance, authentication and query caching.
export function WorkspaceShell({
  children,
  page = "timetable",
}: {
  children: ReactNode;
  page?: "timetable" | "calendar";
}) {
  return (
    <section className="tt-app tt-embedded" data-workspace={page}>
      {children}
    </section>
  );
}
