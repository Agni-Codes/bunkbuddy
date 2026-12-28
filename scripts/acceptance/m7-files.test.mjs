import assert from "node:assert/strict";
import { test } from "node:test";
import { SafeError } from "./safety.mjs";
import { createRequest } from "./client.mjs";
import { createWriteAudit, LIMIT_FAILURE } from "./security.mjs";
import {
  DeletedObjectFailure,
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
    write: (line) => output.push(line),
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

function mockDownloads(outcomes) {
  const ctx = context(),
    calls = [],
    waits = [];
  let now = 0,
    busy = false,
    overlap = false;
  const clock = {
    now: () => now,
    async wait(ms) {
      waits.push(ms);
      now += ms;
    },
  };
  ctx.request = async (_base, _path, { user }) => {
    if (busy) overlap = true;
    busy = true;
    calls.push([user, now]);
    await Promise.resolve();
    busy = false;
    const status = outcomes[user].shift();
    if (status === "transport") throw new Error("private sentinel");
    return { status, ok: status === 200, bytes: new Uint8Array(3) };
  };
  return { ctx, calls, waits, clock, overlapped: () => overlap };
}

async function failedProbes(probes) {
  let failures;
  await assert.rejects(
    checkDeletedObject(probes.ctx, source, true, probes.clock),
    (error) => {
      assert.ok(error instanceof DeletedObjectFailure);
      failures = error.failures;
      return true;
    },
  );
  assert.equal(probes.overlapped(), false);
  assert.deepEqual(probes.ctx.failures, []); // No second security ledger failure.
  assert.ok(!probes.ctx.output.join("").includes("private sentinel"));
  return failures;
}

function pairedCalls(seconds) {
  return Array.from({ length: seconds / 10 + 1 }, (_, i) => [
    ["A", i * 10_000],
    ["B", i * 10_000],
  ]).flat();
}

for (const seconds of [0, 10, 40, 60, 70, 90]) {
  test(
    "owner denied at " + seconds + "s passes with a warning only above 60s",
    async () => {
      const polls = seconds / 10;
      const probes = mockDownloads({
        A: [...Array(polls).fill(200), 404],
        B: Array(polls + 1).fill(403),
      });
      await checkDeletedObject(probes.ctx, source, true, probes.clock);
      assert.equal(probes.overlapped(), false);
      assert.deepEqual(probes.calls, pairedCalls(seconds));
      assert.deepEqual(probes.waits, Array(polls).fill(10_000));
      assert.deepEqual(probes.ctx.failures, []);
      const output = probes.ctx.output;
      assert.equal(
        output.filter((line) => line.startsWith("WARN |")).length,
        seconds > 60 ? 1 : 0,
      );
      assert.ok(output.at(-1).startsWith("PASS | Storage cleanup"));
      assert.ok(
        output
          .at(-1)
          .includes(
            `Account A denied at ${seconds}s, Account B denied at every poll`,
          ),
      );
      assert.match(output.at(-1), /Dashboard > Storage > academic-sources/);
    },
  );
}

for (const exposure of [0, 2, 4]) {
  test(
    "B access is critical at poll " +
      exposure +
      " even when A is subsequently denied",
    async () => {
      const B = Array(5).fill(403);
      B[exposure] = 200;
      const probes = mockDownloads({ A: [200, 200, 200, 200, 404], B });
      assert.deepEqual(await failedProbes(probes), [
        "Account B | source source | CRITICAL: another account could read it",
      ]);
      assert.deepEqual(probes.calls, pairedCalls(40));
      assert.ok(!probes.ctx.output.some((line) => line.startsWith("PASS")));
    },
  );
}

test("A still readable at 90s fails once after ten paired checks", async () => {
  const probes = mockDownloads({
    A: Array(10).fill(200),
    B: Array(10).fill(404),
  });
  assert.deepEqual(await failedProbes(probes), [
    "Account A | source source | SECURITY: deleted object still readable (persistent)",
  ]);
  assert.deepEqual(probes.calls, pairedCalls(90));
  assert.deepEqual(probes.waits, Array(9).fill(10_000));
});

test("both exposed accounts are probed in order and receive exactly one failure each", async () => {
  const probes = mockDownloads({
    A: Array(10).fill(200),
    B: Array(10).fill(200),
  });
  const failures = await failedProbes(probes);
  assert.equal(failures.length, 2);
  assert.match(failures[0], /Account A .*persistent/);
  assert.match(failures[1], /Account B .*CRITICAL/);
  assert.deepEqual(probes.calls, pairedCalls(90));
});

test("a B transport error during polling cannot be erased by subsequent denials", async () => {
  const probes = mockDownloads({
    A: [200, 200, 403],
    B: [403, "transport", 404],
  });
  const failures = await failedProbes(probes);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /Account B .*denial could not be verified/);
  assert.deepEqual(probes.calls, pairedCalls(20));
});

