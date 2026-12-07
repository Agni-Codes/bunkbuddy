import { randomUUID, createHash } from "node:crypto";
import {
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  expect,
  test,
} from "vitest";
import { type PGlite } from "@electric-sql/pglite";
import { createP5Database } from "./p5-database";
import {
  p3Login,
  p3Rpc,
  p3Alice as alice,
  p3Bob as bob,
  p3Sem as semester,
} from "./p3-database";
import { candidatesFromPages } from "../../packages/shared/src/calendar-extraction";
import { compareCalendar } from "../../packages/shared/src/calendar-matching";
import {
  reimportContextSchema,
  reimportDetailSchema,
  initialChangeDecision,
  type ChangeDecision,
} from "../../packages/shared/src/calendar-reimport";
import {
  sourceSchema,
  type AcademicSource,
} from "../../packages/shared/src/academic-import";
import type { ReimportBatch } from "../../packages/shared/src/calendar-reimport";
type Lease = { id: string; worker_nonce: string };
type Reservation = {
  source: AcademicSource;
  family: { revision: number };
  batch: ReimportBatch | null;
  created: boolean;
};
let db: PGlite;
beforeAll(async () => {
  db = await createP5Database();
}, 20000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec("reset role;begin");
  await p3Login(db, null, true);
});
afterEach(async () => {
  await db.exec("rollback;reset role");
});
async function rpc<T = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown>,
) {
  await db.exec("savepoint request");
  try {
    const result = await p3Rpc(db, name, args);
    await db.exec("release request");
    return result as T;
  } catch (error) {
    await db.exec("rollback to request;release request");
    throw error;
  }
}
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
async function document(text: string) {
  const id = randomUUID();
  await rpc("m4b_source_begin", {
    p_owner: alice,
    p_id: id,
    p_semester: semester,
    p_kind: "document",
    p_filename: "synthetic.pdf",
    p_mime: "application/pdf",
    p_size: 10,
    p_sha: digest(text),
  });
  return sourceSchema.parse(
    await rpc("m4b_source_uploaded", {
      p_owner: alice,
      p_id: id,
      p_success: true,
    }),
  );
}
async function finish(
  run: { id: string; worker_nonce: string },
  text: string,
  errors: string[] = [],
) {
  const pages = [{ page: 1, text, method: "pdf_text", confidence: null }];
  const parsed = candidatesFromPages(
    pages as Parameters<typeof candidatesFromPages>[0],
  );
  await rpc("m4b_extraction_finish", {
    p_owner: alice,
    p_run: run.id,
    p_nonce: run.worker_nonce,
    p_pages: pages,
    p_candidates: parsed.candidates,
    p_errors: errors,
  });
}
async function original(text = "Holiday 2027-01-26", correct?: string) {
  const source = await document(text),
    run = await rpc<Lease>("m4b_extraction_begin", {
      p_owner: alice,
      p_source: source.id,
      p_source_revision: source.revision,
      p_id: randomUUID(),
      p_provider: "synthetic",
      p_version: "1",
    });
  await finish(run, text);
  const r = (
    await db.query<Record<string, unknown>>(
      "select * from public.extraction_runs where id=$1",
      [run.id],
    )
  ).rows[0];
  const candidates = (
    await db.query<Record<string, unknown>>(
      "select * from public.event_candidates where run_id=$1 order by line_number",
      [run.id],
    )
  ).rows;
  await rpc("m4b_review_candidates", {
    p_owner: alice,
    p_run: run.id,
    p_revision: r.revision,
    p_operation: randomUUID(),
    p_decisions: candidates.map((c) => ({
      candidate_id: c.id,
      expected_revision: c.revision,
      action: "accept",
      draft: correct ? { ...(c.draft as object), title: correct } : c.draft,
      evidence_reviewed: true,
      exam_date_confirmed: true,
      distinct_confirmed: true,
      target_event_id: null,
      expected_event_revision: null,
    })),
  });
  return source;
}
async function reserve(
  source: { id: string; revision: number },
  text: string,
  familyRevision = 0,
  id = randomUUID(),
) {
  return rpc<Reservation>("m4b_reimport_begin", {
    p_owner: alice,
    p_id: id,
    p_parent: source.id,
    p_source_revision: source.revision,
    p_family_revision: familyRevision,
    p_filename: "revised.pdf",
    p_mime: "application/pdf",
    p_size: 10,
    p_sha: digest(text),
  });
}
async function revised(
  source: { id: string; revision: number },
  text: string,
  errors: string[] = [],
  familyRevision = 0,
) {
  const saved = await reserve(source, text, familyRevision);
  await rpc("m4b_source_uploaded", {
    p_owner: alice,
    p_id: saved.source.id,
    p_success: true,
  });
  let b = await rpc<ReimportBatch>("m4b_reimport_refresh", {
    p_owner: alice,
    p_batch: saved.batch!.id,
  });
  const reserved = await rpc<{ run: Lease; batch: ReimportBatch }>(
    "m4b_reimport_prepare_run",
    {
      p_owner: alice,
      p_batch: b.id,
      p_revision: b.revision,
      p_run: randomUUID(),
      p_discard: false,
      p_provider: "synthetic",
      p_version: "1",
    },
  );
  await finish(reserved.run, text, errors);
  b = await rpc<ReimportBatch>("m4b_reimport_refresh", {
    p_owner: alice,
    p_batch: b.id,
  });
  const context = reimportContextSchema.parse(
    await rpc("m4b_reimport_context", { p_owner: alice, p_batch: b.id }),
  );
  await rpc("m4b_reimport_stage", {
    p_owner: alice,
    p_batch: b.id,
    p_revision: b.revision,
    p_signature: context.signature,
    p_rows: compareCalendar({
      baseline: context.baseline,
      candidates: context.candidates,
      catalog: context.catalog,
      partial: context.run?.status === "partial",
    }),
    p_rebuild: false,
  });
  return reimportDetailSchema.parse(
    await rpc("m4b_reimport_detail", { p_owner: alice, p_batch: b.id }),
  );
}
type Detail = Awaited<ReturnType<typeof revised>>;
function decisions(
  detail: Detail,
  override?: (d: ChangeDecision, index: number) => ChangeDecision,
) {
  return detail.changes.map((row, i) => {
    let d = initialChangeDecision(row);
    d = {
      ...d,
      action: "accept",
      evidence_reviewed: true,
      exam_date_confirmed: true,
      removal_confirmed: true,
      distinct_confirmed: true,
      match_confirmed: true,
      shared_event_confirmed: true,
    };
    return {
      change_id: row.id,
      expected_revision: row.revision,
      decision: override ? override(d, i) : d,
    };
  });
}
async function review(
  d: Detail,
  choices = decisions(d),
  apply = true,
  operation = randomUUID(),
) {
  return rpc("m4b_reimport_review", {
    p_owner: alice,
    p_batch: d.context.batch.id,
    p_revision: d.context.batch.revision,
    p_operation: operation,
    p_apply: apply,
    p_decisions: choices,
  });
}
test("same document uploads are idempotent without new files, candidates or events", async () => {
  const s = await original(),
    same = await reserve(s, "Holiday 2027-01-26");
  expect(same.created).toBe(false);
  expect(same.batch).toBeNull();
  const a = await reserve(s, "Holiday 2027-01-27", same.family.revision),
    again = await reserve(s, "Holiday 2027-01-27", 0);
  expect(again.created).toBe(false);
  expect(again.batch!.id).toBe(a.batch!.id);
  expect(
    (await db.query("select * from public.academic_sources")).rows,
  ).toHaveLength(2);
});
test("new, changed, missing and unchanged proposals stage without touching accepted events", async () => {
  const s = await original(
    "Holiday 2027-01-26\nMSE 2027-02-02\nClosure 2027-02-10",
  );
  const d = await revised(
    s,
    "Holiday 2027-01-26\nMSE 2027-02-03\nVacation 2027-03-01",
  );
  expect(d.changes.map((c) => c.kind)).toEqual([
    "unchanged",
    "changed",
    "added",
    "removed",
  ]);
  expect(
    (await db.query("select * from public.academic_events")).rows,
  ).toHaveLength(3);
  const exam = d.changes.find((c) => c.kind === "changed")!.event_id;
  const result = await review(d);
  expect(result).toMatchObject({
    added: 1,
    changed: 1,
    withdrawn: 1,
    retained: 1,
    applied: true,
  });
  expect(
    (
      await db.query<{ id: string; starts_on: string }>(
        "select id,starts_on::text from public.academic_events where category='exam'",
      )
    ).rows[0],
  ).toMatchObject({ id: exam, starts_on: "2027-02-03" });
  expect(
    (
      await db.query(
        "select * from public.academic_events where calendar_status='active'",
      )
    ).rows,
  ).toHaveLength(3);
  expect(
    (
      await db.query(
        "select * from public.academic_event_history where batch_id=$1",
        [d.context.batch.id],
      )
    ).rows.length,
  ).toBeGreaterThan(0);
});
test("manual corrections survive unchanged source proposals and rejected revisions", async () => {
  const s = await original("Holiday 2027-01-26", "My reviewed title"),
    d = await revised(s, "Holiday 2027-01-26\nOrientation 2027-02-01");
  expect(d.changes[0].kind).toBe("unchanged");
  expect(d.changes[0].flags).toContain("preserve_user_corrections");
  await review(
    d,
    decisions(d, (v, i) => (i === 1 ? { ...v, action: "reject" } : v)),
  );
  expect(
    (
      await db.query<{ title: string }>(
        "select title from public.academic_events",
      )
    ).rows[0].title,
  ).toBe("My reviewed title");
});
test("exam date changes and withdrawals require explicit confirmation and apply atomically", async () => {
  const s = await original("MSE 2027-02-02\nHoliday 2027-01-26"),
    d = await revised(s, "MSE 2027-02-03\nHoliday 2027-01-27");
  await expect(
    review(
      d,
      decisions(d, (v) => ({ ...v, exam_date_confirmed: false })),
    ),
  ).rejects.toMatchObject({ code: "22023" });
  expect(
    (
      await db.query<{ starts_on: string }>(
        "select starts_on::text from public.academic_events where category='exam'",
      )
    ).rows[0].starts_on,
  ).toBe("2027-02-02");
  await review(d);
  expect(
    (
      await db.query<{ officially_verified: boolean }>(
        "select officially_verified from public.academic_events",
      )
    ).rows.every((e) => !e.officially_verified),
  ).toBe(true);
});
test("saving deferred review drafts does not publish; stale revisions and altered receipts fail", async () => {
  const s = await original(),
    d = await revised(s, "Holiday 2027-01-27");
  const choices = decisions(d, (v) => ({ ...v, action: "defer" })),
    op = randomUUID();
  await review(d, choices, false, op);
  expect(await review(d, choices, false, op)).toMatchObject({ applied: false });
  await expect(review(d, decisions(d), true, op)).rejects.toMatchObject({
    code: "40001",
  });
  await expect(review(d)).rejects.toMatchObject({ code: "40001" });
  const fresh = reimportDetailSchema.parse(
    await rpc("m4b_reimport_detail", {
      p_owner: alice,
      p_batch: d.context.batch.id,
    }),
  );
  await expect(
    review(
      fresh,
      decisions(fresh, (v) => ({ ...v, action: "defer" })),
    ),
  ).rejects.toMatchObject({ code: "22023" });
  expect(
    (
      await db.query<{ starts_on: string }>(
        "select starts_on::text from public.academic_events",
      )
    ).rows[0].starts_on,
  ).toBe("2027-01-26");
});

