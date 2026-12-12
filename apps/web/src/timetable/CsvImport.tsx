import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  MAX_SOURCE_BYTES,
  timetableCsvTemplate,
  type ImportChoice,
  type CommitResult,
} from "@bunkbuddy/shared";
import {
  academicApi,
  academicApiConfigured,
  downloadBlob,
} from "./academic-api";
type Preview = Awaited<ReturnType<typeof academicApi.stage>>;
export function CsvImport({
  version,
  section,
  targetLabel,
  existingEntries,
  onClose,
  onCommitted,
}: {
  version: string;
  section: string;
  targetLabel: string;
  existingEntries: {
    id: string;
    subject_label: string;
    weekday: number;
    starts_at: string;
    ends_at: string;
  }[];
  onClose: () => void;
  onCommitted: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    [file, setFile] = useState<File | null>(null),
    [id, setId] = useState(() => crypto.randomUUID());
  const [preview, setPreview] = useState<Preview | null>(null),
    [choices, setChoices] = useState<ImportChoice[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [warnings, setWarnings] = useState<CommitResult["warnings"] | null>(
      null,
    ),
    [summary, setSummary] = useState<CommitResult["summary"]>(null);
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  useEffect(() => {
    if (warnings || error)
      dialog.current
        ?.querySelector("[role=alert]")
        ?.scrollIntoView({ block: "nearest" });
  }, [warnings, error]);
  function describe(id: string) {
    const row =
      existingEntries.find((e) => e.id === id) ??
      preview?.rows.find((r) => r.new_entry_id === id)?.entry_data;
    return row
      ? String(row.subject_label) +
          " · weekday " +
          String(row.weekday) +
          " " +
          String(row.starts_at).slice(0, 5) +
          "–" +
          String(row.ends_at).slice(0, 5)
      : id;
  }
  async function stage(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      if (file.size < 1 || file.size > MAX_SOURCE_BYTES)
        throw new Error("Choose a nonempty CSV up to 15 MB.");
      const result = await academicApi.stage(version, file, id);
      setPreview(result);
      setChoices(
        result.rows.map((r) => ({
          row_number: r.row_number,
          action: "skip",
          target_id: r.match_id,
          expected_revision: r.match_revision,
        })),
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : "CSV preview failed.");
    } finally {
      setBusy(false);
    }
  }
  function choose(row: number, action: ImportChoice["action"]) {
    setChoices((current) =>
      current.map((c) => (c.row_number === row ? { ...c, action } : c)),
    );
    setWarnings(null);
    setError("");
  }
  async function commit(reviewed?: CommitResult["warnings"]) {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const result = await academicApi.commit(
        preview.batch.id,
        preview.batch.revision,
        choices,
        reviewed,
      );
      if (!result.applied) {
        setWarnings(result.warnings);
        return;
      }
      setSummary(result.summary);
      onCommitted();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="tt-dialog tt-wide-dialog"
      aria-labelledby="csv-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header>
        <div>
          <span className="tt-kicker">TIMETABLE CSV · VERSION 1</span>
          <h2 id="csv-title">Review before importing</h2>
          <p>
            Target: {targetLabel}. Existing classes stay unchanged until the
            whole batch commits.
          </p>
        </div>
        <button disabled={busy} onClick={onClose}>
          Close import
        </button>
      </header>
      <div className="tt-source-body" data-section={section}>
        {!academicApiConfigured && (
          <p className="tt-notice">
            The academic API is not configured. Import/export needs the P3
            service and D2 migration in a development environment.
          </p>
        )}
        {!preview && (
          <form className="tt-upload-form" onSubmit={stage}>
            <label>
              Timetable CSV
              <input
                type="file"
                accept=".csv,text/csv"
                disabled={busy}
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setId(crypto.randomUUID());
                  setError("");
                }}
              />
            </label>
            <p>
              UTF-8 CSV · 15 MB maximum · 1,000 data rows. Unknown faculty and
              room stay blank.
            </p>
            <div className="tt-actions">
              <button
                className="tt-primary"
                disabled={busy || !file || !academicApiConfigured}
              >
                {busy ? "Validating CSV…" : "Preview CSV"}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadBlob(
                    new Blob([timetableCsvTemplate()], {
                      type: "text/csv;charset=utf-8",
                    }),
                    "bunkbuddy-timetable-template-v1.csv",
                  )
                }
              >
                Download CSV template
              </button>
            </div>
          </form>
        )}
        {preview && !summary && (
          <>
            <p className="tt-notice">
              {preview.rows.length} rows ·{" "}
              {preview.rows.filter((r) => !r.errors.length).length} valid ·{" "}
              {preview.rows.filter((r) => r.errors.length).length} invalid. Each
              row starts as Skip. Invalid rows must remain skipped. Exported
              IDs/revisions are matched only within this timetable.
            </p>
            <div className="tt-import-rows">
              {preview.rows.map((row) => (
                <article key={row.row_number} className="tt-import-row">
                  <div>
                    <span className="tt-kicker">
                      ROW {row.row_number} ·{" "}
                      {row.errors.length ? "INVALID" : "VALID"}
                    </span>
                    <h3>
                      {String(row.entry_data.subject_label ?? "Unnamed class")}
                    </h3>
                    <p>
                      Weekday {String(row.entry_data.weekday)} ·{" "}
                      {String(row.entry_data.starts_at)}–
                      {String(row.entry_data.ends_at)} ·{" "}
                      {String(row.entry_data.attendance_units)} units
                    </p>
                    <p>
                      Subject code:{" "}
                      {String(row.entry_data.subject_code ?? "unknown")} ·
                      Faculty: {String(row.entry_data.faculty ?? "unknown")} ·
                      Room: {String(row.entry_data.room ?? "unknown")}
                    </p>
                    {row.errors.map((error, i) => (
                      <p className="tt-error" key={i}>
                        {error}
                      </p>
                    ))}
                    {row.matched_snapshot && (
                      <p className="tt-match">
                        Existing: {String(row.matched_snapshot.subject_label)} ·
                        code{" "}
                        {String(row.matched_snapshot.subject_code ?? "unknown")}{" "}
                        · weekday {String(row.matched_snapshot.weekday)} ·{" "}
                        {String(row.matched_snapshot.starts_at)}–
                        {String(row.matched_snapshot.ends_at)} · faculty{" "}
                        {String(row.matched_snapshot.faculty ?? "unknown")} ·
                        room {String(row.matched_snapshot.room ?? "unknown")} ·{" "}
                        {String(row.matched_snapshot.attendance_units)} units ·
                        revision {row.match_revision}
                      </p>
                    )}
                  </div>
                  <label>
                    Action for row {row.row_number}
                    <select
                      aria-label={"Action for row " + row.row_number}
                      disabled={busy}
                      value={
                        choices.find((c) => c.row_number === row.row_number)
                          ?.action ?? "skip"
                      }
                      onChange={(e) =>
                        choose(
                          row.row_number,
                          e.target.value as ImportChoice["action"],
                        )
                      }
                    >
                      <option value="skip">Skip</option>
                      {!row.errors.length &&
                        (row.match_id ? (
                          <option value="update">Update matched class</option>
                        ) : (
                          <option value="add">Add new class</option>
                        ))}
                    </select>
                  </label>
                </article>
              ))}
            </div>
            {warnings && (
              <div className="tt-notice" role="alert">
                <strong>Review all conflicts</strong>
                <p>
                  The entire batch is still unsaved. Changing choices requires a
                  new review.
                </p>
                {warnings.map((row) => (
                  <p key={row.row_number}>
                    Row {row.row_number}:{" "}
                    {row.warnings
                      .map(
                        (w) =>
                          (w.code === "entry_overlap"
                            ? "Class overlap"
                            : w.code.replaceAll("_", " ")) +
                          " (" +
                          describe(w.record_id) +
                          ")",
                      )
                      .join(", ")}
                  </p>
                ))}
                {!warnings.some((row) =>
                  row.warnings.some((w) => w.requires_resolution),
                ) && (
                  <button disabled={busy} onClick={() => void commit(warnings)}>
                    Import despite reviewed conflicts
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="tt-notice tt-error">
            {error}
            <br />
            For revision conflicts, close and preview a fresh CSV; your existing
            timetable has been preserved.
          </p>
        )}
        {summary && (
          <p role="status" className="tt-notice">
            Import committed atomically: {summary.added} added,{" "}
            {summary.updated} updated, {summary.skipped} skipped. Original CSV
            retained privately in Academic calendar sources.
          </p>
        )}
      </div>
      <footer>
        <button disabled={busy} onClick={onClose}>
          {summary ? "Done" : "Cancel"}
        </button>
        {preview && !summary && (
          <button
            className="tt-primary"
            disabled={busy || !!warnings}
            onClick={() => void commit()}
          >
            {busy ? "Committing…" : "Commit selected rows"}
          </button>
        )}
      </footer>
    </dialog>
  );
}
