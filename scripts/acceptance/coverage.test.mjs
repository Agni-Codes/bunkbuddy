import { test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { URL } from "node:url";
import {
  TABLES,
  attendanceTables,
  runAttendanceCoverage,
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

test("33-table coverage inventory matches all six migration table declarations", async () => {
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
  assert.equal(migrations.length, 6);
  assert.equal(new Set(migrations.map((file) => file.split("_")[0])).size, 6);
  assert.equal(
    migrations.sort().at(-1),
    "202612290001_m4c_attendance_marks.sql",
  );
  assert.equal(TABLES.length, 33);
  assert.deepEqual(attendanceTables, [
    "attendance_marks",
    "attendance_mark_history",
  ]);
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
  assert.ok(
    output.some((line) => line.includes("Hosted D5 isolation is unverified")),
  );
  assert.ok(!calls.some((call) => attendanceTables.includes(call.table)));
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

// Stateful local transport. The fixture can only mutate an isolated copy.
// Include pre-existing rows for A so a broad read or destructive cleanup fails.
function attendanceFixture(ctx) {
  const owner = ctx.users.A.id;
  const occurrence = {
    entry: randomUUID(),
    subject: randomUUID(),
    semester: randomUUID(),
    entryRevision: 3,
    versionRevision: 2,
    units: 2,
    date: "2020-01-13",
    previous: "2020-01-06",
  };
  const existing = {
    attendance_marks: [
      {
        id: "existing",
        user_id: owner,
        semester_id: "other",
        status: "present",
      },
    ],
    attendance_mark_history: [
      { mark_id: "existing", user_id: owner, revision: 1 },
    ],
  };
  const initial = globalThis.structuredClone(existing);
  const calls = [];
  let state;
  const ok = (data) => ({ ok: true, data: globalThis.structuredClone(data) });
  const error = (code) => ({ ok: false, data: { code } });
  const fixture = {
    calls,
    occurrence,
    begin() {
      assert.equal(state, undefined);
      state = globalThis.structuredClone(existing);
      return fixture;
    },
    rollback() {
      state = undefined;
    },
    unchanged() {
      assert.deepEqual(existing, initial);
      return state === undefined;
    },
    rpc(name, args, user) {
      calls.push({ name, args, user });
      const uid = ctx.users[user].id;
      if (name === "m4c_countable_attendance")
        return ok(
          state.attendance_marks.filter(
            (m) =>
              m.user_id === uid &&
              m.semester_id === args.p_semester_id &&
              m.status !== "cancelled",
          ),
        );
      assert.equal(name, "m4c_save_attendance");
      assert.deepEqual(Object.keys(args).sort(), [
        "p_entry_id",
        "p_entry_revision",
        "p_expected_revision",
        "p_original_date",
        "p_status",
        "p_version_revision",
      ]);
      if (uid !== owner || args.p_entry_id !== occurrence.entry)
        return error("42501");
      const mark = state.attendance_marks.find(
        (m) =>
          m.entry_id === occurrence.entry &&
          m.original_date === args.p_original_date,
      );
      if (
        args.p_expected_revision !== (mark?.revision ?? 0) ||
        args.p_entry_revision !== occurrence.entryRevision ||
        args.p_version_revision !== occurrence.versionRevision
      )
        return error("40001");
      const saved = mark ?? {
        id: randomUUID(),
        user_id: uid,
        semester_id: occurrence.semester,
        subject_id: occurrence.subject,
        entry_id: occurrence.entry,
        original_date: args.p_original_date,
        effective_date: args.p_original_date,
        units_snapshot: occurrence.units,
        revision: 0,
      };
      if (!mark) state.attendance_marks.push(saved);
      saved.status = args.p_status;
      saved.revision++;
      state.attendance_mark_history.push({
        mark_id: saved.id,
        revision: saved.revision,
        operation: mark ? "correct" : "create",
        user_id: uid,
        actor_id: uid,
        snapshot: globalThis.structuredClone(saved),
      });
      return ok(saved);
    },
    rest(table, options = {}) {
      const { user = "A", query = {}, method = "GET" } = options;
      calls.push({ table, ...options });
      assert.ok(attendanceTables.includes(table));
      if (method !== "GET") return error("42501");
      return ok(
        state[table].filter(
          (row) =>
            row.user_id === ctx.users[user].id &&
            Object.entries(query).every(
              ([key, value]) => key === "select" || value === "eq." + row[key],
            ),
        ),
      );
    },
  };
  ctx.attendanceFixture = fixture;
  return fixture;
}

function probeFor(ctx, table, operation) {
  const probes = attendanceTables.includes(table)
    ? ctx.attendanceFixture.probes
    : ctx.databaseProbes;
  return probes.find(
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
        const local = attendanceTables.includes(table);
        const client = local ? attendanceFixture(ctx) : ctx;
        const original = client.rest;
        client.rest = async (target, options) => {
          if (
            target === table &&
            options?.method === method &&
            options.user === "B"
          ) {
            (local ? client.calls : calls).push({ table: target, ...options });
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
          (local ? client.calls : calls).some(
            (call) => call.table === table && call.method === "PATCH",
          ),
        );
        // Cleanup may fail in this deliberately read-only mock, but cannot remove
        // the already-recorded security result or attempt to delete server tables.
        if (local) {
          assert.ok(client.unchanged());
          assert.deepEqual(ctx.security.report(), []);
        }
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

test("all 33 tables have owner controls, isolation and direct-write probes in the combined run", async () => {
  const { ctx, results, calls } = context();
  const fixture = attendanceFixture(ctx);
  await runCoverage(ctx);
  assert.deepEqual(
    results.filter((r) => !r.pass),
    [],
  );
  for (const table of TABLES) {
    for (const check of ["read isolation", "INSERT denial", "UPDATE denial"])
      assert.equal(
        results.filter(
          (r) => r.name === "Database " + table + " " + check && r.pass,
        ).length,
        1,
      );
  }
  assert.ok(!calls.some((call) => attendanceTables.includes(call.table)));
  assert.deepEqual(
    fixture.calls
      .filter((call) => call.name === "m4c_save_attendance")
      .map(({ user, args }) => [user, args.p_status, args.p_expected_revision]),
    [
      ["A", "present", 0],
      ["A", "absent", 1],
      ["B", "present", 0],
      ["B", "present", 2],
    ],
  );
  for (const table of attendanceTables) {
    for (const user of ["A", "B"]) {
      for (const method of ["POST", "PATCH", "DELETE"]) {
        const probes = fixture.calls.filter(
          (c) => c.table === table && c.method === method && c.user === user,
        );
        assert.equal(probes.length, 1);
        if (method !== "POST") {
          assert.equal(probes[0].query.user_id, "eq." + ctx.users.A.id);
          if (table === "attendance_mark_history") {
            assert.match(probes[0].query.mark_id, /^eq\.[0-9a-f-]{36}$/);
            assert.equal(probes[0].query.revision, "eq.1");
            assert.equal(probes[0].query.semester_id, undefined);
          }
        }
      }
    }
  }
  const insert = probeFor(ctx, "attendance_mark_history", "INSERT");
  assert.deepEqual(insert.identity, {
    mark_id: probeFor(ctx, "attendance_marks", "UPDATE").identity.id,
    revision: 3,
  });
  assert.equal("id" in insert.body, false);
  assert.ok(fixture.unchanged());
  assert.deepEqual(ctx.security.report(), []);
});

for (const table of attendanceTables) {
  for (const fault of [
    "missing control",
    "leaked read",
    "empty update success",
    "allowed delete",
    "constraint rejection",
    "silent mutation",
  ]) {
    test(
      table + " detects " + fault + " and restores the fixture",
      async () => {
        const { ctx, results } = context();
        const fixture = attendanceFixture(ctx);
        const rest = fixture.rest;
        let changed = false;
        fixture.rest = (target, options) => {
          if (target !== table) return rest(target, options);
          if (
            fault === "missing control" &&
            options.user === "A" &&
            !options.method
          )
            return { ok: true, data: [] };
          if (options.user === "B") {
            if (fault === "leaked read" && !options.method)
              return rest(target, { ...options, user: "A" });
            if (fault === "allowed delete" && options.method === "DELETE")
              return { ok: true, data: [] };
            if (fault === "empty update success" && options.method === "PATCH")
              return { ok: true, data: [] };
            if (fault === "constraint rejection" && options.method === "POST")
              return { ok: false, data: { code: "23505" } };
            if (fault === "silent mutation" && options.method === "PATCH")
              changed = true;
          }
          const result = rest(target, options);
          if (
            changed &&
            options.user === "A" &&
            !options.method &&
            result.data.length
          )
            result.data[0].revision++;
          return result;
        };
        await runAttendanceCoverage(ctx);
        assert.ok(results.some((r) => !r.pass));
        if (
          [
            "allowed delete",
            "empty update success",
            "silent mutation",
          ].includes(fault)
        )
          assert.ok(
            results.some(
              (r) => r.name === WRITE_ALLOWED && r.resource.table === table,
            ),
          );
        assert.ok(fixture.unchanged());
      },
    );
  }
}

test("D5 partial RPC failure rolls back and never touches a persistent client", async () => {
  const { ctx, results, calls } = context();
  const fixture = attendanceFixture(ctx);
  const rpc = fixture.rpc;
  fixture.rpc = (name, args, user) => {
    const result = rpc(name, args, user);
    if (args.p_expected_revision === 1)
      throw new SafeError("Lost correction receipt");
    return result;
  };
  await runAttendanceCoverage(ctx);
  assert.equal(results[0].pass, false);
  assert.ok(results.at(-1).pass);
  assert.ok(fixture.unchanged());
  assert.deepEqual(calls, []);
});

test("D5 RPC or totals leak remains a failure even when rollback verification fails", async () => {
  const { ctx, results } = context();
  const fixture = attendanceFixture(ctx);
  const rpc = fixture.rpc;
  fixture.rpc = (name, args) => rpc(name, args, "A");
  fixture.unchanged = () => false;
  await runAttendanceCoverage(ctx);
  assert.ok(results.some((r) => r.name === WRITE_ALLOWED && !r.pass));
  assert.ok(results.some((r) => r.name.includes("cannot read A") && !r.pass));
  assert.ok(results.some((r) => r.name.includes("state unchanged") && !r.pass));
  assert.ok(results.some((r) => r.name.includes("rollback") && !r.pass));
});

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