test("uncertain category matches require manual confirmation and preserve identity/proposal history", async () => {
  const s = await original(),
    d = await revised(s, "University closure 2027-01-26"),
    old = d.changes.find((c) => c.kind === "removed")!.before_event!;
  expect(d.changes[0].kind).toBe("ambiguous");
  const selected = decisions(d, (v, i) =>
    i === 0
      ? {
          ...v,
          resolution: "update",
          target_event_id: old.id,
          expected_event_revision: old.revision,
          match_confirmed: false,
        }
      : { ...v, action: "reject" },
  );
  await expect(review(d, selected)).rejects.toMatchObject({ code: "22023" });
  selected[0].decision.match_confirmed = true;
  await review(d, selected);
  expect(
    (
      await db.query<{ id: string; category: string }>(
        "select id,category from public.academic_events",
      )
    ).rows[0],
  ).toEqual({ id: old.id, category: "closure" });
  expect(
    (
      await db.query<{ observed_candidate_id: string }>(
        "select observed_candidate_id from public.calendar_event_links",
      )
    ).rows[0].observed_candidate_id,
  ).toBe(d.changes[0].candidate_id);
});
test("partial missing exam rows require confirmed withdrawal and retain restorable IDs", async () => {
  const s = await original("MSE 2027-02-02\nHoliday 2027-01-26"),
    d = await revised(s, "Holiday 2027-01-26", ["page_extraction_failed"]),
    missing = d.changes.find((c) => c.kind === "removed")!;
  expect(missing.flags).toContain("absence_in_partial_extraction");
  await expect(
    review(
      d,
      decisions(d, (v) => ({ ...v, removal_confirmed: false })),
    ),
  ).rejects.toMatchObject({ code: "22023" });
  await expect(
    review(
      d,
      decisions(d, (v) => ({ ...v, exam_date_confirmed: false })),
    ),
  ).rejects.toMatchObject({ code: "22023" });
  await review(d);
  expect(
    (
      await db.query<{ calendar_status: string }>(
        "select calendar_status from public.academic_events where id=$1",
        [missing.event_id],
      )
    ).rows[0].calendar_status,
  ).toBe("withdrawn");
  const family = (
    await db.query<{ revision: number }>(
      "select revision from public.calendar_source_families",
    )
  ).rows[0];
  const next = await revised(
    d.context.source,
    "Holiday 2027-01-26\nMSE 2027-02-02",
    [],
    family.revision,
  );
  const restored = next.changes.find((c) => c.event_id === missing.event_id)!;
  expect(restored.kind).toBe("changed");
  await review(next);
  expect(
    (
      await db.query<{ calendar_status: string }>(
        "select calendar_status from public.academic_events where id=$1",
        [missing.event_id],
      )
    ).rows[0].calendar_status,
  ).toBe("active");
});
test("a newer accepted event invalidates the whole staged comparison without overwrites", async () => {
  const s = await original(),
    d = await revised(s, "Holiday 2027-01-27");
  await db.exec("reset role");
  await db.query(
    "update public.academic_events set revision=revision+1,venue='Concurrent correction' where id=$1",
    [d.changes[0].event_id],
  );
  await p3Login(db, null, true);
  await expect(review(d)).rejects.toMatchObject({ code: "40001" });
  expect(
    (
      await db.query<{ starts_on: string; venue: string }>(
        "select starts_on::text,venue from public.academic_events",
      )
    ).rows[0],
  ).toEqual({ starts_on: "2027-01-26", venue: "Concurrent correction" });
});
test("cross-user reads, forged reviewers, direct writes and invalid relationships are denied", async () => {
  const s = await original(),
    d = await revised(s, "Holiday 2027-01-27"),
    body = decisions(d);
  Object.assign(body[0].decision, { reviewed_by: bob });
  await expect(review(d, body)).rejects.toMatchObject({ code: "22023" });
  await p3Login(db, bob);
  for (const table of [
    "calendar_source_families",
    "calendar_source_versions",
    "calendar_event_links",
    "calendar_reimports",
    "calendar_changes",
    "academic_event_history",
    "calendar_import_actions",
  ]) {
    expect((await db.query("select * from public." + table)).rows).toHaveLength(
      0,
    );
  }
  await expect(
    rpc("m4b_reimport_detail", { p_owner: alice, p_batch: d.context.batch.id }),
  ).rejects.toMatchObject({ code: "42501" });
  await p3Login(db, null, true);
  await expect(
    rpc("m4b_reimport_detail", { p_owner: bob, p_batch: d.context.batch.id }),
  ).rejects.toMatchObject({ code: "42501" });
  await db.exec("savepoint direct");
  await expect(
    db.query(
      "update public.calendar_changes set revision=9 where batch_id=$1",
      [d.context.batch.id],
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await db.exec("rollback to direct;release direct");
  const unrelated = await document("Unrelated synthetic source");
  await db.exec("reset role;savepoint invalid");
  await expect(
    db.query(
      "insert into public.calendar_source_families(user_id,semester_id,root_source_id,current_source_id) values($1,$2,$3,$3)",
      [bob, semester, unrelated.id],
    ),
  ).rejects.toMatchObject({ code: "23503" });
  await db.exec("rollback to invalid;release invalid");
});
test("source retirement cancels comparisons; accepted canonical history survives Keep and is erased with Delete", async () => {
  const s = await original(),
    d = await revised(s, "Holiday 2027-01-27");
  await review(d);
  const plan = await rpc<{
    source_revision: number;
    events: { id: string; revision: number }[];
  }>("m4b_source_deletion_plan", {
    p_owner: alice,
    p_source: d.context.source.id,
  });
  await rpc("m4b_retire_source", {
    p_owner: alice,
    p_id: d.context.source.id,
    p_revision: plan.source_revision,
    p_phase: "request",
    p_event_action: "keep",
    p_event_revisions: plan.events.map((e) => ({
      id: e.id,
      revision: e.revision,
    })),
    p_delete_shared: false,
  });
  const erased = reimportDetailSchema.parse(
    await rpc("m4b_reimport_detail", {
      p_owner: alice,
      p_batch: d.context.batch.id,
    }),
  );
  expect(
    erased.changes.every((c) => !c.decision && !c.before_event && !c.proposed),
  ).toBe(true);
  expect(
    (
      await db.query<{ after_value: unknown }>(
        "select after_value from public.academic_event_history",
      )
    ).rows.some((h) => h.after_value !== null),
  ).toBe(true);
  const rootPlan = await rpc<{
    source_revision: number;
    events: { id: string; revision: number }[];
  }>("m4b_source_deletion_plan", { p_owner: alice, p_source: s.id });
  await rpc("m4b_retire_source", {
    p_owner: alice,
    p_id: s.id,
    p_revision: rootPlan.source_revision,
    p_phase: "request",
    p_event_action: "delete",
    p_event_revisions: rootPlan.events.map((e) => ({
      id: e.id,
      revision: e.revision,
    })),
    p_delete_shared: true,
  });
  expect(
    (await db.query("select * from public.academic_events")).rows,
  ).toHaveLength(0);
  expect(
    (
      await db.query<{ before_value: unknown; after_value: unknown }>(
        "select before_value,after_value from public.academic_event_history",
      )
    ).rows.every((h) => h.before_value === null && h.after_value === null),
  ).toBe(true);
});
test("competing uploads and applied retries cannot corrupt or repeat changes", async () => {
  const s = await original(),
    d = await revised(s, "Holiday 2027-01-27");
  await expect(reserve(s, "Holiday 2027-01-28", 0)).rejects.toMatchObject({
    code: "40001",
  });
  const op = randomUUID(),
    choice = decisions(d);
  const a = await review(d, choice, true, op);
  expect(await review(d, choice, true, op)).toEqual(a);
  const revision = (
    await db.query<{ revision: number }>(
      "select revision from public.academic_events",
    )
  ).rows[0].revision;
  const repeated = await reserve(s, "Holiday 2027-01-27", 0);
  expect(repeated.created).toBe(false);
  expect(repeated.batch!.status).toBe("applied");
  expect(
    (
      await db.query<{ revision: number }>(
        "select revision from public.academic_events",
      )
    ).rows[0].revision,
  ).toBe(revision);
});
test("D4 rollback refuses used data and restores/reapplies D3 on an empty database", async () => {
  const { readFile } = await import("node:fs/promises");
  const rollback = await readFile(
    new URL(
      "../rollback/202612070001_m4b_calendar_reimport.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const s = await original();
  await reserve(s, "Holiday 2027-01-27");
  const other = await createP5Database();
  try {
    await other.exec(rollback);
    expect(
      (await other.query("select * from public.semesters")).rows,
    ).toHaveLength(2);
    await other.exec(
      await readFile(
        new URL(
          "../migrations/202612070001_m4b_calendar_reimport.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
  } finally {
    await other.close();
  }
  // A separate used database confirms the guard without aborting this test transaction.
  const used = await createP5Database();
  try {
    await used.exec("reset role");
    const owner = (
      await used.query<{ id: string }>("select id from auth.users limit 1")
    ).rows[0].id;
    await used.query(
      "insert into public.academic_event_history(user_id,semester_id,event_ref,event_revision,action,reviewed_by) values($1,$2,$3,1,'update',$1)",
      [owner, semester, randomUUID()],
    );
    await expect(used.exec(rollback)).rejects.toMatchObject({ code: "55000" });
    await used.exec("rollback");
  } finally {
    await used.close();
  }
});

test("shared canonical changes require acknowledgement and record explicit confirmation facts", async () => {
  const s = await original("MSE 2027-02-02"),
    e = (
      await db.query<{ id: string; revision: number }>(
        "select id,revision from public.academic_events",
      )
    ).rows[0],
    outside = await document("External MSE 2027-02-02");
  const r = await rpc<Lease>("m4b_extraction_begin", {
    p_owner: alice,
    p_source: outside.id,
    p_source_revision: outside.revision,
    p_id: randomUUID(),
    p_provider: "test",
    p_version: "1",
  });
  await finish(r, "External MSE 2027-02-02");
  const c = (
    await db.query<{ id: string; revision: number; draft: unknown }>(
      "select id,revision,draft from public.event_candidates where run_id=$1",
      [r.id],
    )
  ).rows[0];
  await rpc("m4b_review_candidates", {
    p_owner: alice,
    p_run: r.id,
    p_revision: 2,
    p_operation: randomUUID(),
    p_decisions: [
      {
        candidate_id: c.id,
        expected_revision: c.revision,
        action: "merge",
        draft: c.draft,
        evidence_reviewed: true,
        exam_date_confirmed: true,
        distinct_confirmed: false,
        target_event_id: e.id,
        expected_event_revision: e.revision,
      },
    ],
  });
  const d = await revised(s, "MSE 2027-02-03");
  expect(d.context.baseline[0].shared_event).toBe(true);
  await expect(
    review(
      d,
      decisions(d, (v) => ({ ...v, shared_event_confirmed: false })),
    ),
  ).rejects.toMatchObject({ code: "22023" });
  await review(d);
  expect(
    (
      await db.query<{ exam_date_confirmed: boolean; applied: boolean }>(
        "select exam_date_confirmed,applied from public.calendar_import_actions where action='accept'",
      )
    ).rows[0],
  ).toEqual({ exam_date_confirmed: true, applied: true });
});
test("explicit rebuild refreshes a stale lineage baseline without replacing a newer source head", async () => {
  const s = await original(),
    d = await revised(s, "Holiday 2027-01-27");
  await db.exec("reset role");
  await db.query(
    "update public.calendar_source_families set revision=revision+1 where id=$1",
    [d.context.family.id],
  );
  await p3Login(db, null, true);
  await expect(review(d)).rejects.toMatchObject({ code: "40001" });
  const ctx = reimportContextSchema.parse(
    await rpc("m4b_reimport_context", {
      p_owner: alice,
      p_batch: d.context.batch.id,
    }),
  );
  await rpc("m4b_reimport_stage", {
    p_owner: alice,
    p_batch: d.context.batch.id,
    p_revision: d.context.batch.revision,
    p_signature: ctx.signature,
    p_rows: compareCalendar({
      baseline: ctx.baseline,
      candidates: ctx.candidates,
      catalog: ctx.catalog,
      partial: false,
    }),
    p_rebuild: true,
  });
  const fresh = reimportDetailSchema.parse(
    await rpc("m4b_reimport_detail", {
      p_owner: alice,
      p_batch: d.context.batch.id,
    }),
  );
  await review(fresh);
  expect(
    (
      await db.query<{ starts_on: string }>(
        "select starts_on::text from public.academic_events",
      )
    ).rows[0].starts_on,
  ).toBe("2027-01-27");
});
test("account metadata cascades remain valid after calendar revision history is installed", async () => {
  const s = await original(),
    d = await revised(s, "Holiday 2027-01-27");
  await review(d);
  await db.exec("reset role");
  await db.query("delete from auth.users where id=$1", [alice]);
  expect(
    (await db.query("select * from public.calendar_reimports")).rows,
  ).toHaveLength(0);
  expect(
    (await db.query("select * from public.academic_event_history")).rows,
  ).toHaveLength(0);
});

test("retaining a changed source proposal records the correction and preserves it on later revisions", async () => {
  const s = await original(),
    d = await revised(s, "Holiday 2027-01-27"),
    id = d.changes[0].event_id;
  await review(
    d,
    decisions(d, (v) => ({ ...v, resolution: "retain" })),
  );
  expect(
    (
      await db.query<{
        id: string;
        starts_on: string;
        user_corrected: boolean;
      }>("select id,starts_on::text,user_corrected from public.academic_events")
    ).rows[0],
  ).toEqual({ id, starts_on: "2027-01-26", user_corrected: true });
  const family = (
    await db.query<{ revision: number }>(
      "select revision from public.calendar_source_families",
    )
  ).rows[0];
  const next = await revised(
    d.context.source,
    "Holiday 2027-01-27\nOrientation 2027-03-01",
    [],
    family.revision,
  );
  expect(next.changes[0].kind).toBe("unchanged");
  expect(next.changes[0].flags).toContain("preserve_user_corrections");
  await review(
    next,
    decisions(next, (v, i) => (i === 1 ? { ...v, action: "reject" } : v)),
  );
  expect(
    (
      await db.query<{ starts_on: string }>(
        "select starts_on::text from public.academic_events where id=$1",
        [id],
      )
    ).rows[0].starts_on,
  ).toBe("2027-01-26");
});

test("an update and incompatible merge for one identity cannot partially change dates or evidence", async () => {
  const s = await original(),
    d = await revised(s, "Holiday 2027-01-27\nHoliday 2027-01-27"),
    old = d.changes.find((c) => c.kind === "removed")!.before_event!;
  const mixed = decisions(d, (v, i) =>
    i === 2
      ? { ...v, action: "reject" }
      : {
          ...v,
          action: i === 0 ? "accept" : "merge",
          resolution: "update",
          target_event_id: old.id,
          expected_event_revision: old.revision,
          draft:
            i === 0
              ? v.draft
              : {
                  ...v.draft!,
                  starts_on: "2027-01-26",
                  ends_on_exclusive: "2027-01-27",
                },
        },
  );
  await expect(review(d, mixed)).rejects.toMatchObject({ code: "23505" });
  expect(
    (
      await db.query<{ starts_on: string }>(
        "select starts_on::text from public.academic_events where id=$1",
        [old.id],
      )
    ).rows[0].starts_on,
  ).toBe("2027-01-26");
  expect(
    (
      await db.query("select * from public.event_evidence where source_id=$1", [
        d.context.source.id,
      ])
    ).rows,
  ).toHaveLength(0);
});
