import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { runAcceptance as runWithMode } from "./run.mjs";
import { Inconclusive, SafeError } from "./safety.mjs";
import { parseArgs } from "./config.mjs";
import { checkLimit } from "./m7-files.mjs";
import { comparisonName, runM7 as runM7Checks } from "./m7.mjs";
const { Response } = globalThis;
// The pre-existing security/cleanup matrix deliberately exercises the optional
// existing-account path. Provisioning/default-mode lifecycle has separate tests.
const runAcceptance = (env, options = {}) =>
  runWithMode(env, { existingAccounts: true, ...options });

const ownerA = "00000000-0000-4000-8000-000000000001";
const ownerB = "00000000-0000-4000-8000-000000000002";
const semester = "00000000-0000-4000-8000-000000000003";
const sourceId = "00000000-0000-4000-8000-000000000004";
function env(overrides = {}) {
  const ref = "abcdefghijklmnopqrst";
  return {
    ACCEPTANCE_ENV: "dev",
    ACCEPTANCE_ALLOWED_PROJECT_REF: ref,
    ACCEPTANCE_SUPABASE_URL: `https://${ref}.supabase.co`,
    ACCEPTANCE_SUPABASE_ANON_KEY: "sb_publishable_synthetic_test_only",
    ACCEPTANCE_API_URL: "http://127.0.0.1:3001",
    TEST_USER_A_EMAIL: "synthetic-a@example.invalid",
    TEST_USER_B_EMAIL: "synthetic-b@example.invalid",
    TEST_USER_A_PASSWORD: "synthetic-password-a",
    TEST_USER_B_PASSWORD: "synthetic-password-b",
    ...overrides,
  };
}

test("runtime guard rejects production before any mocked network call", async () => {
  const fetch = mock.fn();
  await assert.rejects(
    runAcceptance(env({ NODE_ENV: "production" }), {
      fetchImpl: fetch,
      write() {},
    }),
    SafeError,
  );
  assert.equal(fetch.mock.callCount(), 0);
});

test("authentication failure emits sanitized failure and no fabricated fixture retention", async () => {
  const output = [];
  const result = await runAcceptance(env(), {
    fetchImpl: async () =>
      Response.json({ message: "synthetic-password-a" }, { status: 400 }),
    write: (line) => output.push(line),
  });
  assert.equal(result.pass, false);
  assert.ok(
    output.some(
      (line) => line === "retained by design: 0 (no fixture data created)",
    ),
  );
  assert.ok(!output.join("\n").includes("synthetic-password-a"));
  assert.ok(!output.join("\n").includes("example.invalid"));
});

