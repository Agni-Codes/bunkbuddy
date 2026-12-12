import { z } from "zod";
export const EXTRACTION_LIMITS = {
  bytes: 15_000_000,
  pages: 40,
  imagePixels: 20_000_000,
  rasterPixels: 4_000_000,
  timeoutMs: 120_000,
  pageText: 50_000,
  totalText: 500_000,
  candidates: 300,
} as const;
export const eventCategorySchema = z.enum([
  "holiday",
  "vacation",
  "closure",
  "exam",
  "exam_period",
  "semester_start",
  "semester_end",
  "semester_period",
  "other",
]);
const date = z.iso.date().nullable();
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable();
export const eventDraftSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    category: eventCategorySchema,
    starts_on: date,
    ends_on_exclusive: date,
    description: z.string().max(4000),
    start_time: time,
    end_time: time,
    venue: z.string().max(300).nullable(),
    subject_label: z.string().max(300).nullable(),
    exam_type: z.string().max(200).nullable(),
  })
  .strict();
export type EventDraft = z.infer<typeof eventDraftSchema>;
export const extractionPageSchema = z
  .object({
    page: z.number().int().min(1).max(250),
    text: z.string().max(EXTRACTION_LIMITS.pageText),
    method: z.enum(["pdf_text", "ocr"]),
    confidence: z.number().min(0).max(1).nullable(),
  })
  .strict();
export type ExtractionPage = z.infer<typeof extractionPageSchema>;
export const extractedCandidateSchema = z
  .object({
    proposed: eventDraftSchema,
    page: z.number().int().min(1).max(250),
    line: z.number().int().positive(),
    quote: z.string().min(1).max(2000),
    confidence: z.number().min(0).max(1).nullable(),
    method: z.enum(["pdf_text", "ocr"]),
    uncertainty: z.array(z.string().max(100)).max(30),
  })
  .strict();
export type ExtractedCandidate = z.infer<typeof extractedCandidateSchema>;
export const extractionRunSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  semester_id: z.uuid(),
  source_id: z.uuid(),
  source_revision: z.number().int(),
  provider_id: z.string(),
  provider_version: z.string(),
  status: z.enum([
    "running",
    "completed",
    "partial",
    "failed",
    "cancelled",
    "erased",
  ]),
  revision: z.number().int().positive(),
  pages: z.array(extractionPageSchema),
  errors: z.array(z.string()),
  candidate_count: z.number().int(),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  deadline_at: z.string(),
});
export type ExtractionRun = z.infer<typeof extractionRunSchema>;
export const eventCandidateSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  semester_id: z.uuid(),
  source_id: z.uuid(),
  run_id: z.uuid(),
  proposed: eventDraftSchema.nullable(),
  draft: eventDraftSchema.nullable(),
  page_number: z.number(),
  line_number: z.number(),
  evidence_quote: z.string().nullable(),
  confidence: z.number().nullable(),
  method: z.string(),
  uncertainty: z.array(z.string()),
  status: z.enum([
    "pending",
    "deferred",
    "rejected",
    "accepted",
    "merged",
    "erased",
  ]),
  revision: z.number().int().positive(),
  accepted_event_id: z.uuid().nullable(),
  reviewed_by: z.uuid().nullable(),
  reviewed_at: z.string().nullable(),
});
export type EventCandidate = z.infer<typeof eventCandidateSchema>;
export const academicEventSchema = eventDraftSchema.extend({
  id: z.uuid(),
  user_id: z.uuid(),
  semester_id: z.uuid(),
  revision: z.number().int().positive(),
  start_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/)
    .transform((v) => v.slice(0, 5))
    .nullable(),
  end_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/)
    .transform((v) => v.slice(0, 5))
    .nullable(),
  starts_on: z.iso.date(),
  ends_on_exclusive: z.iso.date(),
  officially_verified: z.literal(false),
  calendar_status: z.enum(["active", "withdrawn"]).default("active"),
  reviewed_by: z.uuid(),
  reviewed_at: z.string(),
  exam_date_confirmed_by: z.uuid().nullable(),
  exam_date_confirmed_at: z.string().nullable(),
  user_corrected: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type AcademicEvent = z.infer<typeof academicEventSchema>;
export const eventEvidenceSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  semester_id: z.uuid(),
  event_id: z.uuid(),
  source_id: z.uuid(),
  run_id: z.uuid(),
  candidate_id: z.uuid(),
  page_number: z.number(),
  line_number: z.number(),
  quote: z.string().nullable(),
  confidence: z.number().nullable(),
  method: z.string(),
  source_deleted: z.boolean(),
  source_deleted_at: z.string().nullable(),
});
export const reviewDecisionSchema = z
  .object({
    candidate_id: z.uuid(),
    expected_revision: z.number().int().positive(),
    action: z.enum(["keep", "accept", "reject", "defer", "merge"]),
    draft: eventDraftSchema,
    evidence_reviewed: z.boolean(),
    exam_date_confirmed: z.boolean(),
    distinct_confirmed: z.boolean().default(false),
    target_event_id: z.uuid().nullable().default(null),
    expected_event_revision: z
      .number()
      .int()
      .positive()
      .nullable()
      .default(null),
  })
  .strict();
export type ReviewDecision = z.infer<typeof reviewDecisionSchema>;
export const reviewRequestSchema = z
  .object({
    run_revision: z.number().int().positive(),
    operation_id: z.uuid(),
    decisions: z
      .array(reviewDecisionSchema)
      .min(1)
      .max(EXTRACTION_LIMITS.candidates),
  })
  .strict();
export type ReviewRequest = z.infer<typeof reviewRequestSchema>;
export const deletionEventRefSchema = z
  .object({ id: z.uuid(), revision: z.number().int().positive() })
  .strict();
export const deletionPlanSchema = z.object({
  source_id: z.uuid(),
  source_revision: z.number().int(),
  events: z.array(
    academicEventSchema.extend({ supporting_sources: z.number().int() }),
  ),
});
export const sourceDeleteRequestSchema = z
  .object({
    revision: z.number().int().positive(),
    keep_imported_classes: z.literal(true),
    event_action: z.enum(["keep", "delete"]).default("keep"),
    event_revisions: z.array(deletionEventRefSchema).default([]),
    delete_shared_confirmed: z.boolean().default(false),
  })
  .strict();
