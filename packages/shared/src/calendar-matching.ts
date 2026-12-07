import { type EventDraft } from "./calendar-review";
import {
  REIMPORT_LIMITS,
  eventDraft,
  type MatchInput,
  type MatchRow,
} from "./calendar-reimport";
const norm = (s: string | null) =>
  s?.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ") ?? "";
export function calendarIdentity(title: string) {
  const month =
    "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  return norm(title)
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(/\b\d{1,2}[/. -]\d{1,2}[/. -]\d{4}\b/g, " ")
    .replace(
      new RegExp(
        "\\b\\d{1,2}(?:st|nd|rd|th)?(?:\\s*[-–]\\s*\\d{1,2})?[\\s-]+" +
          month +
          "[\\s,-]+\\d{4}\\b",
        "g",
      ),
      " ",
    )
    .replace(
      new RegExp(
        "\\b" + month + "\\s+\\d{1,2}(?:st|nd|rd|th)?[,]?\\s+\\d{4}\\b",
        "g",
      ),
      " ",
    )
    .replace(/\b\d{1,2}:\d{2}\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}
function canonical(d: EventDraft) {
  return Object.fromEntries(
    Object.keys(d)
      .sort()
      .map((k) => [
        k,
        typeof d[k as keyof EventDraft] === "string"
          ? norm(d[k as keyof EventDraft])
          : d[k as keyof EventDraft],
      ]),
  );
}
export const proposalSignature = (d: EventDraft) =>
  JSON.stringify(canonical(d));
function changed(a: EventDraft, b: EventDraft) {
  return (Object.keys(a) as (keyof EventDraft)[]).filter(
    (k) =>
      (a[k]?.normalize("NFKC").trim().replace(/\s+/g, " ") ?? "") !==
      (b[k]?.normalize("NFKC").trim().replace(/\s+/g, " ") ?? ""),
  );
}
function sameWindow(a: EventDraft, b: EventDraft) {
  return (
    !!a.starts_on &&
    !!a.ends_on_exclusive &&
    a.starts_on === b.starts_on &&
    a.ends_on_exclusive === b.ends_on_exclusive
  );
}
function exam(d: EventDraft) {
  return ["exam", "exam_period"].includes(d.category);
}
function score(a: EventDraft, b: EventDraft) {
  if (proposalSignature(a) === proposalSignature(b))
    return { score: 1, reason: "exact_previous_proposal" };
  if (
    calendarIdentity(a.title) &&
    calendarIdentity(a.title) === calendarIdentity(b.title)
  )
    return { score: 0.94, reason: "unique_semantic_title" };
  if (
    norm(a.subject_label) &&
    norm(a.subject_label) === norm(b.subject_label) &&
    norm(a.exam_type) === norm(b.exam_type) &&
    exam(a) &&
    exam(b)
  )
    return { score: 0.91, reason: "unique_exam_subject_and_type" };
  if (sameWindow(a, b))
    return a.category === b.category
      ? { score: 0.6, reason: "same_dates_and_category" }
      : { score: 0.5, reason: "same_dates_possible_category_change" };
  return null;
}
export function compareCalendar(input: MatchInput): MatchRow[] {
  if (
    input.baseline.length > REIMPORT_LIMITS.events ||
    input.catalog.length > REIMPORT_LIMITS.catalog
  )
    throw new Error("comparison_scope_limit");
  const candidates = input.candidates.filter(
    (c) => c.proposed && c.status !== "erased",
  );
  const choices = new Map(
    candidates.map((c) => [
      c.id,
      input.baseline
        .flatMap((b) => {
          const result = score(c.proposed!, b.previous ?? eventDraft(b.event));
          return result
            ? [{ event_id: b.event.id, revision: b.event.revision, ...result }]
            : [];
        })
        .sort(
          (a, b) => b.score - a.score || a.event_id.localeCompare(b.event_id),
        ),
    ]),
  );
  const used = new Set<string>(),
    rows: MatchRow[] = [];
  const signatures = new Map<string, number>();
  for (const c of candidates) {
    const key = proposalSignature(c.proposed!);
    signatures.set(key, (signatures.get(key) ?? 0) + 1);
  }
  for (const c of candidates) {
    const d = c.proposed!,
      options = choices.get(c.id)!,
      best = options[0];
    const unique =
      !!best &&
      best.score >= 0.9 &&
      options.filter((o) => o.score === best.score).length === 1 &&
      candidates.filter((other) =>
        choices
          .get(other.id)!
          .some((o) => o.event_id === best.event_id && o.score >= 0.9),
      ).length === 1;
    const base = unique
      ? input.baseline.find((b) => b.event.id === best.event_id)
      : undefined;
    const duplicates = input.catalog
      .filter((e) => !base || e.id !== base.event.id)
      .flatMap((e) => {
        const s = score(d, eventDraft(e));
        return s &&
          ((s.score >= 0.9 && sameWindow(d, e)) ||
            proposalSignature(d) === proposalSignature(eventDraft(e)))
          ? [
              {
                event_id: e.id,
                revision: e.revision,
                score: s.score,
                reason: "possible_calendar_duplicate",
              },
            ]
          : [];
      });
    const merged = [
      ...options,
      ...duplicates.filter(
        (v) => !options.some((o) => o.event_id === v.event_id),
      ),
    ];
    const flags = [
      ...c.uncertainty,
      ...(input.partial ? ["partial_extraction"] : []),
    ];
    if (merged.length > REIMPORT_LIMITS.options)
      flags.push("match_options_truncated");
    if (base) {
      used.add(base.event.id);
      const fields = base.previous
        ? changed(base.previous, d)
        : changed(eventDraft(base.event), d);
      if (!base.previous) flags.push("previous_proposal_unavailable");
      if (
        base.event.user_corrected ||
        (base.previous &&
          proposalSignature(eventDraft(base.event)) !==
            proposalSignature(base.previous))
      )
        flags.push("preserve_user_corrections");
      if (base.event.calendar_status === "withdrawn")
        flags.push("previously_withdrawn");
      rows.push({
        candidate_id: c.id,
        event_id: base.event.id,
        kind:
          fields.length || base.event.calendar_status === "withdrawn"
            ? "changed"
            : "unchanged",
        changed_fields: fields,
        flags,
        options: merged.slice(0, 50),
        reason: best.reason,
      });
    } else {
      const duplicate =
        (signatures.get(proposalSignature(d)) ?? 0) > 1 ||
        duplicates.length > 0;
      rows.push({
        candidate_id: c.id,
        event_id: null,
        kind: duplicate ? "duplicate" : options.length ? "ambiguous" : "added",
        changed_fields: [],
        flags,
        options: merged.slice(0, 50),
        reason: duplicate
          ? "duplicate_requires_review"
          : options.length
            ? "uncertain_identity"
            : "no_previous_match",
      });
    }
  }
  for (const b of input.baseline)
    if (!used.has(b.event.id)) {
      const flags = [
        ...(input.partial ? ["absence_in_partial_extraction"] : []),
        ...(!b.previous ? ["previous_proposal_unavailable"] : []),
        ...(candidates.some((c) =>
          choices.get(c.id)!.some((o) => o.event_id === b.event.id),
        )
          ? ["candidate_may_match_this_event"]
          : []),
        ...(b.event.calendar_status === "withdrawn"
          ? ["already_withdrawn"]
          : []),
      ];
      rows.push({
        candidate_id: null,
        event_id: b.event.id,
        kind: b.event.calendar_status === "withdrawn" ? "unchanged" : "removed",
        changed_fields: [],
        flags,
        options: [],
        reason: "not_detected_not_proof_of_cancellation",
      });
    }
  return rows;
}
