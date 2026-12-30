import { expect, test } from "vitest";
import { markSaveSchema, markSchema, markHistorySchema } from "./index";
const id = "80000000-0000-4000-8000-000000000001",
  day = "2026-12-07",
  stamp = day + "T12:30:00Z";
const save = {
  p_entry_id: id,
  p_status: "present",
  p_original_date: day,
  p_entry_revision: 1,
  p_version_revision: 1,
  p_expected_revision: 0,
};
test("owner, units and invented statuses cannot be submitted and both move fields are required together", () => {
  expect(markSaveSchema.parse(save)).toMatchObject(save);
  for (const patch of [
    { p_status: "unmarked" },
    { p_status: null },
    { p_entry_revision: 0 },
    { p_original_date: "2026-02-31" },
    { user_id: id },
    { units_snapshot: 1 },
    { p_exception_id: id },
    { p_exception_revision: 1 },
    { p_reconcile: true },
  ])
    expect(markSaveSchema.safeParse({ ...save, ...patch }).success).toBe(false);
  expect(
    markSaveSchema.safeParse({
      ...save,
      p_exception_id: id,
      p_exception_revision: 1,
      p_expected_revision: 2,
      p_reconcile: true,
    }).success,
  ).toBe(true);
});
test("D5 mark and audit snapshots agree on identity, owner and revision", () => {
  const row = {
    id,
    user_id: id,
    semester_id: id,
    section_id: id,
    version_id: id,
    entry_id: id,
    subject_id: id,
    subject_code: "CS",
    subject_name: "Theory",
    original_date: day,
    effective_date: day,
    original_starts_at: "09:00:00",
    original_ends_at: "10:00:00",
    original_slot_peers: [],
    slot_peers: [],
    starts_at: "09:00:00",
    ends_at: "10:00:00",
    units_snapshot: 1,
    status: "present",
    entry_revision: 1,
    version_revision: 1,
    exception_id: null,
    exception_revision: null,
    revision: 1,
    created_at: stamp,
    updated_at: stamp,
  };
  const history = {
    user_id: id,
    mark_id: id,
    actor_id: id,
    revision: 1,
    operation: "create",
    snapshot: row,
    changed_at: stamp,
  };
  expect(markHistorySchema.parse(history)).toEqual(history);
  for (const patch of [
    { units_snapshot: 0 },
    { exception_id: id },
    { effective_date: "2026-12-08" },
    { subject_code: " " },
  ])
    expect(markSchema.safeParse({ ...row, ...patch }).success).toBe(false);
  expect(markHistorySchema.safeParse({ ...history, revision: 2 }).success).toBe(
    false,
  );
});
