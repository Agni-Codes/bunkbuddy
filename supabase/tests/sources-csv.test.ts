import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { type PGlite } from "@electric-sql/pglite";
import {
  createP3Database,
  p3Login,
  p3Rpc,
  p3Alice as alice,
  p3Bob as bob,
  p3Sem as semester,
  p3OtherSem,
} from "./p3-database";
let db: PGlite;
beforeAll(async () => {
  db = await createP3Database();
}, 20000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.exec("reset role;begin");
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
async function plan() {
  await p3Login(db, alice);
  const section = randomUUID(),
    version = randomUUID();
  await rpc("m4b_save_timetable", {
    p_entity: "academic_sections",
    p_id: section,
    p_expected_revision: 0,
    p_data: { semester_id: semester, label: "A" },
  });
  await rpc("m4b_save_timetable", {
    p_entity: "timetable_versions",
    p_id: version,
    p_expected_revision: 0,
    p_data: {
      semester_id: semester,
      section_id: section,
      label: "Synthetic term",
      timezone: "Asia/Kolkata",
    },
  });
  await p3Login(db, null, true);
  return { section, version };
}
async function source(kind = "timetable_csv") {
  await p3Login(db, null, true);
  const id = randomUUID();
  await rpc("m4b_source_begin", {
    p_owner: alice,
    p_id: id,
    p_semester: semester,
    p_kind: kind,
    p_filename: kind === "document" ? "synthetic.pdf" : "synthetic.csv",
    p_mime: kind === "document" ? "application/pdf" : "text/csv",
    p_size: 15_000_000,
    p_sha: "a".repeat(64),
  });
  return await rpc("m4b_source_uploaded", {
    p_owner: alice,
    p_id: id,
    p_success: true,
  });
}
const data = (name = "Synthetic subject", start = "08:00", end = "09:00") => ({
  subject_label: name,
  subject_code: null,
  faculty: null,
  room: null,
  weekday: 1,
  starts_at: start,
  ends_at: end,
  attendance_units: 1,
});
async function stage(version: string, rows: unknown[]) {
  const s = await source();
  return await rpc("m4b_import_stage", {
    p_owner: alice,
    p_id: randomUUID(),
    p_source: s.id,
    p_version: version,
    p_rows: rows,
  });
}
const row = (d = data(), extra: Record<string, unknown> = {}) => ({
  data: d,
  errors: [],
  entry_id: null,
  revision: null,
  ...extra,
});
const choice = (
  n: number,
  action = "add",
  extra: Record<string, unknown> = {},
) => ({ row_number: n, action, ...extra });
async function commit(
  batch: Record<string, unknown>,
  choices: unknown[],
  ack = false,
  warnings: unknown = [],
) {
  return rpc("m4b_import_commit", {
    p_owner: alice,
    p_batch: batch.id,
    p_revision: 1,
    p_choices: choices,
    p_acknowledge: ack,
    p_reviewed_warnings: warnings,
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
test("owner-only metadata, service-only mutations and relationship constraints", async () => {
  const s = await source();
  await p3Login(db, bob);
  expect(await count("academic_sources")).toBe(0);
  await expect(
    rpc("m4b_source_uploaded", { p_owner: alice, p_id: s.id, p_success: true }),
  ).rejects.toMatchObject({ code: "42501" });
  await db.exec("savepoint denied");
  await expect(
    db.query(
      "update public.academic_sources set verification_status='verified' where id=$1",
      [s.id],
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await db.exec("rollback to denied");
  await p3Login(db, null, true);
  await expect(
    rpc("m4b_source_begin", {
      p_owner: alice,
      p_id: randomUUID(),
      p_semester: p3OtherSem,
      p_kind: "document",
      p_filename: "x.pdf",
      p_mime: "application/pdf",
      p_size: 1,
      p_sha: "a".repeat(64),
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
test("private bucket and restrictive storage policies deny cross-user reads and bypass uploads", async () => {
  const s = await source("document");
  await db.query(
    "insert into storage.objects(bucket_id,name) values('academic-sources',$1)",
    [s.object_key],
  );
  await p3Login(db, alice);
  expect((await db.query("select * from storage.objects")).rows).toHaveLength(
    1,
  );
  await p3Login(db, bob);
  expect((await db.query("select * from storage.objects")).rows).toHaveLength(
    0,
  );
  await p3Login(db, null);
  expect((await db.query("select * from storage.objects")).rows).toHaveLength(
    0,
  );
  await p3Login(db, alice);
  await db.exec("savepoint denied");
  await expect(
    db.query(
      "insert into storage.objects(bucket_id,name) values('academic-sources',$1)",
      [alice + "/bypass.pdf"],
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await db.exec("rollback to denied");
  expect(
    (await db.query("delete from storage.objects returning id")).rows,
  ).toHaveLength(0);
  await p3Login(db, null, true);
  expect(
    (
      await db.query<{ public: boolean; file_size_limit: number }>(
        "select public,file_size_limit from storage.buckets where id='academic-sources'",
      )
    ).rows[0],
  ).toMatchObject({ public: false, file_size_limit: 15_000_000 });
});
test("two-row commits and exact retries are atomic and idempotent; repeats match existing classes", async () => {
  const p = await plan(),
    batch = await stage(p.version, [
      row(),
      row(data("Other", "10:00", "11:00")),
    ]);
  const result = await commit(batch, [choice(1), choice(2)]);
  expect(result.applied).toBe(true);
  expect(await count("timetable_entries")).toBe(2);
  expect(await count("calendar_revisions")).toBe(4);
  expect(await commit(batch, [choice(1), choice(2)])).toEqual(result);
  expect(await count("calendar_revisions")).toBe(4);
  const again = await stage(p.version, [row()]);
  const staged = (
    await db.query<{ match_id: string; match_revision: number }>(
      "select match_id,match_revision from public.timetable_import_rows where batch_id=$1",
      [again.id],
    )
  ).rows[0];
  expect(staged.match_revision).toBe(1);
  await expect(commit(again, [choice(1)])).rejects.toMatchObject({
    code: "23505",
  });
});
test("all overlap warnings are reviewed together; failed preflight leaves no partial data or audit", async () => {
  const p = await plan(),
    batch = await stage(p.version, [
      row(),
      row(data("Overlapping", "08:30", "09:30")),
      row(data("Third", "08:45", "09:45")),
    ]);
  const before = await count("calendar_revisions");
  const result = await commit(batch, [choice(1), choice(2), choice(3)]);
  expect(result.applied).toBe(false);
  expect(result.warnings as unknown[]).toHaveLength(2);
  expect(await count("timetable_entries")).toBe(0);
  expect(await count("calendar_revisions")).toBe(before);
  expect(
    (await commit(batch, [choice(1), choice(2), choice(3)], true, [])).applied,
  ).toBe(false);
  expect(
    (
      await commit(
        batch,
        [choice(1), choice(2), choice(3)],
        true,
        result.warnings,
      )
    ).applied,
  ).toBe(true);
  expect(await count("timetable_entries")).toBe(3);
});
test("stale updates roll back earlier Adds and never advance the batch", async () => {
  const p = await plan(),
    initial = await stage(p.version, [row()]);
  await commit(initial, [choice(1)]);
  const entry = (
    await db.query<{ id: string; revision: number }>(
      "select id,revision from public.timetable_entries",
    )
  ).rows[0];
  const batch = await stage(p.version, [
    row(data("New", "10:00", "11:00")),
    row(data("Synthetic subject"), { entry_id: entry.id, revision: 1 }),
  ]);
  await p3Login(db, alice);
  await rpc("m4b_save_timetable", {
    p_entity: "timetable_entries",
    p_id: entry.id,
    p_expected_revision: 1,
    p_data: { faculty: "Changed elsewhere" },
  });
  await p3Login(db, null, true);
  await expect(
    commit(batch, [
      choice(1),
      choice(2, "update", { target_id: entry.id, expected_revision: 1 }),
    ]),
  ).rejects.toMatchObject({ code: "40001" });
  expect(await count("timetable_entries")).toBe(1);
  expect(
    (
      await db.query<{ status: string }>(
        "select status from public.timetable_import_batches where id=$1",
        [batch.id],
      )
    ).rows[0].status,
  ).toBe("staged");
});
test("invalid rows require Skip; bad target identities and wrong owners cannot commit", async () => {
  const p = await plan(),
    batch = await stage(p.version, [
      row(),
      row(data("Bad"), { errors: ["Invalid units"] }),
    ]);
  await expect(commit(batch, [choice(1), choice(2)])).rejects.toMatchObject({
    code: "22023",
  });
  expect(await count("timetable_entries")).toBe(0);
  expect((await commit(batch, [choice(1), choice(2, "skip")])).summary).toEqual(
    { added: 1, updated: 0, skipped: 1 },
  );
  await expect(
    rpc("m4b_import_commit", {
      p_owner: bob,
      p_batch: batch.id,
      p_revision: 1,
      p_choices: [choice(1), choice(2, "skip")],
    }),
  ).rejects.toMatchObject({ code: "42501" });
});
test("deletion scrubs staged content, preserves accepted classes, is retryable and blocks late upload completion", async () => {
  const p = await plan(),
    batch = await stage(p.version, [row()]);
  await commit(batch, [choice(1)]);
  const s = await rpc("m4b_source_delete", {
    p_owner: alice,
    p_id: batch.source_id,
    p_revision: 2,
    p_phase: "request",
  });
  expect(await count("timetable_import_rows")).toBe(0);
  expect(await count("timetable_entries")).toBe(1);
  const failed = await rpc("m4b_source_delete", {
    p_owner: alice,
    p_id: s.id,
    p_revision: s.revision,
    p_phase: "failed",
  });
  const retry = await rpc("m4b_source_delete", {
    p_owner: alice,
    p_id: s.id,
    p_revision: failed.revision,
    p_phase: "request",
  });
  const deleted = await rpc("m4b_source_delete", {
    p_owner: alice,
    p_id: s.id,
    p_revision: retry.revision,
    p_phase: "complete",
  });
  expect(deleted).toMatchObject({
    status: "deleted",
    sha256: null,
    original_filename: null,
    size_bytes: null,
  });
  expect(
    (
      await rpc("m4b_source_uploaded", {
        p_owner: alice,
        p_id: s.id,
        p_success: true,
      })
    ).status,
  ).toBe("deleted");
});
test("in-flight upload leases delay final cleanup; future event tables fail closed", async () => {
  await p3Login(db, null, true);
  const id = randomUUID();
  await rpc("m4b_source_begin", {
    p_owner: alice,
    p_id: id,
    p_semester: semester,
    p_kind: "document",
    p_filename: "x.pdf",
    p_mime: "application/pdf",
    p_size: 1,
    p_sha: "a".repeat(64),
  });
  const s = await rpc("m4b_source_delete", {
    p_owner: alice,
    p_id: id,
    p_revision: 1,
    p_phase: "request",
  });
  expect(
    (
      await rpc("m4b_source_delete", {
        p_owner: alice,
        p_id: id,
        p_revision: s.revision,
        p_phase: "complete",
      })
    ).status,
  ).toBe("deleting");
  await rpc("m4b_source_uploaded", {
    p_owner: alice,
    p_id: id,
    p_success: true,
  });
  expect(
    (
      await rpc("m4b_source_delete", {
        p_owner: alice,
        p_id: id,
        p_revision: s.revision,
        p_phase: "complete",
      })
    ).status,
  ).toBe("deleted");
  await db.exec("reset role;create table public.academic_events(id uuid)");
  await p3Login(db, null, true);
  await expect(
    rpc("m4b_source_delete", {
      p_owner: alice,
      p_id: id,
      p_revision: 3,
      p_phase: "request",
    }),
  ).rejects.toMatchObject({ code: "55000" });
});
test("D2 rollback preserves D1/M2 and can be reapplied on an empty development database", async () => {
  const other = await createP3Database();
  try {
    await other.exec(
      await readFile(
        new URL(
          "../rollback/202612060002_m4b_sources_csv.sql",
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
          "../migrations/202612060002_m4b_sources_csv.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(
      (await other.query("select * from public.academic_sources")).rows,
    ).toEqual([]);
  } finally {
    await other.close();
  }
}, 20000);
