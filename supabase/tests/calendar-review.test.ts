import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  expect,
  test,
} from "vitest";
import { type PGlite } from "@electric-sql/pglite";
import { candidatesFromPages } from "../../packages/shared/src/calendar-extraction";
import type { ExtractionPage } from "../../packages/shared/src/calendar-review";
import { createP4Database } from "./p4-database";
import {
  p3Login,
  p3Rpc,
  p3Alice as alice,
  p3Bob as bob,
  p3Sem as semester,
} from "./p3-database";
let db: PGlite;
beforeAll(async () => {
  db = await createP4Database();
}, 20000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.exec("reset role;begin");
  await p3Login(db, null, true);
});
afterEach(async () => {
  await db.exec("rollback;reset role");
});
async function rpc(name: string, args: Record<string, unknown>) {
  await db.exec("savepoint request");
  try {
    const result = (await p3Rpc(db, name, args)) as Record<string, unknown>;
    await db.exec("release request");
    return result;
  } catch (error) {
    await db.exec("rollback to request;release request");
    throw error;
  }
}
async function source() {
  const id = randomUUID();
  await rpc("m4b_source_begin", {
    p_owner: alice,
    p_id: id,
    p_semester: semester,
    p_kind: "document",
    p_filename: "synthetic.pdf",
    p_mime: "application/pdf",
    p_size: 1,
    p_sha: "a".repeat(64),
  });
  return rpc("m4b_source_uploaded", {
    p_owner: alice,
    p_id: id,
    p_success: true,
  });
}
async function begin(s: Record<string, unknown>) {
  return rpc("m4b_extraction_begin", {
    p_owner: alice,
    p_source: s.id,
    p_source_revision: s.revision,
    p_id: randomUUID(),
    p_provider: "synthetic-test",
    p_version: "1",
  });
}
async function extracted(text = "Holiday 2027-01-26", errors: string[] = []) {
  const s = await source(),
    run = await begin(s),
    pages: ExtractionPage[] = [
      { page: 1, text, method: "pdf_text", confidence: null },
    ];
  const parsed = candidatesFromPages(pages);
  const finished = await rpc("m4b_extraction_finish", {
    p_owner: alice,
    p_run: run.id,
    p_nonce: run.worker_nonce,
    p_pages: pages,
    p_candidates: parsed.candidates,
    p_errors: errors,
  });
  return {
    s,
    run: finished,
    candidates: (
      await db.query<Record<string, unknown>>(
        "select * from public.event_candidates where run_id=$1 order by line_number",
        [run.id],
      )
    ).rows,
  };
}
function decision(
  c: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return {
    candidate_id: c.id,
    expected_revision: c.revision,
    action: "accept",
    draft: c.draft,
    evidence_reviewed: true,
    exam_date_confirmed: false,
    distinct_confirmed: false,
    target_event_id: null,
    expected_event_revision: null,
    ...extra,
  };
}
async function review(
  p: Awaited<ReturnType<typeof extracted>>,
  decisions: unknown[],
  operation = randomUUID(),
  revision = Number(p.run.revision),
) {
  return rpc("m4b_review_candidates", {
    p_owner: alice,
    p_run: p.run.id,
    p_revision: revision,
    p_operation: operation,
    p_decisions: decisions,
  });
}
async function count(table: string) {
  return Number(
    (
      await db.query<{ n: number }>(
        "select count(*)::int n from public." + table,
      )
    ).rows[0].n,
  );
}
test("extraction completion creates only unreviewed, evidence-bound candidates with status and partial errors", async () => {
  const p = await extracted("Holiday 2027-01-26\nMSE 03/04/2027", [
    "page_extraction_failed",
  ]);
  expect(p.run.status).toBe("partial");
  expect(p.candidates).toHaveLength(2);
  expect(await count("academic_events")).toBe(0);
  expect(p.candidates[1]).toMatchObject({
    status: "pending",
    confidence: null,
    page_number: 1,
    line_number: 2,
  });
  expect(
    (p.candidates[1].draft as { starts_on: unknown }).starts_on,
  ).toBeNull();
});
test("acceptance is atomic and exams require explicit evidence and date confirmation", async () => {
  const p = await extracted("Holiday 2027-01-26\nMSE 2027-02-02");
  await expect(
    review(
      p,
      p.candidates.map((c) => decision(c)),
    ),
  ).rejects.toMatchObject({ code: "22023" });
  expect(await count("academic_events")).toBe(0);
  expect(await count("event_evidence")).toBe(0);
  await expect(
    review(
      p,
      p.candidates.map((c) =>
        decision(c, { exam_date_confirmed: true, evidence_reviewed: false }),
      ),
    ),
  ).rejects.toMatchObject({ code: "22023" });
  const op = randomUUID(),
    choices = p.candidates.map((c) =>
      decision(c, { exam_date_confirmed: true }),
    );
  expect(await review(p, choices, op)).toMatchObject({
    accepted: 2,
    merged: 0,
  });
  expect(await review(p, choices, op)).toMatchObject({ accepted: 2 });
  expect(await count("academic_events")).toBe(2);
  expect(await count("academic_review_actions")).toBe(2);
  const e = (
    await db.query("select * from public.academic_events where category='exam'")
  ).rows[0];
  expect(e).toMatchObject({
    officially_verified: false,
    reviewed_by: alice,
    exam_date_confirmed_by: alice,
  });
});
test("missing/invalid dates cannot be accepted; corrections and deferrals preserve the original proposal", async () => {
  const p = await extracted("Semester begins in January");
  await expect(review(p, [decision(p.candidates[0])])).rejects.toMatchObject({
    code: "22023",
  });
  const draft = {
    ...(p.candidates[0].draft as object),
    title: "Reviewed start",
    starts_on: "2027-01-04",
    ends_on_exclusive: "2027-01-05",
  };
  await expect(
    review(p, [
      decision(p.candidates[0], {
        draft: { ...draft, starts_on: "2027-02-30" },
      }),
    ]),
  ).rejects.toThrow();
  await review(p, [decision(p.candidates[0], { action: "defer", draft })]);
  const c = (
    await db.query<Record<string, unknown>>(
      "select * from public.event_candidates",
    )
  ).rows[0];
  expect(c.status).toBe("deferred");
  expect(c.proposed).toEqual(p.candidates[0].proposed);
});
test("duplicates require merge, and merge adds evidence without overwriting accepted values", async () => {
  const a = await extracted(),
    b = await extracted("University holiday 2027-01-26");
  await review(a, [decision(a.candidates[0])]);
  await expect(review(b, [decision(b.candidates[0])])).rejects.toMatchObject({
    code: "23505",
  });
  const event = (
    await db.query<Record<string, unknown>>(
      "select * from public.academic_events",
    )
  ).rows[0];
  await review(b, [
    decision(b.candidates[0], {
      action: "merge",
      target_event_id: event.id,
      expected_event_revision: event.revision,
    }),
  ]);
  expect(await count("academic_events")).toBe(1);
  expect(await count("event_evidence")).toBe(2);
  expect(
    (
      await db.query<{ title: string }>(
        "select title from public.academic_events",
      )
    ).rows[0].title,
  ).toBe("Holiday 2027-01-26");
});
test("stale candidates, merge targets and replayed operations cannot overwrite newer changes", async () => {
  const p = await extracted();
  await review(p, [decision(p.candidates[0], { action: "defer" })]);
  await expect(review(p, [decision(p.candidates[0])])).rejects.toMatchObject({
    code: "40001",
  });
  expect(await count("academic_events")).toBe(0);
  const a = await extracted(),
    b = await extracted();
  await review(a, [decision(a.candidates[0])]);
  const event = (
    await db.query<Record<string, unknown>>(
      "select * from public.academic_events",
    )
  ).rows[0];
  await expect(
    review(b, [
      decision(b.candidates[0], {
        action: "merge",
        target_event_id: event.id,
        expected_event_revision: 99,
      }),
    ]),
  ).rejects.toMatchObject({ code: "40001" });
});
test("owner RLS and protected fields reject forged reviewers, verification and evidence", async () => {
  const p = await extracted();
  await expect(
    review(p, [decision(p.candidates[0], { reviewed_by: bob })]),
  ).rejects.toMatchObject({ code: "22023" });
  await expect(
    review(p, [
      decision(p.candidates[0], {
        draft: {
          ...(p.candidates[0].draft as object),
          officially_verified: true,
        },
      }),
    ]),
  ).rejects.toMatchObject({ code: "22023" });
  await review(p, [decision(p.candidates[0])]);
  await p3Login(db, bob);
  for (const table of [
    "extraction_runs",
    "event_candidates",
    "academic_events",
    "event_evidence",
    "academic_review_actions",
  ])
    expect(await count(table)).toBe(0);
  await expect(
    rpc("m4b_review_candidates", {
      p_owner: alice,
      p_run: p.run.id,
      p_revision: 2,
      p_operation: randomUUID(),
      p_decisions: [],
    }),
  ).rejects.toMatchObject({ code: "42501" });
  await p3Login(db, null, true);
  await expect(
    rpc("m4b_source_deletion_plan", { p_owner: bob, p_source: p.s.id }),
  ).rejects.toMatchObject({ code: "42501" });
});
test("source retirement cancels workers and stale output cannot recreate erased evidence", async () => {
  const s = await source(),
    r = await begin(s);
  const retiring = await rpc("m4b_retire_source", {
    p_owner: alice,
    p_id: s.id,
    p_revision: s.revision,
    p_phase: "request",
    p_event_action: "keep",
    p_event_revisions: [],
    p_delete_shared: false,
  });
  expect(retiring.status).toBe("deleting");
  const pages: ExtractionPage[] = [
    {
      page: 1,
      text: "Holiday 2027-01-26",
      method: "pdf_text",
      confidence: null,
    },
  ];
  const finished = await rpc("m4b_extraction_finish", {
    p_owner: alice,
    p_run: r.id,
    p_nonce: r.worker_nonce,
    p_pages: pages,
    p_candidates: candidatesFromPages(pages).candidates,
    p_errors: [],
  });
  expect(finished.status).toBe("cancelled");
  expect(await count("event_candidates")).toBe(0);
});
test("keep-on-delete retains event values but erases original proposals, quotes and extracted text", async () => {
  const p = await extracted();
  await review(p, [decision(p.candidates[0])]);
  const event = (
    await db.query<Record<string, unknown>>(
      "select * from public.academic_events",
    )
  ).rows[0];
  await expect(
    rpc("m4b_source_delete", {
      p_owner: alice,
      p_id: p.s.id,
      p_revision: p.s.revision,
      p_phase: "request",
    }),
  ).rejects.toMatchObject({ code: "40001" });
  await rpc("m4b_retire_source", {
    p_owner: alice,
    p_id: p.s.id,
    p_revision: p.s.revision,
    p_phase: "request",
    p_event_action: "keep",
    p_event_revisions: [{ id: event.id, revision: event.revision }],
    p_delete_shared: false,
  });
  expect(await count("academic_events")).toBe(1);
  expect(
    (await db.query("select quote,source_deleted from public.event_evidence"))
      .rows[0],
  ).toEqual({ quote: null, source_deleted: true });
  expect(
    (
      await db.query(
        "select proposed,draft,evidence_quote from public.event_candidates",
      )
    ).rows[0],
  ).toEqual({ proposed: null, draft: null, evidence_quote: null });
  expect(
    (
      await db.query<{ pages: unknown[] }>(
        "select pages from public.extraction_runs",
      )
    ).rows[0].pages,
  ).toEqual([]);
});
test("deleting shared accepted events requires current revisions and explicit additional confirmation", async () => {
  const a = await extracted(),
    b = await extracted();
  await review(a, [decision(a.candidates[0])]);
  let event = (
    await db.query<Record<string, unknown>>(
      "select * from public.academic_events",
    )
  ).rows[0];
  await review(b, [
    decision(b.candidates[0], {
      action: "merge",
      target_event_id: event.id,
      expected_event_revision: event.revision,
    }),
  ]);
  event = (
    await db.query<Record<string, unknown>>(
      "select * from public.academic_events",
    )
  ).rows[0];
  const args = {
    p_owner: alice,
    p_id: a.s.id,
    p_revision: a.s.revision,
    p_phase: "request",
    p_event_action: "delete",
    p_event_revisions: [{ id: event.id, revision: event.revision }],
    p_delete_shared: false,
  };
  await expect(rpc("m4b_retire_source", args)).rejects.toMatchObject({
    code: "22023",
  });
  await rpc("m4b_retire_source", { ...args, p_delete_shared: true });
  expect(await count("academic_events")).toBe(0);
  expect(await count("event_evidence")).toBe(0);
});
test("D3 rollback restores P3's safe lifecycle and can be reapplied", async () => {
  const other = await createP4Database();
  try {
    await other.exec(
      await readFile(
        new URL(
          "../rollback/202612060003_m4b_calendar_review.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(
      (await other.query("select * from public.semesters")).rows,
    ).toHaveLength(2);
    await other.exec(
      await readFile(
        new URL(
          "../migrations/202612060003_m4b_calendar_review.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
  } finally {
    await other.close();
  }
}, 20000);

test("multiple duplicates merge atomically using the same reviewed target revision", async () => {
  const a = await extracted(),
    b = await extracted("Holiday 2027-01-26\nHoliday 2027-01-26");
  await review(a, [decision(a.candidates[0])]);
  const e = (
    await db.query<Record<string, unknown>>(
      "select * from public.academic_events",
    )
  ).rows[0];
  expect(
    await review(
      b,
      b.candidates.map((c) =>
        decision(c, {
          action: "merge",
          target_event_id: e.id,
          expected_event_revision: e.revision,
        }),
      ),
    ),
  ).toMatchObject({ merged: 2 });
  expect(await count("academic_events")).toBe(1);
  expect(await count("event_evidence")).toBe(3);
});
test("deleting a remaining event does not revive previously erased candidates", async () => {
  const a = await extracted(),
    b = await extracted();
  await review(a, [decision(a.candidates[0])]);
  let e = (
    await db.query<Record<string, unknown>>(
      "select * from public.academic_events",
    )
  ).rows[0];
  await review(b, [
    decision(b.candidates[0], {
      action: "merge",
      target_event_id: e.id,
      expected_event_revision: e.revision,
    }),
  ]);
  e = (
    await db.query<Record<string, unknown>>(
      "select * from public.academic_events",
    )
  ).rows[0];
  await rpc("m4b_retire_source", {
    p_owner: alice,
    p_id: a.s.id,
    p_revision: a.s.revision,
    p_phase: "request",
    p_event_action: "keep",
    p_event_revisions: [{ id: e.id, revision: e.revision }],
    p_delete_shared: false,
  });
  e = (
    await db.query<Record<string, unknown>>(
      "select * from public.academic_events",
    )
  ).rows[0];
  await rpc("m4b_retire_source", {
    p_owner: alice,
    p_id: b.s.id,
    p_revision: b.s.revision,
    p_phase: "request",
    p_event_action: "delete",
    p_event_revisions: [{ id: e.id, revision: e.revision }],
    p_delete_shared: false,
  });
  expect(await count("academic_events")).toBe(0);
  expect(
    (
      await db.query<{ status: string }>(
        "select status from public.event_candidates",
      )
    ).rows.every((c) => c.status === "erased"),
  ).toBe(true);
});
test("cross-owner starts, wrong worker nonces, forged evidence and expired leases are rejected", async () => {
  const s = await source(),
    r = await begin(s),
    pages: ExtractionPage[] = [
      {
        page: 1,
        text: "Holiday 2027-01-26",
        method: "pdf_text",
        confidence: null,
      },
    ],
    args = {
      p_owner: alice,
      p_run: r.id,
      p_nonce: r.worker_nonce,
      p_pages: pages,
      p_candidates: candidatesFromPages(pages).candidates,
      p_errors: [],
    };
  await expect(
    rpc("m4b_extraction_begin", {
      p_owner: bob,
      p_source: s.id,
      p_source_revision: s.revision,
      p_id: randomUUID(),
      p_provider: "test",
      p_version: "1",
    }),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    rpc("m4b_extraction_finish", { ...args, p_nonce: randomUUID() }),
  ).rejects.toMatchObject({ code: "40001" });
  await expect(
    rpc("m4b_extraction_finish", {
      ...args,
      p_candidates: [{ ...args.p_candidates[0], quote: "Forged quotation" }],
    }),
  ).rejects.toMatchObject({ code: "22023" });
  await db.exec("reset role");
  await db.query(
    "update public.extraction_runs set deadline_at=now()-interval '1 second' where id=$1",
    [r.id],
  );
  await p3Login(db, null, true);
  await rpc("m4b_extraction_expire", { p_owner: alice });
  expect((await rpc("m4b_extraction_finish", args)).status).toBe("failed");
  expect(await count("event_candidates")).toBe(0);
});
