import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { addCalendarDays } from "@bunkbuddy/core";
import {
  eventCategorySchema,
  reviewRequestSchema,
  type AcademicSource,
  type EventDraft,
  type ReviewDecision,
  type AcademicEvent,
} from "@bunkbuddy/shared";
import { academicApi, downloadBlob } from "./academic-api";
type Detail = Awaited<ReturnType<typeof academicApi.extraction>>;
const normal = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const isExam = (d: EventDraft) => ["exam", "exam_period"].includes(d.category);
const sameDates = (a: EventDraft, b: EventDraft) =>
  a.category === b.category &&
  a.starts_on === b.starts_on &&
  a.ends_on_exclusive === b.ends_on_exclusive;
const exact = (a: EventDraft, b: AcademicEvent) =>
  sameDates(a, b) &&
  normal(a.title) === normal(b.title) &&
  a.start_time === b.start_time &&
  a.end_time === b.end_time &&
  normal(a.subject_label ?? "") === normal(b.subject_label ?? "");
function fresh(detail: Detail): Record<string, ReviewDecision> {
  return Object.fromEntries(
    detail.candidates
      .filter((c) => c.draft)
      .map((c) => [
        c.id,
        {
          candidate_id: c.id,
          expected_revision: c.revision,
          action: "keep",
          draft: c.draft!,
          evidence_reviewed: false,
          exam_date_confirmed: false,
          distinct_confirmed: false,
          target_event_id: null,
          expected_event_revision: null,
        },
      ]),
  );
}
export function CalendarReview({
  source,
  userId,
  onClose,
  onSaved,
}: {
  source: AcademicSource;
  userId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    cache = useQueryClient();
  const [selected, setSelected] = useState(""),
    [snapshot, setSnapshot] = useState<Detail | null>(null),
    [decisions, setDecisions] = useState<Record<string, ReviewDecision>>({});
  const [page, setPage] = useState(1),
    [seen, setSeen] = useState<Set<number>>(() => new Set()),
    [operation, setOperation] = useState(() => crypto.randomUUID()),
    [extractId, setExtractId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const prefix = ["academic", userId, source.semester_id];
  const runs = useQuery({
    queryKey: [...prefix, source.id, "runs"],
    queryFn: ({ signal }) => academicApi.runs(source.id, signal),
    refetchInterval: (q) =>
      q.state.data?.some((r) => r.status === "running") ? 1000 : false,
  });
  const id = selected || runs.data?.[0]?.id || "";
  const detail = useQuery({
    queryKey: [...prefix, source.id, id, "review"],
    queryFn: ({ signal }) => academicApi.extraction(id, signal),
    enabled: !!id,
    refetchInterval: (q) =>
      q.state.data?.run.status === "running" ? 1000 : false,
  });
  const catalog = useQuery({
    queryKey: [...prefix, "events"],
    queryFn: ({ signal }) => academicApi.events(source.semester_id, signal),
  });
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  useEffect(() => {
    if (
      detail.data &&
      ["completed", "partial"].includes(detail.data.run.status) &&
      (!snapshot || snapshot.run.id !== detail.data.run.id)
    ) {
      setSnapshot(detail.data);
      setDecisions(fresh(detail.data));
      setOperation(crypto.randomUUID());
    }
  }, [detail.data, snapshot]);
  const current = snapshot?.run.id === id ? snapshot : null;
  const retired = ["erased", "cancelled"].includes(
    detail.data?.run.status ?? "",
  );
  const stale =
    !!current &&
    !!detail.data &&
    detail.data.run.revision !== current.run.revision;
  const events = catalog.data?.events ?? [];
  const changed = Object.values(decisions).filter((d) => d.action !== "keep");
  const invalid = changed.some((d) => {
    if (!["accept", "merge"].includes(d.action)) return false;
    const matches = events.filter(
      (e) =>
        e.category === d.draft.category &&
        (sameDates(e, d.draft) || normal(e.title) === normal(d.draft.title)),
    );
    return (
      !d.draft.starts_on ||
      !d.draft.ends_on_exclusive ||
      d.draft.ends_on_exclusive <= d.draft.starts_on ||
      !d.evidence_reviewed ||
      (isExam(d.draft) && !d.exam_date_confirmed) ||
      (d.action === "merge" && !d.target_event_id) ||
      (d.action === "accept" &&
        matches.length > 0 &&
        (!d.distinct_confirmed || matches.some((e) => exact(d.draft, e))))
    );
  });
  function update(id: string, patch: Partial<ReviewDecision>) {
    setDecisions((rows) => ({ ...rows, [id]: { ...rows[id], ...patch } }));
    setOperation(crypto.randomUUID());
    setError("");
    setMessage("");
  }
  function field(id: string, key: keyof EventDraft, value: string | null) {
    const row = decisions[id];
    update(id, {
      draft: { ...row.draft, [key]: value },
      action: row.action === "keep" ? "defer" : row.action,
      evidence_reviewed: false,
      exam_date_confirmed: false,
      distinct_confirmed: false,
      target_event_id: null,
      expected_event_revision: null,
    });
  }
  async function start() {
    setBusy(true);
    setError("");
    try {
      const run = await academicApi.extract(
        source.id,
        source.revision,
        extractId,
      );
      setSelected(run.id);
      setSnapshot(null);
      setExtractId(crypto.randomUUID());
      await cache.invalidateQueries({ queryKey: [...prefix, source.id] });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Extraction failed.");
    } finally {
      setBusy(false);
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!current) return;
    setBusy(true);
    setError("");
    try {
      const body = reviewRequestSchema.parse({
        run_revision: current.run.revision,
        operation_id: operation,
        decisions: Object.values(decisions),
      });
      const result = await academicApi.review(id, body);
      setMessage(
        "Review saved: " +
          result.accepted +
          " accepted, " +
          result.merged +
          " merged, " +
          result.deferred +
          " deferred, " +
          result.rejected +
          " rejected.",
      );
      await cache.invalidateQueries({ queryKey: prefix });
      const latest = await academicApi.extraction(id);
      setSnapshot(latest);
      setDecisions(fresh(latest));
      setOperation(crypto.randomUUID());
      onSaved();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Review failed. Nothing was saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function reload() {
    setError("");
    const latest = await detail.refetch();
    if (latest.data) {
      setSnapshot(latest.data);
      setDecisions(fresh(latest.data));
      setOperation(crypto.randomUUID());
    }
  }
  const pages = detail.data?.run.pages.map((p) => p.page) ?? [1];
  return (
    <dialog
      ref={ref}
      className="tt-dialog tt-wide-dialog tt-review-dialog"
      aria-labelledby="calendar-review-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header>
        <div>
          <span className="tt-kicker">ACADEMIC CALENDAR · REVIEW FIRST</span>
          <h2 id="calendar-review-title">{source.original_filename}</h2>
          <p>
            Local extraction. Original source authenticity remains unverified.
            Nothing is published automatically.
          </p>
        </div>
        <button disabled={busy} onClick={onClose}>
          Close calendar review
        </button>
      </header>
      <div className="tt-review-controls">
        <label>
          Extraction run
          <select
            aria-label="Extraction run"
            value={id}
            disabled={busy || !runs.data?.length}
            onChange={(e) => {
              setSelected(e.target.value);
              setSnapshot(null);
              setDecisions({});
              setMessage("");
              setError("");
            }}
          >
            {!runs.data?.length && <option value="">No extraction yet</option>}
            {runs.data?.map((r) => (
              <option key={r.id} value={r.id}>
                {new Date(r.started_at).toLocaleString() + " · " + r.status}
              </option>
            ))}
          </select>
        </label>
        <button
          className="tt-primary"
          disabled={busy || runs.data?.some((r) => r.status === "running")}
          onClick={() => void start()}
        >
          {busy ? "Working…" : "Extract academic events"}
        </button>
        {detail.data && (
          <p role="status">
            Status: {detail.data.run.status} · {detail.data.run.candidate_count}{" "}
            candidates · {detail.data.run.provider_id}
          </p>
        )}
      </div>
      {(error || detail.error || runs.error) && (
        <p role="alert" className="tt-notice tt-error">
          {error || detail.error?.message || runs.error?.message} Your draft is
          preserved. Reload explicitly before retrying stale changes.
          <button disabled={busy} onClick={() => void reload()}>
            Reload latest review (discard draft)
          </button>
        </p>
      )}
      {stale && (
        <p className="tt-notice">
          Newer decisions are saved elsewhere. Your draft has been kept.
          <button disabled={busy} onClick={() => void reload()}>
            Replace draft with latest review
          </button>
        </p>
      )}
      {message && (
        <p role="status" className="tt-notice">
          {message}
        </p>
      )}
      {!!detail.data?.run.errors.length && (
        <p className="tt-notice">
          Extraction issues:{" "}
          {detail.data.run.errors.join(", ").replaceAll("_", " ")}. Partial
          output is not a complete calendar.
        </p>
      )}
      {retired ? (
        <p className="tt-empty">
          This extraction was retired. Its original text and candidate payloads
          are no longer reviewable.
        </p>
      ) : (
        <div className="tt-review-layout">
          <section className="tt-original-panel">
            <PrivatePage
              source={source}
              page={page}
              pages={pages.length ? pages : [1]}
              onPage={setPage}
              onInspected={(n) => setSeen((s) => new Set([...s, n]))}
            />
          </section>
          <form
            id="calendar-review-form"
            onSubmit={save}
            className="tt-review-candidates"
          >
            {!current && (
              <div className="tt-empty">
                <h3>
                  {detail.data?.run.status === "running"
                    ? "Extracting private source…"
                    : "Start an extraction to find candidate events."}
                </h3>
                <p>
                  Dates and evidence must be reviewed before anything enters
                  your accepted calendar.
                </p>
              </div>
            )}
            {current?.candidates
              .filter((c) => c.draft)
              .map((candidate) => {
                const row = decisions[candidate.id];
                if (!row) return null;
                const d = row.draft,
                  locked = ["accepted", "merged", "erased"].includes(
                    candidate.status,
                  );
                const matches = events.filter(
                  (e) =>
                    e.category === d.category &&
                    (sameDates(e, d) || normal(e.title) === normal(d.title)),
                );
                const exactDuplicate = matches.some((e) => exact(d, e));
                return (
                  <article className="tt-candidate" key={candidate.id}>
                    <div className="tt-candidate-heading">
                      <span className="tt-kicker">
                        {candidate.status} · PAGE {candidate.page_number} / LINE{" "}
                        {candidate.line_number}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPage(candidate.page_number)}
                      >
                        Inspect page {candidate.page_number}
                      </button>
                    </div>
                    <blockquote>{candidate.evidence_quote}</blockquote>
                    <p className="tt-evidence-note">
                      {candidate.method === "ocr"
                        ? "OCR recognition " +
                          Math.round((candidate.confidence ?? 0) * 100) +
                          "% (not a date guarantee)"
                        : "Digital text · confidence not scored"}
                    </p>
                    {!!candidate.uncertainty.length && (
                      <p className="tt-notice">
                        Extraction flags:{" "}
                        {candidate.uncertainty.join(", ").replaceAll("_", " ")}.
                      </p>
                    )}
                    <div className="tt-form-grid tt-candidate-fields">
                      <label>
                        Event title
                        <input
                          aria-label={"Event title " + candidate.id}
                          required
                          maxLength={300}
                          disabled={busy || locked}
                          value={d.title}
                          onChange={(e) =>
                            field(candidate.id, "title", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Category
                        <select
                          aria-label={"Category " + candidate.id}
                          value={d.category}
                          disabled={busy || locked}
                          onChange={(e) =>
                            field(candidate.id, "category", e.target.value)
                          }
                        >
                          {eventCategorySchema.options.map((value) => (
                            <option key={value} value={value}>
                              {value.replaceAll("_", " ")}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        First date
                        <input
                          aria-label={"First date " + candidate.id}
                          type="date"
                          disabled={busy || locked}
                          value={d.starts_on ?? ""}
                          onChange={(e) =>
                            field(
                              candidate.id,
                              "starts_on",
                              e.target.value || null,
                            )
                          }
                        />
                      </label>
                      <label>
                        Last date (inclusive)
                        <input
                          aria-label={"Last date " + candidate.id}
                          type="date"
                          disabled={busy || locked}
                          value={
                            d.ends_on_exclusive
                              ? addCalendarDays(d.ends_on_exclusive, -1)
                              : ""
                          }
                          onChange={(e) =>
                            field(
                              candidate.id,
                              "ends_on_exclusive",
                              e.target.value
                                ? addCalendarDays(e.target.value, 1)
                                : null,
                            )
                          }
                        />
                      </label>
                      {(
                        [
                          "start_time",
                          "end_time",
                          "venue",
                          "subject_label",
                          "exam_type",
                        ] as const
                      ).map((key) => (
                        <label key={key}>
                          {key.replaceAll("_", " ")}
                          <input
                            aria-label={key + " " + candidate.id}
                            type={key.includes("time") ? "time" : "text"}
                            disabled={busy || locked}
                            value={d[key] ?? ""}
                            placeholder="Not provided"
                            onChange={(e) =>
                              field(candidate.id, key, e.target.value || null)
                            }
                          />
                        </label>
                      ))}
                      <label className="tt-full-field">
                        Description
                        <textarea
                          aria-label={"Description " + candidate.id}
                          rows={2}
                          maxLength={4000}
                          disabled={busy || locked}
                          value={d.description}
                          onChange={(e) =>
                            field(candidate.id, "description", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    {!locked && (
                      <>
                        <label>
                          Decision
                          <select
                            aria-label={"Decision " + candidate.id}
                            value={row.action}
                            disabled={busy}
                            onChange={(e) =>
                              update(candidate.id, {
                                action: e.target
                                  .value as ReviewDecision["action"],
                                target_event_id: null,
                                expected_event_revision: null,
                                exam_date_confirmed: false,
                              })
                            }
                          >
                            <option value="keep">Leave unchanged</option>
                            <option value="accept">
                              Accept reviewed event
                            </option>
                            <option value="defer">
                              Defer / save correction
                            </option>
                            <option value="reject">Reject candidate</option>
                            <option value="merge">
                              Merge into accepted event
                            </option>
                          </select>
                        </label>
                        {row.action === "merge" && (
                          <>
                            <label>
                              Merge target
                              <select
                                aria-label={"Merge target " + candidate.id}
                                disabled={busy}
                                value={row.target_event_id ?? ""}
                                onChange={(e) => {
                                  const target = events.find(
                                    (v) => v.id === e.target.value,
                                  );
                                  update(candidate.id, {
                                    target_event_id: target?.id ?? null,
                                    expected_event_revision:
                                      target?.revision ?? null,
                                    exam_date_confirmed: false,
                                  });
                                }}
                              >
                                <option value="">Choose matching event</option>
                                {events.map((e) => (
                                  <option
                                    key={e.id}
                                    value={e.id}
                                    disabled={!sameDates(e, d)}
                                  >
                                    {e.title +
                                      " · " +
                                      e.starts_on +
                                      " · r" +
                                      e.revision}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <p>
                              Category and dates must match. Merging adds
                              evidence and preserves the target's accepted
                              values.
                            </p>
                          </>
                        )}
                        {row.action === "accept" && matches.length > 0 && (
                          <div className="tt-notice">
                            <strong>
                              Possible duplicate or conflicting date
                            </strong>
                            {matches.map((e) => (
                              <p key={e.id}>
                                {e.title} · {e.starts_on} · revision{" "}
                                {e.revision}
                              </p>
                            ))}
                            {exactDuplicate ? (
                              <p>
                                Exact duplicate: choose Merge or leave this
                                candidate unchanged.
                              </p>
                            ) : (
                              <label className="tt-checkbox">
                                <input
                                  type="checkbox"
                                  disabled={busy}
                                  checked={row.distinct_confirmed}
                                  onChange={(e) =>
                                    update(candidate.id, {
                                      distinct_confirmed: e.target.checked,
                                    })
                                  }
                                />
                                Keep as a distinct event after reviewing these
                                matches.
                              </label>
                            )}
                          </div>
                        )}
                        {["accept", "merge"].includes(row.action) && (
                          <div className="tt-review-confirmations">
                            <label className="tt-checkbox">
                              <input
                                type="checkbox"
                                aria-label={"Evidence reviewed " + candidate.id}
                                disabled={
                                  !seen.has(candidate.page_number) || busy
                                }
                                checked={row.evidence_reviewed}
                                onChange={(e) =>
                                  update(candidate.id, {
                                    evidence_reviewed: e.target.checked,
                                  })
                                }
                              />
                              I inspected the original page and reviewed this
                              event's evidence and corrections.
                            </label>
                            {!seen.has(candidate.page_number) && (
                              <p>
                                Load the original page before confirming
                                evidence review.
                              </p>
                            )}
                            {isExam(d) && (
                              <label className="tt-checkbox">
                                <input
                                  type="checkbox"
                                  aria-label={
                                    "Exam date confirmed " + candidate.id
                                  }
                                  disabled={
                                    busy || !d.starts_on || !d.ends_on_exclusive
                                  }
                                  checked={row.exam_date_confirmed}
                                  onChange={(e) =>
                                    update(candidate.id, {
                                      exam_date_confirmed: e.target.checked,
                                    })
                                  }
                                />
                                I explicitly confirm the displayed exam
                                date/range. This is my review, not university
                                verification.
                              </label>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </article>
                );
              })}
          </form>
        </div>
      )}
      <footer>
        <p>
          {changed.length} decisions selected. Timetable and attendance stay
          unchanged.
        </p>
        <button disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          form="calendar-review-form"
          className="tt-primary"
          disabled={busy || !changed.length || invalid || stale || retired}
        >
          Save reviewed decisions
        </button>
      </footer>
    </dialog>
  );
}
export function PrivatePage({
  source,
  page,
  pages,
  onPage,
  onInspected,
}: {
  source: AcademicSource;
  page: number;
  pages: number[];
  onPage: (n: number) => void;
  onInspected?: (n: number) => void;
}) {
  const [image, setImage] = useState<{ url: string; page: number } | null>(
      null,
    ),
    [error, setError] = useState(""),
    [zoom, setZoom] = useState(100),
    [attempt, setAttempt] = useState(0),
    [downloaded, setDownloaded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    setImage(null);
    setError("");
    setDownloaded(false);
    void academicApi
      .page(source.id, page, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setImage({ url, page });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "Page preview unavailable. Download the private original to inspect it; do not accept without reviewing evidence.",
          );
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [source.id, page, attempt]);
  return (
    <>
      <div className="tt-actions">
        <label>
          Original page
          <select
            aria-label="Original page"
            value={page}
            onChange={(e) => onPage(Number(e.target.value))}
          >
            {[...new Set([page, ...pages])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  Page {n}
                </option>
              ))}
          </select>
        </label>
        <label>
          Zoom
          <select
            aria-label="Page zoom"
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          >
            {[100, 150, 200, 250].map((n) => (
              <option key={n} value={n}>
                {n}%
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="tt-evidence-note">
        Rendered original for review · private · authenticity unverified.
      </p>
      {error ? (
        <p role="status" className="tt-notice">
          {error}
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            Retry page preview
          </button>
        </p>
      ) : image ? (
        <div className="tt-page-image">
          <img
            src={image.url}
            style={{ width: zoom + "%" }}
            alt={"Original source page " + image.page}
            onLoad={() => onInspected?.(image.page)}
          />
        </div>
      ) : (
        <p role="status">Rendering private page…</p>
      )}
      <button
        type="button"
        onClick={async () => {
          try {
            downloadBlob(
              await academicApi.view(source.id),
              source.original_filename ?? "source",
            );
            setDownloaded(true);
          } catch {
            setError("Original download unavailable.");
          }
        }}
      >
        Download private original
      </button>
      {downloaded && error && onInspected && (
        <label className="tt-checkbox">
          <input
            type="checkbox"
            onChange={(e) => {
              if (e.target.checked) onInspected(page);
            }}
          />
          I inspected page {page} in the downloaded private original.
        </label>
      )}
    </>
  );
}
import "./calendar-review.css";
