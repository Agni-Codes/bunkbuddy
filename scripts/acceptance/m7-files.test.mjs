import assert from "node:assert/strict";
import { test } from "node:test";
import { SafeError } from "./safety.mjs";
import { createWriteAudit, LIMIT_FAILURE, WRITE_ALLOWED } from "./security.mjs";
import {
  checkLimit,
  checkDeletedObject,
  checkLiveObject,
  confirmEventScope,
} from "./m7-files.mjs";
import { deleteCalendars } from "./m7.mjs";

const prefix = "acceptance-mocked";
const scope = { user_id: "owner", semester_id: "term" };
const source = {
  id: "source",
  object_key: "owner/source/original.pdf",
  size_bytes: 3,
  status: "ready",
};
const forbidden = { ok: false, status: 400, data: { statusCode: "404" } };
const ok = (data) => ({ ok: true, status: 200, data });

function context() {
  const output = [],
    failures = [];
  const security = createWriteAudit({
    prefix,
    write: (line) => output.push(line),
    recordFailure: (name) => failures.push(name),
    verifyFailures: true,
  });
  return {
    prefix,
    users: { A: { id: scope.user_id } },
    scope: { semester: scope.semester_id },
    created: new Map(),
    sources: new Map(),
    output,
    failures,
    security,
    assert(value, message) {
      if (!value) throw new SafeError(message);
    },
    track(table, id) {
      if (!this.created.has(table)) this.created.set(table, new Set());
      this.created.get(table).add(id);
    },
  };
}

function limitContext(oversized, behavior) {
  const ctx = context();
  ctx.api = async (path, { method, body, headers }) => {
    ctx.id = headers["Idempotency-Key"];
    assert.ok(ctx.sources.has(ctx.id));
    assert.equal(path, "/v1/semesters/term/sources");
    assert.equal(method, "POST");
    const file = body.get("file");
    assert.ok(file.name.startsWith(prefix + "-"));
    if (oversized) {
      assert.equal(file.type, "application/pdf");
      assert.equal(file.size, 15_000_001);
      assert.equal(await file.slice(0, 5).text(), "%PDF-");
    } else {
      assert.equal(file.type, "text/plain");
      assert.ok(file.name.endsWith(".txt"));
    }
    if (behavior === "accepted" || behavior === "cleanup-failure")
      return { ...ok(null), bodyError: true };
    if (behavior === "busy") return { ok: false, status: 429 };
    return {
      ok: false,
      status: oversized ? 413 : 422,
      data: {
        error: oversized ? "file_too_large" : "invalid_document",
        message: "private sentinel",
      },
    };
  };
  ctx.rest = async (table, { query }) => {
    assert.equal(table, "academic_sources");
    assert.equal(query.id, "eq." + ctx.id);
    if (behavior === "cleanup-failure") throw new Error("private sentinel");
    return ok(behavior === "metadata" ? [{ id: ctx.id }] : []);
  };
  ctx.request = async (base, path, opts) => {
    assert.equal(base, "supabase");
    if (opts.method === "POST") {
      assert.equal(path, "/storage/v1/object/list/academic-sources");
      assert.equal(opts.body.prefix, "owner/" + ctx.id);
      return ok(behavior === "listed" ? [{ name: "private sentinel" }] : []);
    }
    assert.equal(opts.user, "A");
    assert.equal(
      path,
      "/storage/v1/object/authenticated/academic-sources/owner/" +
        ctx.id +
        "/original." +
        (oversized ? "pdf" : "txt"),
    );
    return behavior === "downloadable" ? ok("private sentinel") : forbidden;
  };
  return ctx;
}

for (const oversized of [true, false]) {
  const name = oversized ? "oversized PDF" : "unsupported text";
  test(
    name +
      " requires the correct rejection and no metadata, visible object or cleanup residue",
    async () => {
      const ctx = limitContext(oversized);
      await checkLimit(ctx, oversized);
      assert.equal(ctx.sources.size, 0);
      assert.equal(ctx.created.get("academic_sources").size, 0);
      assert.deepEqual(ctx.security.report(), []);
      assert.deepEqual(ctx.failures, []);
    },
  );
  test(
    name + " unexpected success stays a hard failure after cleanup",
    async () => {
      const ctx = limitContext(oversized, "accepted");
      await assert.rejects(checkLimit(ctx, oversized), SafeError);
      assert.deepEqual(ctx.failures, [LIMIT_FAILURE]);
      assert.ok(ctx.sources.has(ctx.id));
      ctx.security.sourceCleaned(ctx.id);
      assert.equal(ctx.security.report().length, 1);
      assert.ok(ctx.output.includes("MANUAL CLEANUP REQUIRED"));
      assert.ok(ctx.output.includes("Run prefix: " + prefix));
      assert.ok(
        ctx.output.some((line) =>
          line.includes("owner/" + ctx.id + "/original."),
        ),
      );
    },
  );
}

