import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { URL } from "node:url";
import {
  TABLES,
  SYNC_LIMIT,
  prepareCoverage,
  runCoverage,
  inspectCoverage,
  cleanupCoverage,
  retainedCoverage,
} from "./coverage.mjs";
import { SafeError } from "./safety.mjs";
import { createWriteAudit, WRITE_ALLOWED } from "./security.mjs";

function context(overrides = {}) {
  const results = [],
    output = [],
    calls = [];
  const ctx = {
    prefix: "acceptance-synthetic-test-only",
    users: { A: { id: "synthetic-owner-a" }, B: { id: "synthetic-owner-b" } },
    scope: { semester: "synthetic-semester" },
    created: new Map(),
    sources: new Map(),
    assert(condition, reason) {
      if (!condition) throw new SafeError(reason);
    },
    track(table, id) {
      if (!ctx.created.has(table)) ctx.created.set(table, new Set());
      ctx.created.get(table).add(id);
    },
    write(line) {
      output.push(line);
    },
    async check(name, work) {
      if (name === "Database fixture creation through permitted APIs")
        return true;
      try {
        await work();
        results.push({ name, pass: true });
        return true;
      } catch (error) {
        results.push({ name, pass: false, reason: error.message });
        return false;
      }
    },
    async rest(table, options = {}) {
      calls.push({ table, ...options });
      if (options.method === "POST" || options.method === "PATCH")
        return { ok: false, data: { code: "42501" } };
      if (options.user === "B" || table.startsWith("sync_"))
        return { ok: true, data: [] };
      const sample = {
        id: "synthetic-row",
        user_id: "synthetic-owner-a",
        subject_id: "synthetic-subject",
        component_id: "synthetic-component",
        event_id: "synthetic-event",
        source_id: "synthetic-source",
        new_entry_id: "synthetic-row-entry",
        batch_id: "synthetic-batch",
        row_number: 1,
        family_id: "synthetic-family",
        semester_id: "synthetic-semester",
      };
      if (table === "timetable_import_rows") delete sample.id;
      return { ok: true, data: [sample] };
    },
    ...overrides,
  };
  ctx.security = createWriteAudit({
    prefix: ctx.prefix,
    write: ctx.write,
    recordFailure(name, resource) {
      results.push({ name, resource, pass: false });
    },
  });
  return { ctx, results, output, calls };
}

test("31-table coverage inventory matches all five migration table declarations", async () => {
  const dir = new URL("../../supabase/migrations/", import.meta.url);
  const migrations = (await readdir(dir)).filter((file) =>
    file.endsWith(".sql"),
  );
  const expected = new Set();
  for (const file of migrations)
    for (const match of (await readFile(new URL(file, dir), "utf8")).matchAll(
      /create table public\.(\w+)/gi,
    ))
      expected.add(match[1]);
  assert.equal(migrations.length, 5);
  assert.equal(TABLES.length, 31);
  assert.equal(new Set(TABLES).size, TABLES.length);
  assert.deepEqual(new Set(TABLES), expected);
});

test("existing settings stop setup before fixture writes or a scope is reserved", async () => {
  const { ctx, calls } = context({ scope: null });
  await assert.rejects(prepareCoverage(ctx), /dedicated test account/i);
  assert.equal(ctx.scope, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].table, "academic_settings");
  assert.equal(calls[0].method, undefined);
});

test("all seeded reads need a positive control; both sync limits are explicit", async () => {
  const { ctx, results, output, calls } = context();
  await runCoverage(ctx);
  assert.equal(results.length, 93);
  assert.ok(results.every((r) => r.pass));
  for (const table of ["sync_runs", "sync_snapshots"]) {
    assert.ok(output.includes("LIMIT " + table + ": " + SYNC_LIMIT));
    assert.equal(
      calls.filter((c) => c.table === table && c.method === "POST").length,
      1,
    );
    assert.equal(
      calls.filter(
        (c) => c.table === table && c.method === "POST" && c.user !== "B",
      ).length,
      0,
    );
  }
  const rowProbe = calls.find(
    (c) => c.table === "timetable_import_rows" && c.method === "POST",
  );
  assert.equal("id" in rowProbe.body, false);
  assert.notEqual(rowProbe.body.new_entry_id, "synthetic-row-entry");
});

