import { beforeAll, afterAll, expect, test } from "vitest";
import { readFile } from "node:fs/promises";
import type { PGlite } from "@electric-sql/pglite";
import { createP5Database } from "./p5-database";
let db: PGlite;
const migrations = [
  "202612060001_m4b_timetable_foundation.sql",
  "202612060002_m4b_sources_csv.sql",
  "202612060003_m4b_calendar_review.sql",
  "202612070001_m4b_calendar_reimport.sql",
  "202612290001_m4c_attendance_marks.sql",
];
beforeAll(async () => {
  db = await createP5Database(false);
  await db.exec(
    await readFile(
      new URL("../migrations/" + migrations.at(-1), import.meta.url),
      "utf8",
    ),
  );
}, 30_000);
afterAll(async () => {
  await db?.close();
});
test("all M4b and M4c tables enable RLS and expose no direct authenticated mutations", async () => {
  const tables = await db.query<{
    name: string;
    rls: boolean;
    read: boolean;
    write: boolean;
  }>(
    `select c.relname name,c.relrowsecurity rls,has_table_privilege('authenticated',c.oid,'SELECT') read,
       has_table_privilege('authenticated',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') write
     from pg_class c join pg_namespace n on n.oid=c.relnamespace
     where n.nspname='public' and c.relkind='r' and (c.relname like 'timetable_%' or c.relname like 'calendar_%'
       or c.relname in ('academic_sections','academic_sources','extraction_runs','event_candidates','academic_events',
       'event_evidence','academic_review_actions','academic_event_history','attendance_marks','attendance_mark_history'))`,
  );
  expect(tables.rows).toHaveLength(22);
  for (const row of tables.rows)
    expect(row, row.name).toMatchObject({
      rls: true,
      read: true,
      write: false,
    });
});
test("security-definer functions pin search_path and deny anonymous execution except the ownership predicate", async () => {
  const functions = await db.query<{
    name: string;
    hardened: boolean;
    anon: boolean;
    authenticated: boolean;
  }>(
    "select p.proname name,coalesce(p.proconfig,'{}') @> array['search_path=\"\"'] hardened,has_function_privilege('anon',p.oid,'EXECUTE') anon,has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like 'm4b_%' or p.proname like 'm4c_%') and p.prosecdef",
  );
  expect(functions.rows.length).toBeGreaterThan(20);
  for (const row of functions.rows) {
    expect(row.hardened, row.name).toBe(true);
    expect(row.anon, row.name).toBe(row.name === "m4b_can_read_source");
    expect(row.authenticated, row.name).toBe(
      [
        "m4b_can_read_source",
        "m4b_save_timetable",
        "m4b_timetable_warnings",
        "m4c_save_attendance",
        "m4c_countable_attendance",
      ].includes(row.name),
    );
  }
  const bucket = await db.query<{ public: boolean; file_size_limit: number }>(
    "select public,file_size_limit from storage.buckets where id='academic-sources'",
  );
  expect(bucket.rows[0]).toMatchObject({
    public: false,
    file_size_limit: 15_000_000,
  });
  const policies = await db.query<{ policyname: string }>(
    "select policyname from pg_policies where schemaname='storage' and tablename='objects' and permissive='RESTRICTIVE'",
  );
  expect(policies.rows.map((p) => p.policyname).sort()).toEqual([
    "m4b_sources_no_delete",
    "m4b_sources_no_insert",
    "m4b_sources_no_update",
    "m4b_sources_private",
  ]);
});
test("raw migration replay fails safely; version tracking is required instead of claiming SQL idempotency", async () => {
  for (const name of migrations) {
    const sql = await readFile(
      new URL("../migrations/" + name, import.meta.url),
      "utf8",
    );
    let error: unknown;
    try {
      await db.exec(sql);
    } catch (e) {
      error = e;
    } finally {
      await db.exec("rollback");
    }
    expect(error, name).toBeDefined();
    expect(["42701", "42710", "42P07"]).toContain(
      (error as { code: string }).code,
    );
    expect(
      (await db.query("select * from public.calendar_reimports")).rows,
    ).toHaveLength(0);
  }
});
test("empty disposable databases reverse D5 to D1 then rebuild without changing M2", async () => {
  for (const name of [...migrations].reverse())
    await db.exec(
      await readFile(new URL("../rollback/" + name, import.meta.url), "utf8"),
    );
  expect(
    (
      await db.query<{ present: boolean }>(
        "select to_regclass('public.academic_settings') is not null present",
      )
    ).rows[0].present,
  ).toBe(true);
  for (const name of migrations)
    await db.exec(
      await readFile(new URL("../migrations/" + name, import.meta.url), "utf8"),
    );
  expect(
    (
      await db.query<{ present: boolean }>(
        "select to_regclass('public.calendar_reimports') is not null and to_regclass('public.attendance_marks') is not null present",
      )
    ).rows[0].present,
  ).toBe(true);
}, 20_000);
