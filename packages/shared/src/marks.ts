import { z } from "zod";
const id = z.uuid(),
  revision = z.int().positive(),
  date = z.iso.date(),
  time = z.iso.time(),
  timestamp = z.iso.datetime({ offset: true });
export const markStatusSchema = z.enum(["present", "absent", "cancelled"]);
export const markSaveSchema = z
  .strictObject({
    p_entry_id: id,
    p_original_date: date,
    p_status: markStatusSchema,
    p_entry_revision: revision,
    p_version_revision: revision,
    p_expected_revision: z.int().nonnegative(),
    p_exception_id: id.nullish(),
    p_exception_revision: revision.nullish(),
    p_reconcile: z.boolean().optional(),
  })
  .refine(
    (r) =>
      (r.p_exception_id == null) === (r.p_exception_revision == null) &&
      (!r.p_reconcile || r.p_expected_revision > 0),
  );
export const markSchema = z
  .strictObject({
    id,
    user_id: id,
    semester_id: id,
    section_id: id,
    version_id: id,
    entry_id: id,
    subject_id: id,
    subject_code: z.string().trim().min(1),
    subject_name: z.string(),
    original_date: date,
    original_starts_at: time,
    original_ends_at: time,
    original_slot_peers: z.array(id),
    slot_peers: z.array(id),
    effective_date: date,
    starts_at: time,
    ends_at: time,
    units_snapshot: revision,
    status: markStatusSchema,
    entry_revision: revision,
    version_revision: revision,
    exception_id: id.nullable(),
    exception_revision: revision.nullable(),
    revision,
    created_at: timestamp,
    updated_at: timestamp,
  })
  .refine(
    (m) =>
      m.starts_at < m.ends_at &&
      m.original_starts_at < m.original_ends_at &&
      (m.exception_id === null
        ? m.exception_revision === null && m.original_date === m.effective_date
        : m.exception_revision !== null),
  );
export const markHistorySchema = z
  .strictObject({
    user_id: id,
    mark_id: id,
    actor_id: id,
    revision,
    operation: z.enum(["create", "correct", "reconcile"]),
    snapshot: markSchema,
    changed_at: timestamp,
  })
  .refine(
    (r) =>
      r.user_id === r.actor_id &&
      r.snapshot.user_id === r.user_id &&
      r.mark_id === r.snapshot.id &&
      r.revision === r.snapshot.revision,
  );
export type MarkStatus = z.infer<typeof markStatusSchema>;
export type MarkSave = z.infer<typeof markSaveSchema>;
export type AttendanceMark = z.infer<typeof markSchema>;
export type MarkHistory = z.infer<typeof markHistorySchema>;
