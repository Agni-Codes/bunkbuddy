import { z } from "zod";
import {
  academicEventSchema,
  eventDraftSchema,
  eventCandidateSchema,
  extractionRunSchema,
  type AcademicEvent,
  type EventDraft,
  type EventCandidate,
} from "./calendar-review";
import { sourceSchema } from "./academic-import";
export const REIMPORT_LIMITS = {
  events: 600,
  catalog: 2000,
  changes: 900,
  options: 50,
} as const;
export const calendarFamilySchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  semester_id: z.uuid(),
  root_source_id: z.uuid(),
  current_source_id: z.uuid(),
  revision: z.number().int().positive(),
});
export const sourceVersionSchema = z.object({
  family_id: z.uuid(),
  source_id: z.uuid(),
  parent_source_id: z.uuid().nullable(),
  version_number: z.number().int().positive(),
});
export const reimportBatchSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  semester_id: z.uuid(),
  family_id: z.uuid(),
  base_source_id: z.uuid(),
  source_id: z.uuid(),
  base_family_revision: z.number().int().positive(),
  revision: z.number().int().positive(),
  run_id: z.uuid().nullable(),
  status: z.enum([
    "uploading",
    "queued",
    "extracting",
    "ready",
    "failed",
    "applied",
    "cancelled",
  ]),
  staged_signature: z.string().nullable(),
  errors: z.array(z.string()),
  created_at: z.string(),
  applied_at: z.string().nullable(),
  summary: z.record(z.string(), z.number()).nullable(),
});
export type ReimportBatch = z.infer<typeof reimportBatchSchema>;
export const changeKindSchema = z.enum([
  "added",
  "changed",
  "removed",
  "unchanged",
  "ambiguous",
  "duplicate",
]);
export const matchOptionSchema = z
  .object({
    event_id: z.uuid(),
    revision: z.number().int().positive(),
    reason: z.string().max(100),
    score: z.number().min(0).max(1),
  })
  .strict();
export const matchRowSchema = z
  .object({
    candidate_id: z.uuid().nullable(),
    event_id: z.uuid().nullable(),
    kind: changeKindSchema,
    changed_fields: z.array(z.string().max(50)).max(20),
    flags: z.array(z.string().max(100)).max(30),
    options: z.array(matchOptionSchema).max(REIMPORT_LIMITS.options),
    reason: z.string().max(100),
  })
  .strict();
export type MatchRow = z.infer<typeof matchRowSchema>;
export const changeDecisionSchema = z
  .object({
    action: z.enum(["accept", "reject", "defer", "merge"]),
    resolution: z.enum(["add", "update", "remove", "retain"]),
    target_event_id: z.uuid().nullable(),
    expected_event_revision: z.number().int().positive().nullable(),
    draft: eventDraftSchema.nullable(),
    evidence_reviewed: z.boolean(),
    exam_date_confirmed: z.boolean(),
    removal_confirmed: z.boolean(),
    distinct_confirmed: z.boolean(),
    match_confirmed: z.boolean(),
    shared_event_confirmed: z.boolean(),
  })
  .strict();
export type ChangeDecision = z.infer<typeof changeDecisionSchema>;
export const calendarChangeSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  semester_id: z.uuid(),
  batch_id: z.uuid(),
  ordinal: z.number().int(),
  candidate_id: z.uuid().nullable(),
  event_id: z.uuid().nullable(),
  before_event: academicEventSchema.nullable(),
  kind: changeKindSchema,
  changed_fields: z.array(z.string()),
  flags: z.array(z.string()),
  options: z.array(matchOptionSchema),
  reason: z.string(),
  revision: z.number().int().positive(),
  decision: changeDecisionSchema.nullable(),
  proposed: eventDraftSchema.nullable(),
  page_number: z.number().nullable(),
  line_number: z.number().nullable(),
  evidence_quote: z.string().nullable(),
});
export type CalendarChange = z.infer<typeof calendarChangeSchema>;
export const reimportReviewSchema = z
  .object({
    revision: z.number().int().positive(),
    operation_id: z.uuid(),
    apply: z.boolean(),
    decisions: z
      .array(
        z
          .object({
            change_id: z.uuid(),
            expected_revision: z.number().int().positive(),
            decision: changeDecisionSchema,
          })
          .strict(),
      )
      .max(REIMPORT_LIMITS.changes),
  })
  .strict();
export type ReimportReview = z.infer<typeof reimportReviewSchema>;
export const baselineSchema = z.object({
  event: academicEventSchema,
  previous: eventDraftSchema.nullable(),
  shared_sources: z.number().int(),
  shared_event: z.boolean().default(false),
  previous_source_id: z.uuid().nullable(),
});
export const reimportContextSchema = z.object({
  batch: reimportBatchSchema,
  family: calendarFamilySchema,
  source: sourceSchema,
  previous_source: sourceSchema,
  run: extractionRunSchema.nullable(),
  candidates: z.array(eventCandidateSchema),
  baseline: z.array(baselineSchema),
  catalog: z.array(academicEventSchema),
  signature: z.string(),
});
export type ReimportContext = z.infer<typeof reimportContextSchema>;
export const reimportDetailSchema = z.object({
  context: reimportContextSchema,
  changes: z.array(calendarChangeSchema),
});
export const reimportCatalogSchema = z.object({
  families: z.array(calendarFamilySchema),
  versions: z.array(sourceVersionSchema),
  batches: z.array(reimportBatchSchema),
});
export const eventHistorySchema = z.object({
  id: z.uuid(),
  event_ref: z.uuid(),
  event_id: z.uuid().nullable(),
  batch_id: z.uuid().nullable(),
  action: z.string(),
  before_value: z.record(z.string(), z.unknown()).nullable(),
  after_value: z.record(z.string(), z.unknown()).nullable(),
  reviewed_by: z.uuid(),
  created_at: z.string(),
});
export function eventDraft(event: AcademicEvent): EventDraft {
  return Object.fromEntries(
    Object.keys(eventDraftSchema.shape).map((k) => [
      k,
      event[k as keyof AcademicEvent],
    ]),
  ) as EventDraft;
}
export function initialChangeDecision(row: CalendarChange): ChangeDecision {
  return {
    action: "defer",
    resolution:
      row.kind === "removed"
        ? "remove"
        : row.kind === "unchanged"
          ? "retain"
          : row.event_id
            ? "update"
            : "add",
    target_event_id: row.event_id,
    expected_event_revision: row.before_event?.revision ?? null,
    draft:
      row.kind === "unchanged" && row.before_event
        ? eventDraft(row.before_event)
        : (row.proposed ??
          (row.before_event ? eventDraft(row.before_event) : null)),
    evidence_reviewed: false,
    exam_date_confirmed: false,
    removal_confirmed: false,
    distinct_confirmed: false,
    match_confirmed: false,
    shared_event_confirmed: false,
  };
}
export type MatchInput = {
  baseline: {
    event: AcademicEvent;
    previous: EventDraft | null;
    shared_sources?: number;
  }[];
  candidates: EventCandidate[];
  catalog: AcademicEvent[];
  partial: boolean;
};