function backend(behavior = {}) {
  const state = {
    source: null,
    bytes: null,
    calls: [],
    cleanup: false,
    roguePath: null,
    putBytes: null,
    sourceMissing: false,
    deletedObjectReads: 0,
  };
  const fetch = async (url, options) => {
    const path = url.pathname;
    const method = options.method;
    const auth = options.headers.get("Authorization");
    state.calls.push({ path, method, auth, body: options.body });
    if (path === "/auth/v1/token") {
      const body = JSON.parse(options.body);
      const who = body.email.startsWith("synthetic-a") ? "a" : "b";
      return Response.json({
        user: { id: who === "a" ? ownerA : ownerB },
        access_token: "synthetic-token-" + who,
        refresh_token: "synthetic-refresh-" + who,
      });
    }
    if (path === "/auth/v1/logout") return new Response(null, { status: 204 });
    if (path === "/rest/v1/profiles")
      return Response.json([
        { id: auth === "Bearer synthetic-token-a" ? ownerA : ownerB },
      ]);
    if (
      path.startsWith("/v1/semesters/") &&
      path.endsWith("/sources") &&
      behavior.unauthorizedRead
    )
      return Response.json([]);
    if (path.startsWith("/v1/semesters/") && path.endsWith("/sources"))
      return Response.json({}, { status: 401 });
    if (path.startsWith("/v1/timetables/") && path.endsWith("/imports")) {
      const file = options.body.get("file");
      state.bytes = Buffer.from(await file.arrayBuffer());
      const id = options.headers.get("Idempotency-Key");
      state.source = {
        id,
        user_id: ownerA,
        semester_id: semester,
        original_filename: file.name,
        object_key: `${ownerA}/${id}/original.csv`,
        status: "ready",
        revision: 2,
      };
      return Response.json({ batch: { id }, rows: [] });
    }
    if (path === "/rest/v1/academic_sources")
      return Response.json(
        state.source && !state.sourceMissing ? [state.source] : [],
      );
    if (path.startsWith("/v1/sources/")) {
      if (auth === "Bearer synthetic-token-b") {
        if (behavior.apiReadAllowed && method === "GET")
          return new Response(state.bytes);
        if (method === "DELETE" && behavior.apiDeleteAllowed) {
          if (behavior.apiDeleteLosesMetadata) state.sourceMissing = true;
          if (behavior.apiDeleteRetiresSource) {
            state.source.status = "deleted";
            state.source.original_filename = null;
            state.source.revision++;
          }
          return Response.json({ ...state.source });
        }
        if (method === "DELETE" && behavior.deniedDeleteMutatesMetadata) {
          state.source.revision++;
          state.ownerReadFails = true;
        }
        return Response.json({}, { status: 404 });
      }
      if (path.endsWith("/deletion-plan"))
        return Response.json({
          source_id: state.source.id,
          source_revision: state.source.revision,
          events: [],
        });
      if (method === "DELETE") {
        if (behavior.cleanupFails) return Response.json({}, { status: 503 });
        state.source.status = "deleted";
        state.source.original_filename = null;
        state.source.revision++;
        return Response.json(state.source);
      }
      if (path.endsWith("/file")) {
        if (state.ownerReadFails)
          throw new Error("synthetic-token-a owner file read failed");
        if (state.putBytes && behavior.ownerFileBodyFailsAfterPut) {
          const response = new Response(state.bytes);
          response.arrayBuffer = async () => {
            throw new Error("synthetic-token-a unreadable owner body");
          };
          return response;
        }
        if (behavior.retiredApiReadable && state.source.status === "deleted")
          return new Response(state.bytes);
        return state.sourceMissing || state.source.status === "deleted"
          ? Response.json({}, { status: 409 })
          : new Response(state.bytes);
      }
    }
    if (path.startsWith("/storage/v1/object/authenticated/")) {
      if (
        behavior.transientB &&
        auth === "Bearer synthetic-token-b" &&
        state.source.status === "deleted" &&
        !state.servedToB
      ) {
        state.servedToB = true;
        return new Response(state.bytes, {
          headers: { "CF-Cache-Status": "HIT", Age: "1" },
        });
      }
      if (behavior.directReadAllowed && state.source.status === "ready")
        return new Response(state.bytes);
      if (
        auth === "Bearer synthetic-token-a" &&
        state.source.status === "deleted"
      ) {
        state.deletedObjectReads++;
        if (behavior.deletedObjectReadFails)
          throw new Error("synthetic-token-a cleanup verification failed");
      }
      if (
        (behavior.deletedObjectStillDownloads ||
          state.deletedObjectReads <= behavior.ownerCachedReads ||
          (behavior.deletedObjectReappears && state.deletedObjectReads > 1)) &&
        auth === "Bearer synthetic-token-a" &&
        state.source.status === "deleted"
      )
        return new Response(state.bytes);
      return Response.json({}, { status: 403 });
    }
    if (path === "/storage/v1/object/list/academic-sources")
      return Response.json(
        behavior.listAllowed ? [{ name: "original.csv" }] : [],
      );
    if (
      path.startsWith("/storage/v1/object/academic-sources") &&
      method === "POST"
    ) {
      if (behavior.insertAllowed) {
        state.roguePath = path.slice(
          "/storage/v1/object/academic-sources/".length,
        );
        if (behavior.insertLostResponse)
          throw new Error("synthetic-token-b lost upload response");
        if (behavior.insertBadJson)
          return new Response("synthetic-token-b malformed response", {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        if (behavior.insertBodyFails) {
          const response = Response.json({ Key: state.roguePath });
          response.arrayBuffer = async () => {
            throw new Error("synthetic-token-b response stream failed");
          };
          return response;
        }
        return Response.json({ Key: state.roguePath });
      }
      return Response.json({}, { status: 403 });
    }
    if (
      path.startsWith("/storage/v1/object/academic-sources/") &&
      method === "PUT"
    ) {
      state.putBytes = Buffer.from(options.body);
      return behavior.updateAllowed
        ? Response.json({ Key: path })
        : Response.json({}, { status: 403 });
    }
    if (path === "/storage/v1/object/academic-sources" && method === "DELETE") {
      if (behavior.storageDeleteAllowed)
        return Response.json([{ name: state.source.object_key }]);
      return Response.json([]);
    }
    throw new Error("Unexpected mock route");
  };
  return { state, fetch };
}

test("CSV/API/Storage workflow checks no-op delete responses and finally inventories tombstones", async () => {
  const { state, fetch } = backend();
  const output = [];
  const result = await runAcceptance(env(), {
    fetchImpl: fetch,
    write: (line) => output.push(line),
    coverageSteps: {
      async prepareCoverage(ctx) {
        ctx.scope = {
          semester,
          section: "synthetic-section",
          version: "synthetic-version",
          sectionLabel: ctx.prefix + "-Acceptance Section",
        };
      },
      async runCoverage() {},
      async cleanupCoverage() {
        state.cleanup = true;
      },
      async retainedCoverage() {
        return { total: 1, counts: { academic_sources: 1 } };
      },
    },
  });
  assert.equal(result.pass, true, output.join("\n"));
  assert.equal(state.cleanup, true);
  assert.equal(state.source.status, "deleted");
  assert.ok(state.bytes.toString().includes(result.prefix + " Synthetic lab"));
  assert.ok(state.bytes.toString().includes("Acceptance Section"));
  assert.ok(output.includes("retained by design: 1 (academic_sources=1)"));
  assert.equal(
    state.calls.filter((call) => call.path === "/auth/v1/logout").length,
    2,
  );
  for (const secret of [
    "example.invalid",
    "synthetic-password",
    "synthetic-token",
    "synthetic-refresh",
  ])
    assert.ok(!output.join("\n").includes(secret));
});

async function securityScenario(
  behavior,
  coverageOverrides = {},
  options = {},
) {
  const { state, fetch } = backend(behavior);
  const output = [];
  const result = await runAcceptance(env(), {
    ...options,
    fetchImpl: fetch,
    write: (line) => output.push(line),
    coverageSteps: {
      async prepareCoverage(ctx) {
        ctx.scope = {
          semester,
          section: "synthetic-section",
          version: "synthetic-version",
          sectionLabel: ctx.prefix + "-Acceptance Section",
        };
      },
      async runCoverage() {},
      async cleanupCoverage() {
        state.cleanup = true;
      },
      async retainedCoverage() {
        return { total: 1, counts: { academic_sources: 1 } };
      },
      ...coverageOverrides,
    },
  });
  return { state, output, result };
}

test("M7 and existing accounts use the same guards before any network request", async () => {
  const flags = parseArgs(["--m7", "--existing-accounts"]);
  assert.equal(flags.m7, true);
  assert.equal(flags.existingAccounts, true);
  const fetchImpl = mock.fn();
  for (const [environment, options] of [
    [env({ ACCEPTANCE_ENV: "production" }), flags],
    [env({ ACCEPTANCE_ALLOWED_PROJECT_REF: "mismatched" }), flags],
    [env(), { ...flags, authOnly: true }],
  ])
    await assert.rejects(
      runWithMode(environment, { ...options, fetchImpl }),
      SafeError,
    );
  assert.equal(fetchImpl.mock.callCount(), 0);
});

for (const outcome of ["PASS", "INCONCLUSIVE", "FAIL"])
  test(
    "M7 runs after isolation, preserves cleanup and reports " + outcome,
    async () => {
      const order = [];
      let prefix;
      const { result, output, state } = await securityScenario(
        {},
        {
          async runCoverage(ctx) {
            prefix = ctx.prefix;
            order.push("isolation");
          },
          async inspectCoverage() {
            order.push("inspect");
          },
          async runM7(ctx) {
            order.push("M7");
            assert.equal(ctx.prefix, prefix);
            assert.equal(ctx.csvImport.batch.id, ctx.csvSource.id);
            assert.equal(ctx.csvSource.status, "ready");
            await ctx.check(comparisonName, async () => {});
            await ctx.check("M7 OCR accuracy", async () => {
              if (outcome !== "PASS")
                throw new Inconclusive(
                  "OCR matches 2/3 (66.7%), threshold 80%",
                );
            });
            if (outcome === "FAIL")
              await ctx.check("M7 mock error", () => {
                throw new Error("response omitted sentinel");
              });
          },
        },
        parseArgs(["--m7", "--existing-accounts"]),
      );
      assert.deepEqual(order, ["isolation", "inspect", "M7", "inspect"]);
      assert.equal(result.status, outcome);
      assert.equal(result.pass, outcome === "PASS");
      assert.ok(output.at(-1).startsWith("Summary | " + outcome + " |"));
      assert.equal(
        output.some((line) => line.includes("INCONCLUSIVE | M7 OCR accuracy")),
        outcome !== "PASS",
      );
      assert.equal(state.cleanup, true);
      assert.equal(state.source.status, "deleted");
      assert.ok(output.includes("retained by design: 1 (academic_sources=1)"));
      assert.ok(
        !/synthetic-(password|token|refresh)|@|omitted sentinel|sb_publishable/.test(
          output.join("\n"),
        ),
      );
    },
  );

for (const breach of [
  "updateAllowed",
  "unauthorizedRead",
  "apiReadAllowed",
  "directReadAllowed",
  "listAllowed",
])
  test(
    "M7 requires manual verification after an isolation breach: " + breach,
    async () => {
      const runM7 = mock.fn();
      const { result, output, state } = await securityScenario(
        { [breach]: true },
        { runM7 },
        { m7: true },
      );
      assert.equal(runM7.mock.callCount(), 0);
      assert.ok(output.at(-1).includes(comparisonName));
      assert.equal(state.cleanup, true);
      assert.equal(result.status, "FAIL");
      assert.ok(
        output.some((line) =>
          line.startsWith("FAIL | SECURITY: write was allowed"),
        ),
      );
      assert.ok(output.includes("MANUAL CLEANUP REQUIRED"));
      assert.ok(output.includes("Run prefix: " + result.prefix));
    },
  );

for (const action of ["keep", "delete"])
  test(
    "M7 sends the exact " +
      action +
      " plan and verifies both users after retirement",
    async () => {
      const reads = [];
      let receipt;
      const { result } = await securityScenario(
        {},
        {
          async runM7(ctx) {
            const original = {
              api: ctx.api,
              rest: ctx.rest,
              request: ctx.request,
            };
            const id = sourceId;
            const source = {
              ...ctx.csvSource,
              id,
              object_key: ownerA + "/" + id + "/original.pdf",
              size_bytes: 3,
            };
            const event = {
              id: "holiday",
              user_id: ownerA,
              semester_id: semester,
              title: ctx.prefix + "-holiday",
              revision: 7,
              supporting_sources: 2,
            };
            ctx.track("academic_sources", id);
            ctx.sources.set(id, source);
            ctx.rest = async (table) => {
              if (table === "academic_sources")
                return { ok: true, data: [source] };
              assert.equal(table, "event_evidence");
              return {
                ok: true,
                data: [id, ctx.csvSource.id].map((source_id) => ({
                  source_id,
                  semester_id: semester,
                  user_id: ownerA,
                  event_id: event.id,
                  source_deleted: false,
                })),
              };
            };
            ctx.api = async (path, opts) => {
              if (path.endsWith("/deletion-plan"))
                return {
                  ok: true,
                  data: { source_id: id, source_revision: 2, events: [event] },
                };
              assert.equal(opts.method, "DELETE");
              assert.equal(path, "/v1/sources/" + id);
              receipt = opts.body;
              source.status = "deleted";
              return { ok: true };
            };
            ctx.request = async (_base, path, { user }) => {
              assert.ok(path.endsWith("/" + source.object_key));
              reads.push(user);
              return source.status === "ready"
                ? { ok: true, bytes: new Uint8Array(3) }
                : { ok: false, status: 403 };
            };
            try {
              await ctx.check(comparisonName, async () => {});
              await ctx.cleanupSource(id, {
                action,
                expectedEvents: [event.id],
                both: true,
              });
            } finally {
              ctx.sources.delete(id);
              Object.assign(ctx, original);
            }
          },
        },
        { m7: true },
      );
      assert.equal(result.pass, true);
      assert.deepEqual(reads, ["A", "A", "B"]);
      assert.deepEqual(receipt, {
        revision: 2,
        keep_imported_classes: true,
        event_action: action,
        event_revisions: [{ id: "holiday", revision: 7 }],
        delete_shared_confirmed: action === "delete",
      });
    },
  );

for (const seconds of [40, 70])
  test(
    "M7 completes cleanup once without a manual failure after " +
      seconds +
      "s of owner caching",
    async () => {
      let now = 0;
      const { result, output, state } = await securityScenario(
        { ownerCachedReads: seconds / 10 },
        {
          async runM7(ctx) {
            await ctx.check(comparisonName, async () => {});
          },
        },
        {
          m7: true,
          deletionClock: {
            now: () => now,
            wait: async (ms) => {
              now += ms;
            },
          },
        },
      );
      assert.equal(result.status, "PASS");
      assert.equal(result.manualRequired, false);
      assert.equal(now, seconds * 1000);
      assert.equal(state.deletedObjectReads, seconds / 10 + 1);
      assert.equal(
        output.filter((line) => line.startsWith("Storage | Account B")).length,
        state.deletedObjectReads,
      );
      assert.equal(
        output.filter((line) => line.startsWith("PASS | Storage cleanup"))
          .length,
        1,
      );
      assert.equal(
        output.filter((line) => line.startsWith("WARN |")).length,
        seconds > 60 ? 1 : 0,
      );
      assert.ok(
        output.some(
          (line) => line.includes("CSV API") && line.includes("+0s | HTTP 409"),
        ),
      );
      assert.ok(
        output.some((line) =>
          line.includes("Dashboard > Storage > academic-sources"),
        ),
      );
      assert.ok(!output.includes("MANUAL CLEANUP REQUIRED"));
      assert.equal(state.cleanup, true);
    },
  );

for (const behavior of ["deletedObjectStillDownloads", "retiredApiReadable"])
  test(
    "M7 counts one failure and preserves the cleanup identity for " + behavior,
    async () => {
      let now = 0;
      const { result, output, state } = await securityScenario(
        { [behavior]: true },
        {
          async runM7(ctx) {
            await ctx.check(comparisonName, async () => {});
          },
        },
        {
          m7: true,
          deletionClock: {
            now: () => now,
            wait: async (ms) => {
              now += ms;
            },
          },
        },
      );
      const api = behavior === "retiredApiReadable";
      assert.equal(state.deletedObjectReads, api ? 1 : 10);
      assert.equal(
        output.filter((line) =>
          line.startsWith("Storage | Account A | CSV API"),
        ).length,
        1,
      );
      assert.equal(state.cleanup, true);
      assert.equal(now, api ? 0 : 90_000);
      assert.equal(result.manualRequired, true);
      assert.equal(result.status, "FAIL");
      assert.equal(result.results.filter((r) => !r.pass).length, 1);
      assert.equal(
        output.filter((line) => line.startsWith("FAIL |")).length,
        1,
      );
      assert.ok(
        output.some(
          (line) =>
            line.includes("Account A") &&
            line.includes(
              api
                ? "retired CSV still readable through the API"
                : "(persistent)",
            ),
        ),
      );
      assert.ok(
        !output.some((line) => line.includes("SECURITY: write was allowed")),
      );
      assert.equal(
        output.filter((line) => line.startsWith("Storage | Account B")).length,
        api ? 1 : 10,
      );
      assert.equal(
        output.filter((line) => line.includes(state.source.object_key)).length,
        1,
      );
      assert.ok(output.includes("MANUAL CLEANUP REQUIRED"));
      assert.ok(output.at(-1).includes("1 failure;"));
    },
  );

test("M7 counts two exposed accounts once each with one cleanup entry even when B loses access", async () => {
  let now = 0;
  const { result, output, state } = await securityScenario(
    { deletedObjectStillDownloads: true, transientB: true },
    {
      async runM7(ctx) {
        await ctx.check(comparisonName, async () => {});
      },
    },
    {
      m7: true,
      deletionClock: {
        now: () => now,
        wait: async (ms) => {
          now += ms;
        },
      },
    },
  );
  const failed = output.filter((line) => line.startsWith("FAIL |"));
  assert.equal(failed.length, 2);
  assert.match(failed[0], /Account A .*persistent/);
  assert.match(
    failed[1],
    /Account B .*CRITICAL: another account could read it/,
  );
  assert.equal(result.status, "FAIL");
  assert.ok(output.at(-1).includes("2 failures;"));
  assert.equal(
    output.filter((line) => line.startsWith("Storage | Account B")).length,
    10,
  );
  assert.ok(
    output.some((line) =>
      /Account B .*HTTP 200 .*age=1 .*cf-cache-status=HIT/.test(line),
    ),
  );
  assert.equal(
    output.filter((line) => line.includes(state.source.object_key)).length,
    1,
  );
  assert.equal(state.cleanup, true);
});

test("M7 blocked comparison is named in the summary even after a hard keep-events failure", async () => {
  const { result, output, state } = await securityScenario(
    {},
    {
      async runM7(ctx) {
        // Exercise real M7 sequencing and reporting, substituting only the
        // fixture steps that would otherwise need a calendar backend.
        const check = ctx.check;
        ctx.check = async (name, work) => {
          if (name === comparisonName) return check(name, work);
          if (name === "M7 delete source and retain accepted events")
            return check(name, () => {
              throw new SafeError("Keep failed.");
            });
          return check(name, async () => {});
        };
        try {
          await runM7Checks(ctx);
        } finally {
          ctx.check = check;
        }
      },
    },
    { m7: true },
  );
  assert.equal(result.status, "FAIL");
  assert.equal(
    result.results.filter((r) => !r.pass && !r.inconclusive).length,
    1,
  );
  assert.equal(
    result.results.filter((r) => r.inconclusive && r.name === comparisonName)
      .length,
    1,
  );
  assert.ok(
    output.some((line) =>
      line.startsWith(
        "INCONCLUSIVE | " + comparisonName + " | Keep-events deletion",
      ),
    ),
  );
  assert.ok(output.at(-1).includes(comparisonName));
  assert.equal(state.cleanup, true);
});

test("M7 accepted limit probe is retired via the API and remains a hard failure with a cleanup block", async () => {
  let retired = false;
  const { result, output, state } = await securityScenario(
    {},
    {
      async runM7(ctx) {
        const original = { api: ctx.api, rest: ctx.rest, request: ctx.request };
        let row;
        ctx.api = async (path, opts) => {
          if (path.endsWith("/sources") && opts?.method === "POST") {
            const id = opts.headers["Idempotency-Key"];
            row = {
              ...ctx.csvSource,
              id,
              original_filename: opts.body.get("file").name,
              object_key: ownerA + "/" + id + "/original.txt",
            };
            return { ok: true, data: row };
          }
          if (path.endsWith("/" + row.id + "/deletion-plan"))
            return {
              ok: true,
              data: { source_id: row.id, source_revision: 2, events: [] },
            };
          if (path.endsWith("/" + row.id) && opts?.method === "DELETE") {
            retired = true;
            row.status = "deleted";
            return { ok: true };
          }
          return original.api(path, opts);
        };
        ctx.rest = async (table, opts) =>
          table === "academic_sources" && opts.query.id === "eq." + row.id
            ? { ok: true, data: [row] }
            : original.rest(table, opts);
        await ctx.check("M7 unsupported file", () => checkLimit(ctx, false));
      },
    },
    { m7: true },
  );
  assert.equal(retired, true);
  assert.equal(state.cleanup, true);
  assert.equal(result.status, "FAIL");
  assert.ok(
    output.some((line) => line.startsWith("FAIL | LIMIT NOT ENFORCED")),
  );
  assert.ok(output.includes("MANUAL CLEANUP REQUIRED"));
  assert.ok(output.some((line) => line.includes("original.txt")));
  assert.ok(output.includes("retained by design: 1 (academic_sources=1)"));
  assert.ok(
    !/synthetic-(password|token|refresh)|@|sb_publishable/.test(
      output.join("\n"),
    ),
  );
});

test("direct INSERT success stays a security failure and exact-path manual residual despite filtered reads", async () => {
  const { result, state, output } = await securityScenario({
    insertAllowed: true,
  });
  assert.equal(result.pass, false);
  assert.equal(result.manualRequired, true);
  assert.ok(
    result.results.some(
      (row) => row.name === "SECURITY: write was allowed" && !row.pass,
    ),
  );
  assert.ok(output.includes("MANUAL CLEANUP REQUIRED"));
  assert.ok(output.some((line) => line.includes(state.roguePath)));
  assert.ok(output.includes("retained by design: 1 (academic_sources=1)"));
  const rogueDelete = state.calls.filter(
    (call) =>
      call.method === "DELETE" &&
      typeof call.body === "string" &&
      call.body.includes(state.roguePath),
  );
  assert.equal(
    rogueDelete.length,
    0,
    "Client DELETE cannot prove rogue-object cleanup",
  );
  assert.equal(
    state.source.status,
    "deleted",
    "Supported owner source cleanup still runs",
  );
});

test("direct INSERT success remains hard-failed when supported cleanup also fails", async () => {
  const { result, state, output } = await securityScenario({
    insertAllowed: true,
    cleanupFails: true,
  });
  assert.equal(result.pass, false);
  assert.equal(result.manualRequired, true);
  assert.ok(
    result.results.some(
      (row) => row.name === "SECURITY: write was allowed" && !row.pass,
    ),
  );
  assert.ok(output.some((line) => line.includes(state.roguePath)));
  assert.ok(output.some((line) => line.includes(state.source.object_key)));
  assert.equal(
    state.calls.filter((call) => call.path === "/auth/v1/logout").length,
    2,
  );
});

test("lost direct-upload response leaves an exact-path manual item instead of trusting hidden reads", async () => {
  const { result, state, output } = await securityScenario({
    insertAllowed: true,
    insertLostResponse: true,
  });
  assert.equal(result.pass, false);
  assert.equal(result.manualRequired, true);
  assert.ok(output.includes("MANUAL CLEANUP REQUIRED"));
  assert.ok(output.some((line) => line.includes(state.roguePath)));
  assert.ok(!output.join("\n").includes("synthetic-token-b"));
});

for (const [label, behavior] of [
  ["UPDATE", { updateAllowed: true }],
  ["direct DELETE", { storageDeleteAllowed: true }],
  ["API DELETE", { apiDeleteAllowed: true }],
]) {
  test(`unexpected ${label} success survives successful source cleanup`, async () => {
    const { result, state, output } = await securityScenario(behavior);
    assert.equal(result.pass, false);
    assert.ok(
      result.results.some(
        (row) => row.name === "SECURITY: write was allowed" && !row.pass,
      ),
    );
    assert.equal(state.source.status, "deleted");
    assert.equal(
      result.manualRequired,
      false,
      "Positive source cleanup resolves only its source-bound residues",
    );
    assert.ok(
      Buffer.from(state.putBytes).equals(state.bytes),
      "UPDATE probe uses unchanged synthetic bytes",
    );
    assert.ok(
      output.some((line) => line.includes("SECURITY: write was allowed")),
    );
  });
  test(`unexpected ${label} success remains failed when cleanup fails`, async () => {
    const { result, state, output } = await securityScenario({
      ...behavior,
      cleanupFails: true,
    });
    assert.equal(result.pass, false);
    assert.equal(result.manualRequired, true);
    assert.ok(
      result.results.some(
        (row) => row.name === "SECURITY: write was allowed" && !row.pass,
      ),
    );
    assert.ok(output.includes("MANUAL CLEANUP REQUIRED"));
    assert.ok(output.some((line) => line.includes(state.source.object_key)));
    assert.equal(
      state.calls.filter((call) => call.path === "/auth/v1/logout").length,
      2,
    );
  });
}

test("lost source metadata never resolves a possible orphaned private object", async () => {
  const { result, state, output } = await securityScenario({
    apiDeleteAllowed: true,
    apiDeleteLosesMetadata: true,
  });
  assert.equal(result.pass, false);
  assert.equal(result.manualRequired, true);
  assert.ok(
    result.results.some(
      (row) => row.name === "SECURITY: write was allowed" && !row.pass,
    ),
  );
  assert.ok(output.includes("MANUAL CLEANUP REQUIRED"));
  assert.ok(output.some((line) => line.includes(state.source.object_key)));
  assert.equal(
    state.putBytes,
    null,
    "An absent source must never receive a direct PUT",
  );
});

test("retired source prevents later PUT or DELETE probes from recreating its object", async () => {
  const { result, state } = await securityScenario({
    apiDeleteAllowed: true,
    apiDeleteRetiresSource: true,
  });
  assert.equal(result.pass, false);
  assert.ok(
    result.results.some(
      (row) => row.name === "SECURITY: write was allowed" && !row.pass,
    ),
  );
  assert.equal(state.putBytes, null);
  assert.equal(
    state.calls.filter(
      (call) =>
        call.path.startsWith("/storage/v1/object/academic-sources") &&
        ["PUT", "DELETE"].includes(call.method),
    ).length,
    0,
  );
});

test("a tombstone does not resolve cleanup when the deleted original still downloads", async () => {
  const { result, state, output } = await securityScenario({
    deletedObjectStillDownloads: true,
  });
  assert.equal(result.pass, false);
  assert.equal(result.manualRequired, true);
  assert.equal(state.source.status, "deleted");
  assert.ok(output.includes("MANUAL CLEANUP REQUIRED"));
  assert.ok(output.some((line) => line.includes(state.source.object_key)));
});

for (const behavior of ["deletedObjectReadFails", "deletedObjectReappears"])
  test(`source cleanup ${behavior} preserves or revives exact-path manual reconciliation`, async () => {
    const { result, state, output } = await securityScenario({
      [behavior]: true,
    });
    assert.equal(result.pass, false);
    assert.equal(result.manualRequired, true);
    assert.equal(state.source.status, "deleted");
    assert.ok(output.includes("MANUAL CLEANUP REQUIRED"));
    assert.ok(output.some((line) => line.includes(state.source.object_key)));
    assert.equal(
      state.calls.filter((call) => call.path === "/auth/v1/logout").length,
      2,
    );
  });

test("metadata mutation is hard-failed before a later original read throws", async () => {
  const { result, output } = await securityScenario({
    deniedDeleteMutatesMetadata: true,
  });
  assert.equal(result.pass, false);
  assert.ok(
    result.results.some(
      (row) => row.name === "SECURITY: write was allowed" && !row.pass,
    ),
  );
  assert.ok(
    output.some((line) => line.includes("SECURITY: write was allowed")),
  );
});

test("an unreadable owner body is uncertain evidence, not fabricated proof of mutation", async () => {
  const { result } = await securityScenario({
    ownerFileBodyFailsAfterPut: true,
  });
  assert.equal(result.pass, false);
  assert.equal(
    result.results.some((row) => row.name === "SECURITY: write was allowed"),
    false,
  );
});

for (const failure of ["insertBadJson", "insertBodyFails"])
  test(`a confirmed direct INSERT 200 with ${failure} remains a hard security failure`, async () => {
    const { result, state, output } = await securityScenario({
      insertAllowed: true,
      [failure]: true,
    });
    assert.equal(result.pass, false);
    assert.equal(result.manualRequired, true);
    assert.ok(
      result.results.some(
        (row) => row.name === "SECURITY: write was allowed" && !row.pass,
      ),
    );
    assert.ok(output.some((line) => line.includes(state.roguePath)));
    assert.ok(!output.join("\n").includes("synthetic-token-b"));
  });

test("full default provisioning still exercises CSV isolation and normal cleanup", async () => {
  const { state, fetch } = backend();
  const output = [];
  let provisioned = 0;
  const fetchImpl = async (url, options) => {
    if (url.pathname === "/auth/v1/signup") {
      const body = JSON.parse(options.body);
      const label = ++provisioned === 1 ? "a" : "b";
      assert.ok(body.email.endsWith("-" + label + "@example.com"));
      assert.ok(body.password.length >= 32);
      return Response.json({
        access_token: "synthetic-signup-token-" + label,
        refresh_token: "synthetic-signup-refresh-" + label,
        expires_in: 3600,
        user: { id: label === "a" ? ownerA : ownerB },
      });
    }
    if (url.pathname === "/auth/v1/token") {
      const body = JSON.parse(options.body);
      const label = body.email.endsWith("-a@example.com") ? "a" : "b";
      // Reuse the existing in-memory backend's A/B identity routing.
      return fetch(url, {
        ...options,
        body: JSON.stringify({
          ...body,
          email: "synthetic-" + label + "@example.invalid",
        }),
      });
    }
    return fetch(url, options);
  };
  const result = await runWithMode(env(), {
    fetchImpl,
    write: (line) => output.push(line),
    coverageSteps: {
      async prepareCoverage(ctx) {
        ctx.scope = {
          semester,
          section: "synthetic-section",
          version: "synthetic-version",
          sectionLabel: ctx.prefix + "-Acceptance Section",
        };
      },
      async runCoverage() {},
      async cleanupCoverage() {
        state.cleanup = true;
      },
      async retainedCoverage() {
        return { total: 1, counts: { academic_sources: 1 } };
      },
    },
  });
  assert.equal(result.pass, true, output.join("\n"));
  assert.equal(provisioned, 2);
  assert.equal(state.source.status, "deleted");
  assert.equal(state.cleanup, true);
  assert.equal(
    state.calls.filter((call) => call.path === "/auth/v1/logout").length,
    4,
  );
  assert.ok(
    output.includes(
      "throwaway accounts retained by design: 2, run prefix " + result.prefix,
    ),
  );
  assert.equal(output.join("\n").includes("@example.com"), false);
});

test("partial setup failure still cleans a reserved source and both sessions", async () => {
  const { state, fetch } = backend();
  const output = [];
  const result = await runAcceptance(env(), {
    fetchImpl: fetch,
    write: (line) => output.push(line),
    coverageSteps: {
      async prepareCoverage(ctx) {
        ctx.scope = { semester };
        state.source = {
          id: sourceId,
          user_id: ownerA,
          semester_id: semester,
          original_filename: ctx.prefix + "-synthetic.csv",
          object_key: `${ownerA}/${sourceId}/original.csv`,
          status: "ready",
          revision: 2,
        };
        ctx.sources.set(sourceId, null);
        ctx.track("academic_sources", sourceId);
        throw new Error("synthetic-password-a");
      },
      async runCoverage() {
        assert.fail("Must not run after failed setup");
      },
      async cleanupCoverage() {
        state.cleanup = true;
      },
      async retainedCoverage() {
        return { total: 1, counts: { academic_sources: 1 } };
      },
    },
  });
  assert.equal(result.pass, false);
  assert.equal(state.cleanup, true);
  assert.equal(state.source.status, "deleted");
  assert.equal(
    state.calls.filter((call) => call.path === "/auth/v1/logout").length,
    2,
  );
  assert.ok(!output.join("\n").includes("synthetic-password-a"));
});

test("legacy registered source cleanup failures acquire an exact manual identity", async () => {
  const { state, fetch } = backend({ deletedObjectStillDownloads: true });
  const output = [];
  const result = await runAcceptance(env(), {
    fetchImpl: fetch,
    write: (line) => output.push(line),
    coverageSteps: {
      async prepareCoverage(ctx) {
        ctx.scope = { semester };
        state.source = {
          id: sourceId,
          user_id: ownerA,
          semester_id: semester,
          original_filename: ctx.prefix + "-synthetic.csv",
          object_key: `${ownerA}/${sourceId}/original.csv`,
          status: "ready",
          revision: 2,
        };
        state.bytes = Buffer.from("synthetic acceptance data");
        ctx.sources.set(sourceId, null);
        throw new SafeError("Stop partial synthetic setup");
      },
      async cleanupCoverage() {},
      async retainedCoverage() {
        return { total: 1, counts: { academic_sources: 1 } };
      },
    },
  });
  assert.equal(result.pass, false);
  assert.equal(result.manualRequired, true);
  assert.ok(output.includes("MANUAL CLEANUP REQUIRED"));
  assert.ok(output.some((line) => line.includes(state.source.object_key)));
});

test("source cleanup waits for an interrupted upload lease and retries retirement", async () => {
  const { state, fetch } = backend();
  let removals = 0;
  const result = await runAcceptance(env(), {
    fetchImpl: async (url, options) => {
      if (
        url.pathname.startsWith("/v1/sources/") &&
        options.method === "DELETE" &&
        options.headers.get("Authorization") === "Bearer synthetic-token-a"
      ) {
        removals++;
        if (removals === 1) {
          state.source.status = "deleting";
          state.source.upload_lease_until = new Date(
            Date.now() + 20,
          ).toISOString();
          state.source.revision++;
          return Response.json(state.source, { status: 202 });
        }
      }
      return fetch(url, options);
    },
    write() {},
    coverageSteps: {
      async prepareCoverage(ctx) {
        ctx.scope = {
          semester,
          section: "synthetic-section",
          version: "synthetic-version",
          sectionLabel: ctx.prefix + "-Acceptance Section",
        };
      },
      async runCoverage() {},
      async cleanupCoverage() {},
      async retainedCoverage() {
        return { total: 1, counts: { academic_sources: 1 } };
      },
    },
  });
  assert.equal(result.pass, true);
  assert.equal(removals, 2);
  assert.equal(state.source.status, "deleted");
});

test("cleanup refuses accepted events outside its run and reports unknown inventory honestly", async () => {
  const { state, fetch } = backend();
  const output = [];
  const result = await runAcceptance(env(), {
    fetchImpl: async (url, options) =>
      url.pathname.endsWith("/deletion-plan")
        ? Response.json({
            source_revision: 2,
            events: [{ id: "untracked-event", revision: 1 }],
          })
        : fetch(url, options),
    write: (line) => output.push(line),
    coverageSteps: {
      async prepareCoverage(ctx) {
        ctx.scope = { semester };
        state.source = {
          id: sourceId,
          user_id: ownerA,
          semester_id: semester,
          original_filename: ctx.prefix + "-synthetic.csv",
          object_key: `${ownerA}/${sourceId}/original.csv`,
          status: "ready",
          revision: 2,
        };
        ctx.sources.set(sourceId, state.source);
        throw new SafeError("Stop synthetic setup");
      },
      async cleanupCoverage() {},
      async retainedCoverage() {
        throw new Error("synthetic-secret");
      },
    },
  });
  assert.equal(result.pass, false);
  assert.equal(state.source.status, "ready");
  assert.equal(
    state.calls.filter((call) => call.method === "DELETE").length,
    0,
  );
  assert.ok(
    output.some((line) => line.startsWith("retained by design: unknown")),
  );
});
