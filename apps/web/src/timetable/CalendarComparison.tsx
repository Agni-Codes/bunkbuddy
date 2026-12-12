import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { addCalendarDays } from "@bunkbuddy/core";
import {
  initialChangeDecision,
  eventCategorySchema,
  eventDraftSchema,
  eventDraft,
  type ChangeDecision,
  type EventDraft,
  type AcademicEvent,
  type CalendarChange,
} from "@bunkbuddy/shared";
import { academicApi } from "./academic-api";
import { PrivatePage } from "./CalendarReview";
import "./calendar-comparison.css";
type Detail = Awaited<ReturnType<typeof academicApi.reimport>>;
const isExam = (e: EventDraft | null | undefined) =>
  !!e && ["exam", "exam_period"].includes(e.category);
const comparable = (e: AcademicEvent) =>
  e.title +
  " · " +
  e.starts_on +
  " · " +
  e.category.replaceAll("_", " ") +
  " · r" +
  e.revision +
  (e.calendar_status === "withdrawn" ? " · withdrawn" : "");
function initial(d: Detail) {
  return Object.fromEntries(
    d.changes.map((row) => [
      row.id,
      row.decision ?? initialChangeDecision(row),
    ]),
  );
}
export function CalendarComparison({
  id,
  userId,
  semester,
  onClose,
  onSaved,
}: {
  id: string;
  userId: string;
  semester: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [mobileView, setMobileView] = useState<"changes" | "original">(
    "changes",
  );
  const dialog = useRef<HTMLDialogElement>(null),
    cache = useQueryClient(),
    key = ["academic", userId, semester, id, "comparison"];
  const detail = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => academicApi.reimport(id, signal),
    refetchInterval: (q) =>
      q.state.data?.context.batch.status === "extracting" ? 1000 : false,
  });
  const history = useQuery({
    queryKey: ["academic", userId, semester, "event-history"],
    queryFn: ({ signal }) => academicApi.history(semester, signal),
  });
  const [snapshot, setSnapshot] = useState<Detail | null>(null),
    [decisions, setDecisions] = useState<Record<string, ChangeDecision>>({});
  const [operation, setOperation] = useState(() => crypto.randomUUID()),
    [extractOperation, setExtractOperation] = useState(() =>
      crypto.randomUUID(),
    );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1),
    [original, setOriginal] = useState<"revised" | "previous">("revised"),
    [seen, setSeen] = useState<Set<string>>(() => new Set()),
    [discard, setDiscard] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  useEffect(() => {
    if (
      detail.data &&
      !snapshot &&
      detail.data.context.batch.staged_signature
    ) {
      setSnapshot(detail.data);
      setDecisions(initial(detail.data));
    }
  }, [detail.data, snapshot]);
  const live = detail.data,
    ctx = live?.context,
    batch = ctx?.batch,
    current = snapshot?.context.batch.id === id ? snapshot : null;
  const retired =
    !!ctx &&
    (ctx.source.status !== "ready" ||
      ctx.previous_source.status !== "ready" ||
      batch?.status === "cancelled");
  const stale =
    !!current &&
    !!live &&
    live.context.batch.status !== "applied" &&
    (current.context.batch.revision !== live.context.batch.revision ||
      current.context.signature !== live.context.signature ||
      live.context.batch.staged_signature !== live.context.signature);
  const readOnly = busy || retired || batch?.status === "applied";
  useEffect(() => {
    if (retired) {
      setSnapshot(null);
      setDecisions({});
      setSeen(new Set());
    }
  }, [retired]);
  function install(data: Detail) {
    cache.setQueryData(key, data);
    setSnapshot(data.context.batch.staged_signature ? data : null);
    setDecisions(initial(data));
    setOperation(crypto.randomUUID());
    setDiscard(false);
  }
  function update(row: CalendarChange, patch: Partial<ChangeDecision>) {
    setDecisions((old) => ({ ...old, [row.id]: { ...old[row.id], ...patch } }));
    setOperation(crypto.randomUUID());
    setError("");
    setMessage("");
  }
  function field(
    row: CalendarChange,
    key: keyof EventDraft,
    value: string | null,
  ) {
    const d = decisions[row.id];
    update(row, {
      draft: { ...d.draft!, [key]: value },
      evidence_reviewed: false,
      exam_date_confirmed: false,
      removal_confirmed: false,
      shared_event_confirmed: false,
      distinct_confirmed: false,
      match_confirmed: false,
    });
  }
  async function action(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "No accepted changes were saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function extract() {
    if (!batch) return;
    await action(async () => {
      await academicApi.revisedExtract(
        id,
        batch.revision,
        extractOperation,
        discard,
      );
      setExtractOperation(crypto.randomUUID());
      setSnapshot(null);
      setDecisions({});
      await detail.refetch();
    });
  }
  async function compare() {
    if (!batch) return;
    await action(async () => {
      install(
        await academicApi.compare(id, batch.revision, !!batch.staged_signature),
      );
      setMessage(
        "Comparison prepared. Every row starts deferred; accepted events are unchanged.",
      );
    });
  }
  async function reload() {
    await action(async () => {
      install(await academicApi.reimport(id));
      setMessage("Latest saved review loaded.");
    });
  }
  async function save(apply: boolean) {
    if (!current) return;
    await action(async () => {
      const result = await academicApi.revisedReview(id, {
        revision: current.context.batch.revision,
        operation_id: operation,
        apply,
        decisions: current.changes.map((row) => ({
          change_id: row.id,
          expected_revision: row.revision,
          decision: decisions[row.id],
        })),
      });
      install(await academicApi.reimport(id));
      await cache.invalidateQueries({
        queryKey: ["academic", userId, semester],
      });
      onSaved();
      setMessage(
        apply
          ? "Calendar revision applied atomically: " +
              result.added +
              " added, " +
              result.changed +
              " updated, " +
              result.withdrawn +
              " withdrawn, " +
              result.retained +
              " retained, " +
              result.merged +
              " merged."
          : "Review draft saved. Accepted events are unchanged.",
      );
    });
  }
  const catalog = current?.context.catalog ?? [],
    baseline = current?.context.baseline ?? [];
  const all = current?.changes ?? [],
    counts = Object.fromEntries(
      [
        "added",
        "changed",
        "removed",
        "unchanged",
        "ambiguous",
        "duplicate",
      ].map((kind) => [kind, all.filter((row) => row.kind === kind).length]),
    );
  const invalid = all.some((row) => {
    const d = decisions[row.id];
    if (!d || d.action === "defer") return true;
    if (d.action === "reject") return false;
    const target = catalog.find((e) => e.id === d.target_event_id),
      exam =
        ((d.action === "merge" ||
          d.resolution === "add" ||
          d.resolution === "update") &&
          isExam(d.draft)) ||
        (d.action === "accept" &&
          ["update", "remove"].includes(d.resolution) &&
          isExam(target));
    return (
      (d.action === "accept" &&
        ["update", "remove"].includes(d.resolution) &&
        (baseline.find((b) => b.event.id === target?.id)?.shared_event ??
          false) &&
        !d.shared_event_confirmed) ||
      !d.evidence_reviewed ||
      (exam && !d.exam_date_confirmed) ||
      ((d.action === "merge" || d.resolution !== "add") && !target) ||
      ((d.action === "merge" || ["add", "update"].includes(d.resolution)) &&
        (!d.draft ||
          !eventDraftSchema.safeParse(d.draft).success ||
          !d.draft.starts_on ||
          !d.draft.ends_on_exclusive ||
          d.draft.ends_on_exclusive <= d.draft.starts_on)) ||
      (d.resolution === "remove" &&
        d.action === "accept" &&
        !d.removal_confirmed) ||
      (!!target &&
        (row.event_id !== target.id ||
          ["ambiguous", "duplicate"].includes(row.kind)) &&
        !d.match_confirmed)
    );
  });
  const source = original === "revised" ? ctx?.source : ctx?.previous_source;
  const originalPages =
    original === "revised" ? (ctx?.run?.pages.map((p) => p.page) ?? [1]) : [1];
  return (
    <dialog
      ref={dialog}
      className="tt-dialog tt-wide-dialog tt-review-dialog tt-comparison"
      data-mobile-view={mobileView}
      aria-labelledby="calendar-comparison-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header>
        <div>
          <span className="tt-kicker">
            ACADEMIC CALENDAR · VERSION COMPARISON
          </span>
          <h2 id="calendar-comparison-title">Review calendar changes</h2>
          <p>
            {ctx?.previous_source.original_filename ?? "Previous version"} →{" "}
            {ctx?.source.original_filename ?? "Revised version"} · source
            authenticity unverified
          </p>
        </div>
        <button onClick={onClose} disabled={busy}>
          Close change review
        </button>
      </header>
      <div className="tt-review-controls">
        <div>
          <span className="tt-kicker">
            1 · EXTRACT &nbsp; 2 · COMPARE &nbsp; 3 · REVIEW & APPLY
          </span>
          <p role="status">
            Import status: {batch?.status ?? "loading"}
            {ctx?.run ? " · extraction " + ctx.run.status : ""}
          </p>
        </div>
        <button
          disabled={
            busy ||
            retired ||
            batch?.status === "applied" ||
            batch?.status === "extracting" ||
            !ctx
          }
          onClick={() => void extract()}
        >
          {ctx?.run ? "Re-extract revised source" : "Extract revised source"}
        </button>
        <button
          disabled={
            busy ||
            retired ||
            !["completed", "partial"].includes(ctx?.run?.status ?? "") ||
            batch?.status === "applied" ||
            (!!batch?.staged_signature && !discard)
          }
          onClick={() => void compare()}
        >
          {batch?.staged_signature ? "Rebuild comparison" : "Build comparison"}
        </button>
        {batch?.staged_signature && batch.status !== "applied" && (
          <label className="tt-checkbox">
            <input
              type="checkbox"
              checked={discard}
              disabled={busy}
              onChange={(e) => setDiscard(e.target.checked)}
            />
            Discard the saved comparison and its drafts before rebuilding or
            re-extracting.
          </label>
        )}
      </div>
      {(error || detail.error || stale) && (
        <div role="alert" className="tt-notice">
          <p>
            {error ||
              detail.error?.message ||
              "Newer calendar data exists. Your local draft is preserved. Reload or explicitly rebuild; nothing is silently rebased."}
          </p>
          <button disabled={busy} onClick={() => void reload()}>
            Reload saved review (discard local draft)
          </button>
        </div>
      )}
      {message && (
        <p role="status" className="tt-notice">
          {message}
        </p>
      )}
      {!!batch?.errors.length && (
        <p className="tt-notice">
          Extraction issues: {batch.errors.join(", ").replaceAll("_", " ")}.
          Missing events in partial results are not confirmed cancellations.
        </p>
      )}
      <div
        className="tt-mobile-review-tabs"
        role="group"
        aria-label="Comparison pane"
      >
        <button
          aria-pressed={mobileView === "original"}
          onClick={() => setMobileView("original")}
        >
          Original
        </button>
        <button
          aria-pressed={mobileView === "changes"}
          onClick={() => setMobileView("changes")}
        >
          Changes
        </button>
      </div>
      {retired ? (
        <div className="tt-empty">
          <h3>Source retired</h3>
          <p>
            This comparison is unavailable for changes. Original extraction and
            review payloads were erased; retained accepted history remains
            below.
          </p>
        </div>
      ) : (
        <div className="tt-review-layout">
          <section className="tt-original-panel">
            <label>
              Original version
              <select
                value={original}
                onChange={(e) => {
                  setOriginal(e.target.value as "revised" | "previous");
                  setPage(1);
                }}
              >
                <option value="revised">Revised document</option>
                <option value="previous">Previous document</option>
              </select>
            </label>
            {source && (
              <PrivatePage
                key={source.id}
                source={source}
                page={page}
                pages={originalPages.length ? originalPages : [1]}
                onPage={setPage}
                onInspected={(n) =>
                  setSeen((s) => new Set([...s, source.id + ":" + n]))
                }
              />
            )}
          </section>
          <section
            className="tt-review-candidates"
            aria-label="Proposed calendar changes"
          >
            {!current ? (
              <div className="tt-empty">
                <h3>
                  {batch?.status === "extracting"
                    ? "Extracting the revised original…"
                    : "Prepare a comparison"}
                </h3>
                <p>
                  Extract the revised source, then build a comparison against
                  accepted events and the previous document proposals.
                </p>
              </div>
            ) : (
              <>
                <div className="tt-comparison-summary">
                  {Object.entries(counts).map(([kind, count]) => (
                    <span key={kind}>
                      {count} {kind}
                    </span>
                  ))}
                </div>
                <label>
                  Show changes
                  <select
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="all">All proposed changes</option>
                    {Object.keys(counts).map((kind) => (
                      <option key={kind} value={kind}>
                        {kind} ({counts[kind]})
                      </option>
                    ))}
                  </select>
                </label>
                {all.length === 0 && (
                  <p>
                    No candidate or accepted events were found. Applying this
                    explicitly reviewed empty comparison changes only the
                    source-version head.
                  </p>
                )}
                {all
                  .filter((row) => filter === "all" || filter === row.kind)
                  .map((row) => {
                    const d = decisions[row.id];
                    if (!d) return null;
                    const target =
                      catalog.find((e) => e.id === d.target_event_id) ??
                      row.before_event;
                    const needsTarget =
                        d.action === "merge" || d.resolution !== "add",
                      mutating =
                        d.action !== "merge" &&
                        ["add", "update"].includes(d.resolution);
                    const exam =
                      (d.action === "merge" && isExam(d.draft)) ||
                      (d.action === "accept" &&
                        ((["add", "update"].includes(d.resolution) &&
                          isExam(d.draft)) ||
                          (["update", "remove"].includes(d.resolution) &&
                            isExam(target))));
                    const pageNumber = row.page_number ?? 1,
                      inspected =
                        !!ctx && seen.has(ctx.source.id + ":" + pageNumber);
                    const familyIds = new Set(baseline.map((b) => b.event.id));
                    return (
                      <article
                        className="tt-candidate tt-change"
                        key={row.id}
                        data-change-kind={row.kind}
                      >
                        <div className="tt-candidate-heading">
                          <span className="tt-kicker">
                            {row.kind} · {row.reason.replaceAll("_", " ")}
                          </span>
                          <button
                            onClick={() => {
                              setOriginal("revised");
                              setPage(pageNumber);
                            }}
                          >
                            Inspect revised page {pageNumber}
                          </button>
                        </div>
                        {row.evidence_quote ? (
                          <>
                            <blockquote>{row.evidence_quote}</blockquote>
                            <p className="tt-evidence-note">
                              Revised original · page {row.page_number},
                              extracted line {row.line_number}
                            </p>
                          </>
                        ) : (
                          <p className="tt-notice">
                            This event was not detected. That alone does not
                            prove it was cancelled or withdrawn.
                          </p>
                        )}
                        {!!row.flags.length && (
                          <p className="tt-notice">
                            Review flags:{" "}
                            {row.flags.join(", ").replaceAll("_", " ")}.
                          </p>
                        )}
                        {!!row.changed_fields.length && (
                          <p className="tt-evidence-note">
                            Document fields changed:{" "}
                            {row.changed_fields.join(", ").replaceAll("_", " ")}
                            .
                          </p>
                        )}
                        <div className="tt-before-after">
                          <div>
                            <span className="tt-kicker">
                              CURRENT ACCEPTED VALUES
                            </span>
                            {target ? (
                              <EventValues event={target} />
                            ) : (
                              <p>
                                No confirmed match. Select a target explicitly
                                when needed.
                              </p>
                            )}
                          </div>
                          <div>
                            <span className="tt-kicker">
                              REVISED SOURCE PROPOSAL
                            </span>
                            {row.proposed ? (
                              <EventValues event={row.proposed} />
                            ) : (
                              <p>No proposal found in revised extraction.</p>
                            )}
                          </div>
                        </div>
                        <label>
                          Change decision
                          <select
                            aria-label={"Change decision " + row.ordinal}
                            disabled={readOnly}
                            value={d.action}
                            onChange={(e) =>
                              update(row, {
                                action: e.target
                                  .value as ChangeDecision["action"],
                                exam_date_confirmed: false,
                                removal_confirmed: false,
                                shared_event_confirmed: false,
                              })
                            }
                          >
                            <option value="defer">
                              Defer — keep for later review
                            </option>
                            <option value="reject">
                              Reject proposed change
                            </option>
                            <option value="accept">
                              Accept with the resolution below
                            </option>
                            <option value="merge" disabled={!row.candidate_id}>
                              Merge evidence into an accepted event
                            </option>
                          </select>
                        </label>
                        {d.action === "accept" && (
                          <label>
                            Resolution
                            <select
                              aria-label={"Resolution " + row.ordinal}
                              disabled={readOnly}
                              value={d.resolution}
                              onChange={(e) => {
                                const resolution = e.target
                                  .value as ChangeDecision["resolution"];
                                update(row, {
                                  resolution,
                                  draft:
                                    resolution === "retain" && target
                                      ? eventDraft(target)
                                      : (row.proposed ?? d.draft),
                                  evidence_reviewed: false,
                                  exam_date_confirmed: false,
                                  removal_confirmed: false,
                                  distinct_confirmed: false,
                                });
                              }}
                            >
                              <option
                                value="add"
                                disabled={!!row.event_id || !row.candidate_id}
                              >
                                Add a distinct new event
                              </option>
                              <option
                                value="update"
                                disabled={!row.candidate_id}
                              >
                                Update / restore the matched event, keeping its
                                ID
                              </option>
                              <option value="retain">
                                Keep my accepted values and attach reviewed
                                evidence
                              </option>
                              <option
                                value="remove"
                                disabled={row.kind !== "removed"}
                              >
                                Withdraw from active calendar, retaining history
                              </option>
                            </select>
                          </label>
                        )}
                        {["accept", "merge"].includes(d.action) &&
                          needsTarget && (
                            <label>
                              Matched accepted event
                              <select
                                aria-label={"Matched event " + row.ordinal}
                                disabled={readOnly}
                                value={d.target_event_id ?? ""}
                                onChange={(e) => {
                                  const selected = catalog.find(
                                    (v) => v.id === e.target.value,
                                  );
                                  update(row, {
                                    target_event_id: selected?.id ?? null,
                                    expected_event_revision:
                                      selected?.revision ?? null,
                                    match_confirmed: false,
                                    shared_event_confirmed: false,
                                    exam_date_confirmed: false,
                                    removal_confirmed: false,
                                    draft:
                                      d.resolution === "retain" && selected
                                        ? eventDraft(selected)
                                        : d.draft,
                                  });
                                }}
                              >
                                <option value="">
                                  Choose an existing event
                                </option>
                                {catalog
                                  .filter((e) =>
                                    d.action === "merge"
                                      ? e.calendar_status === "active"
                                      : familyIds.has(e.id),
                                  )
                                  .map((e) => (
                                    <option key={e.id} value={e.id}>
                                      {comparable(e)}
                                    </option>
                                  ))}
                              </select>
                            </label>
                          )}
                        {["ambiguous", "duplicate"].includes(row.kind) && (
                          <p className="tt-notice">
                            Identity is uncertain. A manual match must be
                            confirmed. If you match a not-detected event, reject
                            its separate removal proposal.
                          </p>
                        )}
                        {["accept", "merge"].includes(d.action) &&
                          d.draft &&
                          mutating && (
                            <div className="tt-form-grid tt-candidate-fields">
                              <label>
                                Reviewed event title
                                <input
                                  aria-label={"Reviewed title " + row.ordinal}
                                  maxLength={300}
                                  disabled={readOnly}
                                  value={d.draft.title}
                                  onChange={(e) =>
                                    field(row, "title", e.target.value)
                                  }
                                />
                              </label>
                              <label>
                                Reviewed category
                                <select
                                  aria-label={
                                    "Reviewed category " + row.ordinal
                                  }
                                  disabled={readOnly}
                                  value={d.draft.category}
                                  onChange={(e) =>
                                    field(row, "category", e.target.value)
                                  }
                                >
                                  {eventCategorySchema.options.map((c) => (
                                    <option value={c} key={c}>
                                      {c.replaceAll("_", " ")}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label>
                                Reviewed first date
                                <input
                                  aria-label={
                                    "Reviewed first date " + row.ordinal
                                  }
                                  type="date"
                                  disabled={readOnly}
                                  value={d.draft.starts_on ?? ""}
                                  onChange={(e) =>
                                    field(
                                      row,
                                      "starts_on",
                                      e.target.value || null,
                                    )
                                  }
                                />
                              </label>
                              <label>
                                Reviewed last date (inclusive)
                                <input
                                  aria-label={
                                    "Reviewed last date " + row.ordinal
                                  }
                                  type="date"
                                  disabled={readOnly}
                                  value={
                                    d.draft.ends_on_exclusive
                                      ? addCalendarDays(
                                          d.draft.ends_on_exclusive,
                                          -1,
                                        )
                                      : ""
                                  }
                                  onChange={(e) =>
                                    field(
                                      row,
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
                              ).map((k) => (
                                <label key={k}>
                                  {k.replaceAll("_", " ")}
                                  <input
                                    aria-label={k + " change " + row.ordinal}
                                    disabled={readOnly}
                                    type={k.includes("time") ? "time" : "text"}
                                    value={d.draft![k] ?? ""}
                                    placeholder="Not provided"
                                    onChange={(e) =>
                                      field(row, k, e.target.value || null)
                                    }
                                  />
                                </label>
                              ))}
                              <label className="tt-full-field">
                                Reviewed description
                                <textarea
                                  aria-label={
                                    "Reviewed description " + row.ordinal
                                  }
                                  disabled={readOnly}
                                  rows={2}
                                  maxLength={4000}
                                  value={d.draft.description}
                                  onChange={(e) =>
                                    field(row, "description", e.target.value)
                                  }
                                />
                              </label>
                            </div>
                          )}
                        {["accept", "merge"].includes(d.action) && (
                          <div className="tt-review-confirmations">
                            {d.resolution === "retain" &&
                              d.action === "accept" && (
                                <p>
                                  Accepted values and any manual corrections are
                                  retained. The revised proposal does not
                                  overwrite them.
                                </p>
                              )}
                            <label className="tt-checkbox">
                              <input
                                aria-label={
                                  "Revised evidence reviewed " + row.ordinal
                                }
                                type="checkbox"
                                disabled={readOnly || !inspected}
                                checked={d.evidence_reviewed}
                                onChange={(e) =>
                                  update(row, {
                                    evidence_reviewed: e.target.checked,
                                  })
                                }
                              />
                              I inspected the revised source and reviewed this
                              proposed change.
                            </label>
                            {!!target &&
                              (row.event_id !== target.id ||
                                ["ambiguous", "duplicate"].includes(
                                  row.kind,
                                )) && (
                                <label className="tt-checkbox">
                                  <input
                                    aria-label={
                                      "Match confirmed " + row.ordinal
                                    }
                                    type="checkbox"
                                    disabled={readOnly}
                                    checked={d.match_confirmed}
                                    onChange={(e) =>
                                      update(row, {
                                        match_confirmed: e.target.checked,
                                      })
                                    }
                                  />
                                  I explicitly confirm this event identity
                                  match.
                                </label>
                              )}
                            {d.action === "accept" &&
                              d.resolution === "add" && (
                                <label className="tt-checkbox">
                                  <input
                                    aria-label={"Distinct event " + row.ordinal}
                                    type="checkbox"
                                    disabled={readOnly}
                                    checked={d.distinct_confirmed}
                                    onChange={(e) =>
                                      update(row, {
                                        distinct_confirmed: e.target.checked,
                                      })
                                    }
                                  />
                                  I reviewed possible matches and confirm this
                                  is a distinct event.
                                </label>
                              )}
                            {d.action === "accept" &&
                              d.resolution === "remove" && (
                                <>
                                  <label className="tt-checkbox">
                                    <input
                                      aria-label={
                                        "Removal confirmed " + row.ordinal
                                      }
                                      type="checkbox"
                                      disabled={readOnly}
                                      checked={d.removal_confirmed}
                                      onChange={(e) =>
                                        update(row, {
                                          removal_confirmed: e.target.checked,
                                        })
                                      }
                                    />
                                    I checked the source and explicitly confirm
                                    withdrawing this accepted event. Absence or
                                    partial extraction alone is insufficient.
                                  </label>
                                  {(baseline.find(
                                    (b) => b.event.id === target?.id,
                                  )?.shared_event ??
                                    false) && (
                                    <label className="tt-checkbox">
                                      <input
                                        aria-label={
                                          "Shared withdrawal " + row.ordinal
                                        }
                                        type="checkbox"
                                        disabled={readOnly}
                                        checked={d.shared_event_confirmed}
                                        onChange={(e) =>
                                          update(row, {
                                            shared_event_confirmed:
                                              e.target.checked,
                                          })
                                        }
                                      />
                                      I also confirm withdrawal if other source
                                      documents support this event.
                                    </label>
                                  )}
                                </>
                              )}
                            {d.action === "accept" &&
                              d.resolution === "update" &&
                              (baseline.find((b) => b.event.id === target?.id)
                                ?.shared_event ??
                                false) && (
                                <label className="tt-checkbox">
                                  <input
                                    type="checkbox"
                                    aria-label={"Shared change " + row.ordinal}
                                    disabled={readOnly}
                                    checked={d.shared_event_confirmed}
                                    onChange={(e) =>
                                      update(row, {
                                        shared_event_confirmed:
                                          e.target.checked,
                                      })
                                    }
                                  />
                                  This accepted event is supported outside this
                                  calendar family. I confirm updating its shared
                                  values.
                                </label>
                              )}
                            {exam && (
                              <label className="tt-checkbox">
                                <input
                                  aria-label={
                                    "Exam change confirmed " + row.ordinal
                                  }
                                  type="checkbox"
                                  disabled={readOnly}
                                  checked={d.exam_date_confirmed}
                                  onChange={(e) =>
                                    update(row, {
                                      exam_date_confirmed: e.target.checked,
                                    })
                                  }
                                />
                                I explicitly confirm this exam date/range{" "}
                                {d.resolution === "remove"
                                  ? "withdrawal"
                                  : "or change"}
                                . This is my review, not university
                                verification.
                              </label>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
              </>
            )}
          </section>
        </div>
      )}
      <details className="tt-change-history">
        <summary>Accepted event revision history</summary>
        {history.error && <p role="alert">{history.error.message}</p>}
        {history.data
          ?.filter(
            (h) =>
              h.batch_id === id ||
              all.some((row) => row.event_id === h.event_ref),
          )
          .map((h) => (
            <article key={h.id}>
              <p>
                {h.action.replaceAll("_", " ")} · reviewed by you ·{" "}
                {new Date(h.created_at).toLocaleString()}
              </p>
              {h.before_value && (
                <p>
                  Before: {String(h.before_value.title)} ·{" "}
                  {String(h.before_value.starts_on)} ·{" "}
                  {String(h.before_value.calendar_status ?? "active")}
                </p>
              )}
              {h.after_value && (
                <p>
                  After: {String(h.after_value.title)} ·{" "}
                  {String(h.after_value.starts_on)} ·{" "}
                  {String(h.after_value.calendar_status ?? "active")}
                </p>
              )}
              {!h.before_value && !h.after_value && (
                <p>
                  Event values were erased by explicit deletion. Minimal audit
                  references remain.
                </p>
              )}
            </article>
          ))}
      </details>
      <footer>
        <p>
          {batch?.status === "applied"
            ? "This revision is applied. Previous sources and accepted history remain private."
            : "Deferred rows must be resolved before applying. Saving a draft does not change accepted events."}
        </p>
        <button disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          disabled={readOnly || !current || stale}
          onClick={() => void save(false)}
        >
          Save review draft
        </button>
        <button
          className="tt-primary"
          disabled={readOnly || !current || stale || invalid}
          onClick={() => void save(true)}
        >
          Apply reviewed changes
        </button>
      </footer>
    </dialog>
  );
}
function EventValues({
  event,
}: {
  event: EventDraft &
    Pick<Partial<AcademicEvent>, "calendar_status" | "user_corrected">;
}) {
  return (
    <div className="tt-event-values">
      <h3>{event.title}</h3>
      <p>
        {event.category.replaceAll("_", " ")}
        {event.calendar_status === "withdrawn" ? " · withdrawn" : ""}
      </p>
      <p>
        {event.starts_on ?? "Date not provided"}
        {event.ends_on_exclusive
          ? " – " + addCalendarDays(event.ends_on_exclusive, -1)
          : ""}
      </p>
      <p>
        {event.start_time ?? "Time not provided"}
        {event.end_time ? " – " + event.end_time : ""}
      </p>
      <p>
        {event.venue ?? "Venue not provided"} ·{" "}
        {event.subject_label ?? "Subject not provided"}
        {event.exam_type ? " · " + event.exam_type : ""}
      </p>
      <p>{event.description}</p>
      {event.user_corrected && <p>Contains a previous user correction</p>}
    </div>
  );
}
