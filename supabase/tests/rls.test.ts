import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "vitest";

test("migrations enforce user isolation, cross-owner relationships and revision conflicts", async () => {
  const db = new PGlite();
  try {
    // Supabase supplies these objects in production. This fixture simulates JWT identity.
    await db.exec(`create schema auth;
      create table auth.users(id uuid primary key);
      create role anon; create role authenticated; create role service_role bypassrls;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated, service_role;
      grant execute on function auth.uid() to authenticated, service_role;`);
    const migration = await readFile(
      new URL("../migrations/202612050001_initial.sql", import.meta.url),
      "utf8",
    );
    await db.exec(migration);
    const alice = "00000000-0000-4000-8000-000000000001";
    const bob = "00000000-0000-4000-8000-000000000002";
    const semester = "00000000-0000-4000-8000-000000000003";
    const subject = "00000000-0000-4000-8000-000000000004";
    await db.query("insert into auth.users values ($1),($2)", [alice, bob]);
    await db.exec("set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
      alice,
    ]);
    await db.query(
      "insert into public.semesters(id,user_id,number) values($1,$2,1)",
      [semester, alice],
    );
    await db.query(
      "insert into public.subjects(id,user_id,semester_id,name,credits) values($1,$2,$3,'Theory',4)",
      [subject, alice, semester],
    );
    await db.query(
      "insert into public.academic_settings(user_id,config) values($1,'{}')",
      [alice],
    );
    await db.query(
      "insert into public.attendance(subject_id,user_id,attended,held) values($1,$2,30,40)",
      [subject, alice],
    );
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
      bob,
    ]);
    for (const table of [
      "semesters",
      "subjects",
      "attendance",
      "academic_settings",
    ])
      expect(
        (await db.query(`select * from public.${table}`)).rows,
      ).toHaveLength(0);
    expect((await db.query("select * from public.profiles")).rows).toHaveLength(
      1,
    );
    await expect(
      db.query(
        "insert into public.subjects(user_id,semester_id,name,credits) values($1,$2,'Stolen',4)",
        [bob, semester],
      ),
    ).rejects.toThrow();
    await expect(
      db.query(
        "insert into public.academic_settings(user_id,config) values($1,'{}')",
        [alice],
      ),
    ).rejects.toThrow();
    expect(
      (
        await db.query(
          "update public.academic_settings set config = '{}' where user_id=$1 returning *",
          [alice],
        )
      ).rows,
    ).toHaveLength(0);
    await expect(
      db.query(
        "insert into public.sync_runs(user_id,adapter_id,adapter_version,status) values($1,'tcs','1','success')",
        [bob],
      ),
    ).rejects.toThrow();
    await expect(
      db.query(
        "insert into public.sync_snapshots(user_id,sync_run_id,payload) values($1,$2,'{}')",
        [bob, semester],
      ),
    ).rejects.toThrow();
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
      alice,
    ]);
    expect(
      (
        await db.query(
          "update public.academic_settings set config='{}' where user_id=$1 and revision=1 returning revision",
          [alice],
        )
      ).rows,
    ).toEqual([{ revision: 2 }]);
    expect(
      (
        await db.query(
          "update public.academic_settings set config='{}' where user_id=$1 and revision=1 returning revision",
          [alice],
        )
      ).rows,
    ).toHaveLength(0);
    await db.exec("reset role; set role service_role");
    await db.query(
      "insert into public.sync_runs(user_id,adapter_id,adapter_version,status) values($1,'tcs','1','success')",
      [alice],
    );
    expect(
      (await db.query("select * from public.semesters")).rows,
    ).toHaveLength(1);
    await db.exec("reset role");
    const secured = await db.query<{ count: number }>(
      "select count(*)::int as count from pg_tables where schemaname='public' and rowsecurity",
    );
    expect(secured.rows[0].count).toBe(11);
    await db.query("delete from auth.users where id=$1", [alice]);
    expect(
      (await db.query("select * from public.academic_settings")).rows,
    ).toHaveLength(0);
    const rollback = await readFile(
      new URL("../rollback/202612050001_initial.sql", import.meta.url),
      "utf8",
    );
    await db.exec(rollback);
    await db.exec(migration);
    expect((await db.query("select * from public.profiles")).rows).toHaveLength(
      1,
    );
  } finally {
    await db.close();
  }
}, 20_000);
