import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  timetableEntryInputSchema,
  timetableExceptionInputSchema,
  timetableVersionInputSchema,
  academicSectionInputSchema,
  type TimetableSaveRequest,
  type TimetableSaveResult,
} from "@bunkbuddy/shared";
import { addCalendarDays } from "@bunkbuddy/core";
import { timetableRepository as repository, readableError } from "./repository";

export type Entity = TimetableSaveRequest["p_entity"];
export type Field = {
  key: string;
  label: string;
  type?: string;
  required?: boolean;
  options?: { value: string; label: string }[];
  immutable?: boolean;
  hint?: string;
};
export type EditorSpec = {
  title: string;
  entity: Entity;
  id: string;
  revision: number;
  data: Record<string, unknown>;
  scope: Record<string, string>;
  fields: Field[];
  remove?: boolean;
};
const schemas = {
  academic_sections: academicSectionInputSchema,
  timetable_versions: timetableVersionInputSchema,
  timetable_entries: timetableEntryInputSchema,
  timetable_exceptions: timetableExceptionInputSchema,
};
const nullable = new Set([
  "subject_code",
  "faculty",
  "room",
  "starts_on",
  "ends_on_exclusive",
  "entry_id",
  "replacement_on",
  "replacement_starts_at",
  "replacement_ends_at",
  "replacement_faculty",
  "replacement_room",
]);
const numbers = new Set(["weekday", "attendance_units", "interval_weeks"]);
function values(spec: EditorSpec, data = spec.data): Record<string, string> {
  return Object.fromEntries(
    spec.fields.map((f) => [
      f.key,
      data[f.key] == null
        ? ""
        : String(data[f.key]).replace(/^(\d{2}:\d{2}):00$/, "$1"),
    ]),
  );
}
export function editorPayload(
  spec: EditorSpec,
  draft: Record<string, string>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {
    ...(spec.revision === 0 ? spec.scope : {}),
  };
  for (const field of spec.fields) {
    const text = draft[field.key]?.trim() ?? "";
    result[field.key] = numbers.has(field.key)
      ? text === ""
        ? null
        : Number(text)
      : nullable.has(field.key) && text === ""
        ? null
        : text;
  }
  if (
    spec.entity === "timetable_entries" &&
    spec.data.subject_id &&
    String(spec.data.subject_code ?? "")
      .trim()
      .toUpperCase() !== String(result.subject_code ?? "").toUpperCase()
  )
    result.subject_id = null;
  if (spec.entity === "timetable_exceptions") {
    if (result.recurrence_mode === "once" && result.starts_on)
      result.ends_on_exclusive = addCalendarDays(String(result.starts_on), 1);
    if (result.recurrence_mode !== "weekly") result.interval_weeks = null;
    if (result.kind === "reschedule") result.teaching_effect = "reschedule";
    else
      for (const key of [
        "replacement_on",
        "replacement_starts_at",
        "replacement_ends_at",
        "replacement_faculty",
        "replacement_room",
      ])
        result[key] = null;
  }
  return result;
}
const warningLabels: Record<string, string> = {
  entry_overlap: "Overlapping class",
  active_version_overlap: "Overlapping active version",
  exception_scope_overlap: "Overlapping exception",
  replacement_overlap: "Replacement overlaps a class",
  replacement_exception_overlap: "Replacement overlaps another exception",
};
export function Editor({
  spec,
  userId,
  onClose,
  onSaved,
  describeRecord,
}: {
  spec: EditorSpec;
  userId: string;
  onClose: () => void;
  onSaved: (id: string) => void;
  describeRecord: (id: string) => string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState(spec),
    [draft, setDraft] = useState(() => values(spec));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [stale, setStale] = useState(false);
  const [pending, setPending] = useState<{
    request: TimetableSaveRequest;
    result: TimetableSaveResult;
    labels: Record<string, string>;
  } | null>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  function change(key: string, value: string) {
    setDraft((d) => ({ ...d, [key]: value }));
    setPending(null);
    setError("");
  }
  async function persist(request: TimetableSaveRequest) {
    setBusy(true);
    setError("");
    try {
      const result = await repository.save(request);
      if (!result.applied) {
        const labels = Object.fromEntries(
          await Promise.all(
            result.warnings.map(async (warning) => {
              const known = describeRecord(warning.record_id);
              if (known !== warning.record_id)
                return [warning.record_id, known];
              const entity: Entity =
                warning.code === "active_version_overlap"
                  ? "timetable_versions"
                  : warning.code.includes("exception")
                    ? "timetable_exceptions"
                    : "timetable_entries";
              try {
                const row = await repository.latest(
                  entity,
                  userId,
                  warning.record_id,
                );
                const label =
                  row &&
                  ("subject_label" in row
                    ? row.subject_label +
                      " · weekday " +
                      row.weekday +
                      " " +
                      String(row.starts_at).slice(0, 5) +
                      "–" +
                      String(row.ends_at).slice(0, 5)
                    : "reason" in row
                      ? row.reason + " · " + row.starts_on
                      : row.label);
                return [
                  warning.record_id,
                  label ? String(label) : warning.record_id,
                ];
              } catch {
                return [
                  warning.record_id,
                  warning.record_id + " (details unavailable)",
                ];
              }
            }),
          ),
        );
        setPending({ request, result, labels });
        return;
      }
      onSaved(request.p_id);
    } catch (problem) {
      setError(readableError(problem));
      setStale(
        problem instanceof Error &&
          "code" in problem &&
          ["40001", "23505"].includes(String(problem.code)),
      );
    } finally {
      setBusy(false);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(null);
    try {
      const data = current.remove
        ? { deleted_at: new Date().toISOString() }
        : editorPayload(current, draft);
      if (!current.remove) {
        const parsed = schemas[current.entity].safeParse({
          ...current.scope,
          ...data,
        });
        if (!parsed.success) {
          setError(parsed.error.issues.map((x) => x.message).join(". "));
          return;
        }
      }
      await persist({
        p_entity: current.entity,
        p_id: current.id,
        p_expected_revision: current.revision,
        p_data: data,
      });
    } catch (problem) {
      setError(readableError(problem));
    }
  }
  async function loadLatest() {
    setBusy(true);
    try {
      const row = await repository.latest(current.entity, userId, current.id);
      if (!row || row.deleted_at) {
        setError(
          "This record was deleted. Copy your draft if needed, then close this editor.",
        );
        return;
      }
      const next = { ...current, revision: Number(row.revision), data: row };
      setCurrent(next);
      setDraft(values(next));
      setPending(null);
      setError("");
      setStale(false);
    } catch (problem) {
      setError(readableError(problem));
    } finally {
      setBusy(false);
    }
  }
  const replacement = draft.kind === "reschedule";
  return (
    <dialog
      ref={dialog}
      className="tt-dialog"
      aria-labelledby="editor-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <header>
          <div>
            <span className="tt-kicker">
              {current.revision ? "REVISION " + current.revision : "NEW RECORD"}
            </span>
            <h2 id="editor-title">{current.title}</h2>
          </div>
          <button
            type="button"
            className="tt-icon"
            aria-label="Close editor"
            disabled={busy}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        {current.remove ? (
          <p>
            This removes the record from your timetable. Its revision history is
            retained. Entries with live exceptions must have those exceptions
            removed first.
          </p>
        ) : (
          <div className="tt-form-grid">
            {current.fields.map((field) => {
              if (field.key.startsWith("replacement_") && !replacement)
                return null;
              if (
                field.key === "ends_on_exclusive" &&
                current.entity === "timetable_exceptions" &&
                draft.recurrence_mode === "once"
              )
                return null;
              if (
                field.key === "interval_weeks" &&
                draft.recurrence_mode !== "weekly"
              )
                return null;
              if (field.key === "teaching_effect" && replacement) return null;
              const disabled = busy || !!(current.revision && field.immutable);
              return (
                <label key={field.key}>
                  {field.label}
                  {field.options ? (
                    <select
                      aria-label={field.label}
                      aria-describedby={
                        field.hint ? "hint-" + field.key : undefined
                      }
                      value={draft[field.key]}
                      disabled={disabled}
                      required={field.required}
                      onChange={(e) => change(field.key, e.target.value)}
                    >
                      {field.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={field.type ?? "text"}
                      min={field.type === "number" ? 1 : undefined}
                      step={field.type === "number" ? 1 : undefined}
                      aria-label={field.label}
                      aria-describedby={
                        field.hint ? "hint-" + field.key : undefined
                      }
                      value={draft[field.key]}
                      disabled={disabled}
                      required={field.required}
                      onChange={(e) => change(field.key, e.target.value)}
                    />
                  )}
                  {field.hint && (
                    <small id={"hint-" + field.key}>{field.hint}</small>
                  )}
                </label>
              );
            })}
          </div>
        )}
        {error && (
          <div role="alert" className="tt-notice tt-error">
            <p>{error}</p>
            {stale && current.revision > 0 && (
              <>
                <p>
                  Your draft will stay here until you explicitly replace it.
                  Copy anything you want to keep first.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void loadLatest()}
                >
                  Replace draft with latest saved values
                </button>
              </>
            )}
          </div>
        )}
        {pending && (
          <div role="alert" className="tt-notice">
            <strong>Review conflicts before saving</strong>
            <p>No change has been saved.</p>
            <ul>
              {pending.result.warnings.map((w) => (
                <li key={w.code + w.record_id}>
                  {warningLabels[w.code]}: {pending.labels[w.record_id]}.{" "}
                  {w.requires_resolution
                    ? "Resolve this conflict first."
                    : "You may keep both after reviewing."}
                </li>
              ))}
            </ul>
            {!pending.result.warnings.some((w) => w.requires_resolution) && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void persist({
                    ...pending.request,
                    p_acknowledge_conflicts: true,
                  })
                }
              >
                Save despite these conflicts
              </button>
            )}
          </div>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            className={current.remove ? "tt-danger" : "tt-primary"}
            disabled={busy || !!pending || stale}
          >
            {busy
              ? "Saving…"
              : current.remove
                ? "Delete record"
                : "Save changes"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
