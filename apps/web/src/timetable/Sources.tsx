import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MAX_SOURCE_BYTES, type AcademicSource } from "@bunkbuddy/shared";
import { academicApi, academicApiConfigured } from "./academic-api";
import { CalendarReview } from "./CalendarReview";
import { AcceptedEvents } from "./AcceptedEvents";
import { ReimportUpload } from "./ReimportUpload";
import { CalendarComparison } from "./CalendarComparison";

export function Sources({
  userId,
  semester,
}: {
  userId: string;
  semester: string;
}) {
  const [revising, setRevising] = useState<AcademicSource | null>(null),
    [comparison, setComparison] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<AcademicSource | null>(null);
  const [open, setOpen] = useState(false),
    [file, setFile] = useState<File | null>(null),
    [uploadId, setUploadId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [deleting, setDeleting] = useState<AcademicSource | null>(null);
  const [view, setView] = useState<{
      source: AcademicSource;
      url: string;
    } | null>(null),
    input = useRef<HTMLInputElement>(null),
    cache = useQueryClient();
  const viewing = useRef<AbortController | null>(null);
  useEffect(() => () => viewing.current?.abort(), []);
  const sources = useQuery({
    queryKey: ["academic", userId, semester, "sources"],
    queryFn: ({ signal }) => academicApi.sources(semester, signal),
    enabled: open && academicApiConfigured,
  });
  const revisions = useQuery({
    queryKey: ["academic", userId, semester, "reimports"],
    queryFn: ({ signal }) => academicApi.reimports(semester, signal),
    enabled: open && academicApiConfigured,
    retry: false,
  });
  useEffect(
    () => () => {
      if (view) URL.revokeObjectURL(view.url);
    },
    [view],
  );
  function refresh() {
    void cache.invalidateQueries({ queryKey: ["academic", userId, semester] });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setMessage("");
    try {
      if (file.size < 1 || file.size > MAX_SOURCE_BYTES)
        throw new Error(
          "Maximum file size is 15,000,000 bytes (15 MB); empty files are not supported.",
        );
      await academicApi.upload(semester, file, uploadId);
      setMessage("Original saved privately. Source remains unverified.");
      setFile(null);
      if (input.current) input.current.value = "";
      setUploadId(crypto.randomUUID());
      refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Upload failed.");
      refresh();
    } finally {
      setBusy(false);
    }
  }
  async function show(source: AcademicSource) {
    setMessage("");
    viewing.current?.abort();
    const controller = new AbortController();
    viewing.current = controller;
    try {
      const blob = await academicApi.view(source.id, controller.signal);
      if (controller.signal.aborted) return;
      setView({ source, url: URL.createObjectURL(blob) });
    } catch (error) {
      if (!controller.signal.aborted)
        setMessage(
          error instanceof Error ? error.message : "File unavailable.",
        );
    }
  }
  return (
    <section
      className="tt-panel tt-sources"
      aria-label="Academic calendar sources"
    >
      <div className="tt-list-row">
        <div>
          <span className="tt-kicker">PRIVATE ORIGINALS</span>
          <h3>Academic calendar sources</h3>
          <p>
            PDF and images, retained in your account. Uploading does not create
            calendar events.
          </p>
        </div>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide sources" : "Manage sources"}
        </button>
      </div>
      {open && (
        <div className="tt-source-body">
          {!academicApiConfigured ? (
            <p className="tt-notice">
              Private uploads are not configured in this environment. You can
              keep using the manual timetable.
            </p>
          ) : (
            <>
              <form className="tt-upload-form" onSubmit={submit}>
                <label>
                  Calendar document
                  <input
                    ref={input}
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    disabled={busy}
                    onChange={(e) => {
                      setFile(e.target.files?.[0] ?? null);
                      setUploadId(crypto.randomUUID());
                      setMessage("");
                    }}
                  />
                </label>
                <p>
                  PDF, PNG, JPG or JPEG · up to 15 MB (15,000,000 bytes).
                  Sources stay private and unverified. Extract candidate events,
                  then review the original evidence before accepting.
                </p>
                <button className="tt-primary" disabled={busy || !file}>
                  {busy ? "Validating and uploading…" : "Upload private source"}
                </button>
              </form>
              {sources.isLoading && (
                <p role="status">Loading private sources…</p>
              )}
              {sources.error && (
                <p role="alert" className="tt-notice">
                  {sources.error.message}
                  <button onClick={refresh}>Retry sources</button>
                </p>
              )}
              <div className="tt-source-list">
                {sources.data
                  ?.filter((s) => s.status !== "deleted")
                  .map((source) => {
                    const version = revisions.data?.versions.find(
                        (v) => v.source_id === source.id,
                      ),
                      family = revisions.data?.families.find(
                        (f) => f.id === version?.family_id,
                      ),
                      batch = revisions.data?.batches.find(
                        (b) => b.source_id === source.id,
                      ),
                      active = revisions.data?.batches.some(
                        (b) =>
                          b.family_id === family?.id &&
                          [
                            "uploading",
                            "queued",
                            "extracting",
                            "ready",
                          ].includes(b.status),
                      );
                    return (
                      <article key={source.id} className="tt-list-row">
                        <div>
                          <h3>
                            {source.original_filename ?? "Retired source"}
                          </h3>
                          <p>
                            {source.source_kind === "document"
                              ? "Calendar document"
                              : "Timetable CSV"}{" "}
                            · {source.size_bytes?.toLocaleString()} bytes
                          </p>
                          <p>
                            {source.status.replace("_", " ")} · unverified ·
                            uploaded{" "}
                            {new Date(source.created_at).toLocaleString()}
                          </p>
                        </div>
                        <div className="tt-actions">
                          <button
                            disabled={source.status !== "ready"}
                            onClick={() => void show(source)}
                          >
                            View original
                          </button>
                          {source.source_kind === "document" &&
                            !version?.parent_source_id &&
                            (!family ||
                              family.current_source_id === source.id) && (
                              <button
                                disabled={source.status !== "ready" || active}
                                onClick={() => setReviewing(source)}
                              >
                                Review calendar
                              </button>
                            )}
                          {batch && (
                            <button onClick={() => setComparison(batch.id)}>
                              Review changes
                            </button>
                          )}
                          {source.source_kind === "document" &&
                            (!family ||
                              family.current_source_id === source.id) && (
                              <button
                                disabled={
                                  source.status !== "ready" ||
                                  active ||
                                  !revisions.isSuccess
                                }
                                onClick={() => setRevising(source)}
                              >
                                Upload revised calendar
                              </button>
                            )}
                          <button onClick={() => setDeleting(source)}>
                            {["deleting", "cleanup_failed"].includes(
                              source.status,
                            )
                              ? "Retry cleanup"
                              : "Delete source"}
                          </button>
                        </div>
                      </article>
                    );
                  })}
              </div>
              {sources.isSuccess &&
                !sources.data.some((s) => s.status !== "deleted") && (
                  <p className="tt-empty">
                    No sources saved for this semester.
                  </p>
                )}
            </>
          )}
          {revisions.error && (
            <p className="tt-notice">
              Calendar revision management is unavailable:{" "}
              {revisions.error.message} Existing source viewing and P4 review
              remain available.
            </p>
          )}
          {!!revisions.data?.batches.length && (
            <details className="tt-comparison-history">
              <summary>
                Calendar version comparisons ({revisions.data.batches.length})
              </summary>
              {revisions.data.batches.map((b) => (
                <article key={b.id}>
                  <div>
                    <h3>
                      {sources.data?.find((s) => s.id === b.source_id)
                        ?.original_filename ?? "Retired calendar version"}
                    </h3>
                    <p>
                      {b.status} � {new Date(b.created_at).toLocaleString()} �
                      review revision {b.revision}
                    </p>
                  </div>
                  <button onClick={() => setComparison(b.id)}>
                    Open comparison
                  </button>
                </article>
              ))}
            </details>
          )}
          {academicApiConfigured && (
            <AcceptedEvents
              userId={userId}
              semester={semester}
              onSource={(id) => {
                const source = sources.data?.find(
                  (s) => s.id === id && s.status === "ready",
                );
                if (source) setReviewing(source);
              }}
            />
          )}
          {message && (
            <p role="status" className="tt-notice">
              {message}
            </p>
          )}
        </div>
      )}
      {revising && (
        <ReimportUpload
          source={revising}
          familyRevision={
            revisions.data?.families.find(
              (f) => f.current_source_id === revising.id,
            )?.revision ?? 0
          }
          onClose={() => setRevising(null)}
          onDone={(id, text) => {
            setRevising(null);
            setMessage(text);
            setComparison(id);
            refresh();
          }}
        />
      )}
      {comparison && (
        <CalendarComparison
          key={comparison}
          id={comparison}
          userId={userId}
          semester={semester}
          onClose={() => setComparison(null)}
          onSaved={refresh}
        />
      )}
      {reviewing && (
        <CalendarReview
          source={reviewing}
          userId={userId}
          onClose={() => setReviewing(null)}
          onSaved={refresh}
        />
      )}
      {deleting && (
        <DeleteSource
          source={deleting}
          onClose={() => setDeleting(null)}
          onDone={(text) => {
            if (view?.source.id === deleting.id) setView(null);
            setMessage(text);
            setDeleting(null);
            refresh();
          }}
        />
      )}
      {view && (
        <SourceView
          source={view.source}
          url={view.url}
          onClose={() => setView(null)}
        />
      )}
    </section>
  );
}
function DeleteSource({
  source,
  onClose,
  onDone,
}: {
  source: AcademicSource;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [snapshot, setSnapshot] = useState<Awaited<
    ReturnType<typeof academicApi.deletionPlan>
  > | null>(null);
  const plan = useQuery({
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryKey: [
      "academic",
      source.user_id,
      source.semester_id,
      source.id,
      "deletion-plan",
    ],
    queryFn: ({ signal }) => academicApi.deletionPlan(source.id, signal),
  });
  const [action, setAction] = useState<"keep" | "delete">("keep"),
    [shared, setShared] = useState(false);
  useEffect(() => {
    if (plan.data && !snapshot) setSnapshot(plan.data);
  }, [plan.data, snapshot]);
  const affected = snapshot?.events ?? [];
  const ref = useRef<HTMLDialogElement>(null),
    [busy, setBusy] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  async function remove(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      if (!snapshot) return;
      const result = await academicApi.remove(
        source.id,
        snapshot.source_revision,
        {
          event_action: action,
          event_revisions: affected.map((e) => ({
            id: e.id,
            revision: e.revision,
          })),
          delete_shared_confirmed: shared,
        },
      );
      onDone(
        result.status === "deleted"
          ? "Original and staged import data deleted. Extracted text was erased; timetable classes were kept. " +
              (action === "keep"
                ? "Accepted academic events were retained with evidence tombstones."
                : "Selected academic events were deleted.")
          : "Deletion is pending an upload lease. Retry cleanup shortly; this source is hidden.",
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : "Deletion failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="tt-dialog"
      aria-labelledby="delete-source-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form onSubmit={remove}>
        <header>
          <h2 id="delete-source-title">Delete private source?</h2>
        </header>
        <div className="tt-source-body">
          <p>{source.original_filename}</p>
          <p>
            The original and unaccepted CSV staging will be erased. Imported
            timetable classes and their accepted history will remain. Extracted
            text, proposals and source quotations will be erased. Minimal
            provenance references and review audit metadata remain.
          </p>
          {plan.isLoading && <p role="status">Checking accepted events�</p>}
          {plan.error && (
            <p role="alert">
              {plan.error.message}
              <button type="button" onClick={() => void plan.refetch()}>
                Retry deletion preview
              </button>
            </p>
          )}
          {affected.length > 0 && (
            <div className="tt-notice">
              <h3>{affected.length} accepted events use this source</h3>
              {affected.map((e) => (
                <p key={e.id}>
                  {e.title} � {e.starts_on} � {e.supporting_sources} source(s) �
                  revision {e.revision}
                </p>
              ))}
              <label>
                Accepted event handling
                <select
                  value={action}
                  disabled={busy}
                  onChange={(e) => {
                    setAction(e.target.value as "keep" | "delete");
                    setConfirmed(false);
                    setShared(false);
                  }}
                >
                  <option value="keep">
                    Keep accepted events; erase original evidence
                  </option>
                  <option value="delete">
                    Delete these accepted events too
                  </option>
                </select>
              </label>
              <p>
                Keeping events preserves reviewed values, dates and minimal
                provenance. Their original quotes and extraction text are
                removed. University authenticity remains unverified.
              </p>
              {action === "delete" &&
                affected.some((e) => e.supporting_sources > 1) && (
                  <label className="tt-checkbox">
                    <input
                      type="checkbox"
                      checked={shared}
                      onChange={(e) => setShared(e.target.checked)}
                    />
                    Also delete shared events supported by other sources.
                  </label>
                )}
            </div>
          )}
          <label className="tt-checkbox">
            <input
              type="checkbox"
              required
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            Keep imported classes and delete this source and staging.
          </label>
          {error && (
            <p role="alert" className="tt-notice">
              {error}
              <br />
              Close and refresh sources to load the latest cleanup revision
              before retrying.
            </p>
          )}
        </div>
        <footer>
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            className="tt-danger"
            disabled={
              busy ||
              !confirmed ||
              !snapshot ||
              (action === "delete" &&
                affected.some((e) => e.supporting_sources > 1) &&
                !shared)
            }
          >
            {busy ? "Deleting…" : "Confirm source deletion"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
function SourceView({
  source,
  url,
  onClose,
}: {
  source: AcademicSource;
  url: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="tt-dialog tt-wide-dialog"
      aria-labelledby="source-view-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <div>
          <h2 id="source-view-title">{source.original_filename}</h2>
          <p>Private original · unverified</p>
        </div>
        <button onClick={onClose}>Close original</button>
      </header>
      <div className="tt-source-preview">
        {source.mime_type?.startsWith("image/") ? (
          <img
            src={url}
            alt={"Original uploaded source: " + source.original_filename}
          />
        ) : source.mime_type === "application/pdf" ? (
          <iframe
            sandbox=""
            referrerPolicy="no-referrer"
            src={url}
            title="Private PDF original"
          />
        ) : (
          <p>
            This unmodified CSV may contain spreadsheet formulas. Use Export CSV
            for a spreadsheet-safe timetable copy.
          </p>
        )}
        <p>
          PDF display depends on your browser. Use the private download if it
          cannot render here.
        </p>
        <a
          className="tt-file-link"
          href={url}
          download={source.original_filename ?? "source"}
        >
          Download original privately
        </a>
      </div>
    </dialog>
  );
}