test("a rate limit is not an owner denial", async () => {
  const probes = mockDownloads({ A: [200, 429], B: [403, 403] });
  const failures = await failedProbes(probes);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /Account A .*denial could not be verified/);
  assert.deepEqual(probes.calls, pairedCalls(10));
});

test("a transport error does not block the next account or imply disclosure", async () => {
  const probes = mockDownloads({ A: ["transport"], B: [403] });
  const failures = await failedProbes(probes);
  assert.deepEqual(probes.calls, [
    ["A", 0],
    ["B", 0],
  ]);
  assert.deepEqual(probes.waits, []);
  assert.deepEqual(failures, [
    "Account A | source source | Deleted object denial could not be verified within 90s.",
  ]);
  assert.match(probes.ctx.output[0], /HTTP unavailable .*bytes unknown/);
  assert.match(probes.ctx.output[1], /Account B .*HTTP 403 .*denied/);
});

test("only safe cache diagnostics survive the real request adapter, including on HTTP errors", async () => {
  const ctx = context();
  const headers = {
    "Cache-Control": "public, max-age=0, private-field=hidden",
    Age: "12",
    "CF-Cache-Status": "HIT",
    "Cache-Status": 'edge; fwd=uri-miss; ttl=19; key="private sentinel"',
    "Vendor-Cache-Status": "MISS",
    "X-Cache-Status": "https://example.invalid/path?secret=hidden",
    "X-Extra": "private sentinel",
    "Set-Cookie": "private sentinel",
    Location: "https://example.invalid/hidden",
  };
  ctx.request = createRequest(
    { supabaseUrl: "https://example.invalid", anonKey: "mock" },
    {},
    async () =>
      new globalThis.Response("private sentinel", { status: 403, headers }),
  );
  await checkDeletedObject(ctx, source, true);
  assert.equal(ctx.output.length, 3);
  assert.ok(ctx.output.at(-1).startsWith("PASS | Storage cleanup"));
  for (const [i, line] of ctx.output.slice(0, 2).entries()) {
    assert.ok(line.includes(i === 0 ? "Account A" : "Account B"));
    for (const expected of [
      "HTTP 403",
      "bytes 16",
      "cache-control=public, max-age=0",
      "age=12",
      "cf-cache-status=HIT",
      "cache-status=fwd=uri-miss, ttl=19",
      "other-cache-status=MISS",
    ])
      assert.ok(line.includes(expected));
    assert.doesNotMatch(
      line,
      /https|@|hidden|private sentinel|set-cookie|location|x-extra|secret|example\.invalid/i,
    );
  }
});

test("a 2xx receipt stays critical even when the response body cannot be read", async () => {
  const ctx = context();
  let count = 0,
    now = 0;
  ctx.request = createRequest(
    { supabaseUrl: "https://example.invalid", anonKey: "mock" },
    {},
    async () => {
      if (++count !== 2) return new globalThis.Response(null, { status: 404 });
      const response = new globalThis.Response(null, {
        status: 200,
        headers: { "cf-cache-status": "HIT" },
      });
      response.arrayBuffer = async () => {
        throw new Error("private sentinel");
      };
      return response;
    },
  );
  await assert.rejects(
    checkDeletedObject(ctx, source, true, {
      now: () => now,
      wait: async (ms) => {
        now += ms;
      },
    }),
    (e) =>
      e instanceof DeletedObjectFailure &&
      e.failures.length === 1 &&
      e.failures[0].includes("CRITICAL: another account could read it"),
  );
  assert.match(
    ctx.output[1],
    /Account B .*HTTP 200 .*bytes unknown .*cf-cache-status=HIT/,
  );
  assert.doesNotMatch(ctx.output.join(""), /private sentinel/);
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
