import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_SOURCE_BYTES, type AcademicSource } from "@bunkbuddy/shared";
import { academicApi } from "./academic-api";
export function ReimportUpload({
  source,
  familyRevision,
  onClose,
  onDone,
}: {
  source: AcademicSource;
  familyRevision: number;
  onClose: () => void;
  onDone: (id: string | null, message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    [file, setFile] = useState<File | null>(null),
    [operation, setOperation] = useState(() => crypto.randomUUID()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      if (!file.size || file.size > MAX_SOURCE_BYTES)
        throw new Error(
          "Choose a nonempty PDF or image no larger than 15,000,000 bytes.",
        );
      const result = await academicApi.revisedUpload(
        source.id,
        source.revision,
        familyRevision,
        file,
        operation,
      );
      onDone(
        result.batch?.id ?? null,
        result.repeated
          ? "This exact document is already retained. Its existing comparison and accepted events were reused."
          : "Revised original saved privately. Extract and review its changes before applying.",
      );
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Upload failed. The accepted calendar is unchanged.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="tt-dialog"
      aria-labelledby="revision-upload-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <header>
          <div>
            <span className="tt-kicker">REVISE YOUR ACADEMIC CALENDAR</span>
            <h2 id="revision-upload-title">Upload revised calendar</h2>
          </div>
        </header>
        <div className="tt-source-body">
          <p>
            Previous version: {source.original_filename}. The same semester and
            calendar family are retained. Uploading does not replace accepted
            events.
          </p>
          <label>
            Revised calendar document
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              disabled={busy}
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setOperation(crypto.randomUUID());
                setError("");
              }}
            />
          </label>
          <p>
            PDF, PNG, JPG or JPEG · up to 15 MB. Private and unverified.
            Identical document bytes reuse the existing version.
          </p>
          {error && (
            <p role="alert" className="tt-notice">
              {error}
            </p>
          )}
        </div>
        <footer>
          <button type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="tt-primary" disabled={busy || !file}>
            {busy ? "Validating revised source…" : "Save revised original"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
