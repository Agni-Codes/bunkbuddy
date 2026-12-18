import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { URL } from "node:url";
import {
  TABLES,
  SYNC_LIMIT,
  prepareCoverage,
  runCoverage,
  retainedCoverage,
} from "./coverage.mjs";
import { SafeError } from "./safety.mjs";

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
      if (name === "Database fixture creation through permitted APIs") return;
      try {
        await work();
        results.push({ name, pass: true });
      } catch (error) {
        results.push({ name, pass: false, reason: error.message });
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
      };
      if (table === "timetable_import_rows") delete sample.id;
      return { ok: true, data: [sample] };
    },
    ...overrides,
  };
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
  assert.equal(results.length, 31);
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
  assert.equal(results.find((r) => r.name === "Database profiles").pass, false);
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
    results.find((r) => r.name === "Database academic_events").pass,
    false,
  );
  assert.equal(
    results.find((r) => r.name === "Database sync_runs").pass,
    false,
  );
});

test("retained inventory refuses ordinary live fixture leftovers", async () => {
  const { ctx } = context();
  ctx.created.set("subjects", new Set(["synthetic-row"]));
  await assert.rejects(retainedCoverage(ctx), /Unexpected live fixture data/);
});
