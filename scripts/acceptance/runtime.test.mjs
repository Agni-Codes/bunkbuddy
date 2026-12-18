import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { runAcceptance } from "./run.mjs";
import { SafeError } from "./safety.mjs";
const { Response } = globalThis;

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

function backend() {
  const state = { source: null, bytes: null, calls: [], cleanup: false };
  const fetch = async (url, options) => {
    const path = url.pathname;
    const method = options.method;
    const auth = options.headers.get("Authorization");
    state.calls.push({ path, method, auth });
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
      return Response.json(state.source ? [state.source] : []);
    if (path.startsWith("/v1/sources/")) {
      if (auth === "Bearer synthetic-token-b")
        return Response.json({}, { status: 404 });
      if (path.endsWith("/deletion-plan"))
        return Response.json({
          source_revision: state.source.revision,
          events: [],
        });
      if (method === "DELETE") {
        state.source.status = "deleted";
        state.source.original_filename = null;
        state.source.revision++;
        return Response.json(state.source);
      }
      if (path.endsWith("/file"))
        return state.source.status === "deleted"
          ? Response.json({}, { status: 409 })
          : new Response(state.bytes);
    }
    if (path.startsWith("/storage/v1/object/authenticated/"))
      return Response.json({}, { status: 403 });
    if (path === "/storage/v1/object/list/academic-sources")
      return Response.json([]);
    if (
      path.startsWith("/storage/v1/object/academic-sources") &&
      method === "POST"
    )
      return Response.json({}, { status: 403 });
    if (path === "/storage/v1/object/academic-sources" && method === "DELETE")
      return Response.json([]);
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
