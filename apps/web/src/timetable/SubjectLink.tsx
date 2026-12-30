import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TimetableEntryRow } from "@bunkbuddy/shared";
import { attendanceRepo, linkSubject, matchingSubjects } from "./attendance";
import { readableError } from "./repository";
export function SubjectLink({ entry }: { entry: TimetableEntryRow }) {
  const [open, setOpen] = useState(false),
    [selected, setSelected] = useState(""),
    [credits, setCredits] = useState(""),
    [name, setName] = useState(entry.subject_label),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const cache = useQueryClient();
  const owner = entry.user_id,
    semester = entry.semester_id;
  const subjects = useQuery({
    queryKey: ["subjects", owner, semester],
    enabled: open,
    queryFn: ({ signal }) => attendanceRepo.subjects(owner, semester, signal),
  });
  const matches = matchingSubjects(entry, subjects.data ?? []);
  if (!entry.subject_code)
    return <p>Edit this class and add its subject code to enable marking.</p>;
  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const subject = matches.find((s) => s.id === selected);
      if (!subject) {
        if (matches.length || !subjects.isSuccess)
          throw new Error("Choose the matching subject.");
        const created = await attendanceRepo.createSubject(
          entry,
          name,
          credits,
        );
        setSelected(created.id);
        await subjects.refetch();
        return;
      }
      await linkSubject(entry, subject);
      await Promise.all(
        ["timetable", "calendar", "marks"].map((group) =>
          cache.invalidateQueries({ queryKey: [group, owner] }),
        ),
      );
      setOpen(false);
    } catch (problem) {
      setError(readableError(problem));
      await subjects.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="tt-link">
      <button
        type="button"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen(!open)}
      >
        {entry.subject_id ? "Linked" : "Link subject"} · {entry.subject_code}
      </button>
      {open && (
        <div
          className="tt-subject"
          role="group"
          aria-label={"Confirm subject for " + entry.subject_label}
        >
          {subjects.isError ? (
            <button onClick={() => void subjects.refetch()}>
              Retry loading subjects
            </button>
          ) : subjects.isFetching ? (
            <p role="status">Checking this semester…</p>
          ) : matches.length ? (
            <label>
              Subject for attendance
              <select
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="">Select a subject</option>
                {matches.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.code} · {s.name} · {s.credits} credits
                    {matches.length > 1 ? " · " + s.id.slice(0, 8) : ""}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <>
              <p>
                No match in this semester. Enter verified credits to create a
                subject, then confirm the link.
              </p>
              <label>
                Subject name
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                Credits
                <input
                  type="number"
                  min="0"
                  max="99.9"
                  step="0.1"
                  value={credits}
                  onChange={(e) => setCredits(e.target.value)}
                />
              </label>
            </>
          )}
          {subjects.isSuccess && (
            <button
              type="button"
              disabled={
                busy ||
                subjects.isFetching ||
                (matches.length > 0
                  ? !selected
                  : !credits.trim() || !name.trim())
              }
              onClick={() => void confirm()}
            >
              {matches.length ? "Confirm link" : "Create subject"}
            </button>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