for (const behavior of [
  "metadata",
  "downloadable",
  "listed",
  "cleanup-failure",
  "busy",
])
  test("rejected upload reconciliation: " + behavior, async () => {
    const ctx = limitContext(false, behavior);
    await assert.rejects(checkLimit(ctx, false));
    assert.deepEqual(ctx.failures, behavior === "busy" ? [] : [LIMIT_FAILURE]);
    assert.ok(ctx.sources.has(ctx.id));
    assert.equal(ctx.security.report().length, 1);
    assert.ok(!ctx.output.join("").includes("private sentinel"));
  });

test("owner positive control and both direct post-retirement denials use the exact path", async () => {
  const ctx = context(),
    users = [];
  ctx.request = async (_base, path, { user }) => {
    assert.equal(
      path,
      "/storage/v1/object/authenticated/academic-sources/" + source.object_key,
    );
    users.push(user);
    return users.length === 1
      ? { ok: true, bytes: new Uint8Array(3) }
      : forbidden;
  };
  await checkLiveObject(ctx, source);
  await checkDeletedObject(ctx, source, true);
  assert.deepEqual(users, ["A", "A", "B"]);
  await assert.rejects(checkLiveObject(ctx, source), SafeError);
  assert.deepEqual(ctx.failures, []);
});

for (const allowed of ["A", "B", "transport"])
  test("deleted file fails closed for " + allowed, async () => {
    const ctx = context(),
      users = [];
    ctx.request = async (_base, _path, { user }) => {
      users.push(user);
      if (allowed === "transport" && user === "A")
        throw new Error("private sentinel");
      return user === allowed ? ok("private sentinel") : forbidden;
    };
    await assert.rejects(checkDeletedObject(ctx, source, true), SafeError);
    assert.deepEqual(users, ["A", "B"]);
    if (allowed !== "transport") {
      assert.deepEqual(ctx.failures, [WRITE_ALLOWED]);
      assert.equal(ctx.security.report().length, 1);
      assert.ok(ctx.output.includes("MANUAL CLEANUP REQUIRED"));
      assert.ok(!ctx.output.join("").includes("private sentinel"));
    }
  });

test("shared deletion requires all live evidence and run ownership, even after a lost review receipt", async () => {
  const ctx = context();
  const event = {
    ...scope,
    id: "event",
    title: prefix + "-holiday",
    supporting_sources: 2,
  };
  const plan = { source_id: source.id, events: [event] };
  const evidence = [source.id, "second"].map((source_id) => ({
    ...scope,
    source_id,
    event_id: event.id,
    source_deleted: false,
  }));
  ctx.rest = async (table, { query }) => {
    assert.equal(table, "event_evidence");
    assert.equal(query.event_id, "eq.event");
    return ok(evidence);
  };
  for (const row of evidence) {
    ctx.sources.set(row.source_id, {});
    ctx.track("academic_sources", row.source_id);
  }
  assert.equal(await confirmEventScope(ctx, source.id, plan), true);
  assert.ok(ctx.created.get("academic_events").has(event.id));
  for (const patch of [
    { user_id: "other" },
    { semester_id: "other" },
    { supporting_sources: 3 },
    { title: "external" },
  ])
    await assert.rejects(
      confirmEventScope(ctx, source.id, {
        ...plan,
        events: [{ ...event, ...patch }],
      }),
      SafeError,
    );
  evidence[1].source_id = "untracked";
  await assert.rejects(confirmEventScope(ctx, source.id, plan), SafeError);
});

test("delete-events removes both PDFs, including the withdrawn event, and fails on surviving rows", async () => {
  const ctx = context(),
    plans = [];
  ctx.cleanupSource = async (id, options) => plans.push({ id, ...options });
  const parent = { source, holiday: { id: "holiday" } };
  const revision = {
    source: { id: "revised" },
    exam: { id: "exam" },
    closure: { id: "closure" },
  };
  ctx.rest = async (table, { query }) => {
    assert.equal(table, "academic_events");
    assert.deepEqual(query, {
      user_id: "eq.owner",
      semester_id: "eq.term",
      select: "id",
    });
    return ok([]);
  };
  await deleteCalendars(ctx, parent, revision);
  assert.deepEqual(plans, [
    {
      id: "revised",
      action: "delete",
      expectedEvents: ["exam", "closure"],
      both: true,
    },
    { id: "source", action: "delete", expectedEvents: ["holiday"], both: true },
  ]);
  ctx.rest = async () => ok([{ id: "unexpected" }]);
  await assert.rejects(deleteCalendars(ctx, parent, revision), SafeError);
});