test("constraint errors never pass an insert-denial check", async () => {
  const { ctx, results } = context();
  const original = ctx.rest;
  ctx.rest = (table, options) =>
    table === "profiles" && options?.method === "POST"
      ? { ok: false, data: { code: "23505" } }
      : original(table, options);
  await runCoverage(ctx);
  assert.equal(
    results.find((r) => r.name === "Database profiles INSERT denial").pass,
    false,
  );
  assert.ok(results.find((r) => r.name === "Database profiles UPDATE denial"));
  assert.ok(!results.some((r) => r.name === WRITE_ALLOWED));
});

test("empty owner controls cannot pass seeded isolation and sync empty PATCH is not denial", async () => {
  const { ctx, results } = context();
  const original = ctx.rest;
  ctx.rest = (table, options) =>
    (table === "academic_events" && !options?.method) ||
    (table === "sync_runs" && options?.method === "PATCH")
      ? { ok: true, data: [] }
      : original(table, options);
  await runCoverage(ctx);
  assert.equal(
    results.find((r) => r.name === "Database academic_events read isolation")
      .pass,
    false,
  );
  assert.equal(
    results.find((r) => r.name === "Database sync_runs UPDATE denial").pass,
    false,
  );
});

test("retained inventory refuses ordinary live fixture leftovers", async () => {
  const { ctx } = context();
  ctx.created.set("subjects", new Set(["synthetic-row"]));
  await assert.rejects(retainedCoverage(ctx), /Retained fixture inventory/);
});

function probeFor(ctx, table, operation) {
  return ctx.databaseProbes.find(
    (probe) =>
      probe.table === table && probe.attempt.resource.operation === operation,
  );
}

for (const table of TABLES)
  for (const [method, operation] of [
    ["POST", "INSERT"],
    ["PATCH", "UPDATE"],
  ]) {
    test(
      table + " allowed " + operation + " records a permanent security failure",
      async () => {
        const { ctx, results, calls } = context();
        const original = ctx.rest;
        ctx.rest = async (target, options) => {
          if (target === table && options?.method === method) {
            calls.push({ table: target, ...options });
            const own = await original(target, {});
            return {
              ok: true,
              status: 200,
              data: method === "POST" ? [options.body] : own.data,
            };
          }
          return original(target, options);
        };
        await runCoverage(ctx);
        const probe = probeFor(ctx, table, operation);
        assert.equal(probe.attempt.allowed, true);
        assert.ok(
          results.some(
            (r) =>
              r.name === WRITE_ALLOWED && r.resource.table === table && !r.pass,
          ),
        );
        assert.ok(
          calls.some((call) => call.table === table && call.method === "PATCH"),
        );
        // Cleanup may fail in this deliberately read-only mock, but cannot remove
        // the already-recorded security result or attempt to delete server tables.
        await cleanupCoverage(ctx);
        assert.equal(probe.attempt.allowed, true);
        assert.ok(
          results.some(
            (r) =>
              r.name === WRITE_ALLOWED && r.resource.table === table && !r.pass,
          ),
        );
        assert.ok(
          !calls.some(
            (call) =>
              call.method === "DELETE" && TABLES.slice(9).includes(call.table),
          ),
        );
      },
    );
  }

test("composite INSERT and UPDATE resources use their actual primary keys", async () => {
  const { ctx, calls } = context();
  await runCoverage(ctx);
  const insert = calls.find(
    (call) => call.table === "timetable_import_rows" && call.method === "POST",
  );
  assert.ok(
    Number.isInteger(insert.body.row_number) && insert.body.row_number > 1,
  );
  assert.deepEqual(probeFor(ctx, "timetable_import_rows", "INSERT").identity, {
    batch_id: "synthetic-batch",
    row_number: insert.body.row_number,
  });
  const patch = calls.find(
    (call) => call.table === "calendar_event_links" && call.method === "PATCH",
  );
  assert.equal(patch.query.family_id, "eq.synthetic-family");
  assert.equal(patch.query.event_id, "eq.synthetic-event");
});

test("200 empty seeded PATCH needs an unchanged owner target; unreadable 2xx is allowed", async () => {
  const { ctx } = context();
  const original = ctx.rest;
  ctx.rest = (table, options) => {
    if (options?.method === "PATCH" && table === "subjects")
      return { ok: true, data: [] };
    if (options?.method === "POST" && table === "targets")
      return { ok: true, data: null, bodyError: true };
    return original(table, options);
  };
  await runCoverage(ctx);
  assert.equal(probeFor(ctx, "subjects", "UPDATE").attempt.state, "resolved");
  assert.equal(probeFor(ctx, "subjects", "UPDATE").attempt.allowed, false);
  assert.equal(probeFor(ctx, "targets", "INSERT").attempt.allowed, true);
});

test("lost INSERT is recorded before cleanup failure and is never called planned retention", async () => {
  const { ctx, results, output } = context();
  const original = ctx.rest;
  let inserted;
  ctx.rest = async (table, options) => {
    if (table === "sync_runs" && options?.method === "POST") {
      inserted = { ...options.body };
      throw new SafeError("Lost mock response");
    }
    if (table === "sync_runs" && !options?.method && options?.user !== "B")
      return { ok: true, data: inserted ? [inserted] : [] };
    return original(table, options);
  };
  await runCoverage(ctx);
  const probe = probeFor(ctx, "sync_runs", "INSERT");
  assert.equal(probe.attempt.allowed, false);
  await cleanupCoverage(ctx);
  ctx.security.report();
  assert.equal(probe.attempt.allowed, true);
  assert.equal(probe.attempt.needsManual, true);
  assert.ok(results.some((r) => r.name === WRITE_ALLOWED && !r.pass));
  assert.equal(ctx.created.has("sync_runs"), false);
  assert.ok(output.some((line) => line.includes(inserted.id)));
});

test("lost UPDATE evidence is inspected before settings deletion and not compared after our cleanup", async () => {
  const { ctx, results } = context();
  const original = ctx.rest;
  const settings = {
    user_id: ctx.users.A.id,
    revision: 1,
    config: { acceptance_run: ctx.prefix },
  };
  let present = true;
  ctx.synthetic = { settingsCreated: true };
  ctx.rest = (table, options) => {
    if (table !== "academic_settings") return original(table, options);
    if (options?.method === "POST")
      return { ok: false, data: { code: "42501" } };
    if (options?.method === "PATCH") {
      settings.revision++;
      throw new SafeError("Lost mock response");
    }
    if (options?.method === "DELETE") {
      present = false;
      return { ok: true, data: [{ ...settings }] };
    }
    return {
      ok: true,
      data:
        options?.user === "B" || !present
          ? []
          : [globalThis.structuredClone(settings)],
    };
  };
  await runCoverage(ctx);
  const probe = probeFor(ctx, "academic_settings", "UPDATE");
  assert.equal(probe.attempt.allowed, false);
  await inspectCoverage(ctx);
  assert.equal(probe.attempt.allowed, true);
  await cleanupCoverage(ctx);
  assert.equal(present, false);
  assert.equal(probe.attempt.state, "resolved");
  assert.ok(results.some((r) => r.name === WRITE_ALLOWED && !r.pass));
});

test("failed cleanup rows do not skip later IDs and known failures produce exact manual identities", async () => {
  const { ctx, calls, output } = context();
  const original = ctx.rest;
  const remaining = new Set(["first-subject", "second-subject"]);
  ctx.track("subjects", "first-subject");
  ctx.track("subjects", "second-subject");
  ctx.rest = async (table, options) => {
    if (table !== "subjects") return original(table, options);
    calls.push({ table, ...options });
    const id = options?.query?.id?.slice(3);
    if (options?.method === "DELETE") {
      if (id === "first-subject") throw new SafeError("Mock cleanup failed");
      remaining.delete(id);
      return { ok: true, data: [{ id, user_id: ctx.users.A.id }] };
    }
    return {
      ok: true,
      data: remaining.has(id) ? [{ id, user_id: ctx.users.A.id }] : [],
    };
  };
  await cleanupCoverage(ctx);
  ctx.security.report();
  assert.deepEqual([...remaining], ["first-subject"]);
  assert.ok(
    calls.some(
      (call) =>
        call.table === "subjects" &&
        call.query?.id === "eq.second-subject" &&
        call.method === "DELETE",
    ),
  );
  assert.ok(output.some((line) => line.includes("id=first-subject")));
});

test("failed discovery and retained reads continue through other tables before reporting manual cleanup", async () => {
  const { ctx, calls, output } = context();
  const original = ctx.rest;
  ctx.track("academic_sources", "known-source");
  ctx.rest = (table, options) => {
    if (table === "academic_sources" && !options?.method)
      throw new SafeError("Mock discovery failed");
    return original(table, options);
  };
  await cleanupCoverage(ctx);
  await assert.rejects(retainedCoverage(ctx), /Retained fixture inventory/);
  ctx.security.report();
  assert.ok(calls.some((call) => call.table === "calendar_import_actions"));
  assert.ok(output.some((line) => line.includes("id=known-source")));
});
