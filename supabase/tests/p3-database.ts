import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
export const p3Alice = "00000000-0000-4000-8000-000000000001",
  p3Bob = "00000000-0000-4000-8000-000000000002";
export const p3Sem = "00000000-0000-4000-8000-000000000003",
  p3OtherSem = "00000000-0000-4000-8000-000000000004";
export async function createP3Database(seed = true) {
  const db = new PGlite();
  await db.exec(
    "create schema auth;create table auth.users(id uuid primary key);create role anon;create role authenticated;create role service_role bypassrls;create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;grant usage on schema auth to authenticated,service_role;grant execute on function auth.uid() to authenticated,service_role;",
  );
  await db.exec(
    "create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,metadata jsonb,owner_id text,unique(bucket_id,name));alter table storage.objects enable row level security;grant usage on schema storage to anon,authenticated,service_role;grant all on storage.objects,storage.buckets to service_role;grant select,insert,update,delete on storage.objects to anon,authenticated;create policy deliberately_broad_existing_policy on storage.objects for all to anon,authenticated using(true) with check(true);",
  );
  for (const file of [
    "202612050001_initial.sql",
    "202612060001_m4b_timetable_foundation.sql",
    "202612060002_m4b_sources_csv.sql",
  ])
    await db.exec(
      await readFile(new URL("../migrations/" + file, import.meta.url), "utf8"),
    );
  if (seed) {
    await db.query("insert into auth.users values($1),($2)", [p3Alice, p3Bob]);
    await db.query(
      "insert into public.semesters(id,user_id,number,label) values($1,$2,6,'Synthetic semester'),($3,$4,6,'Other owner')",
      [p3Sem, p3Alice, p3OtherSem, p3Bob],
    );
  }
  return db;
}
export async function p3Login(db: PGlite, id: string | null, service = false) {
  await db.exec(
    "reset role;set role " +
      (service ? "service_role" : id ? "authenticated" : "anon"),
  );
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    id ?? "",
  ]);
}
export async function p3Rpc(
  db: PGlite,
  name: string,
  args: Record<string, unknown>,
) {
  const names = Object.keys(args);
  if (!/^[a-z0-9_]+$/.test(name) || names.some((x) => !/^[a-z0-9_]+$/.test(x)))
    throw new Error("Invalid test function");
  return (
    await db.query<{ result: unknown }>(
      "select public." +
        name +
        "(" +
        names.map((key, i) => key + " => $" + (i + 1)).join(",") +
        ") result",
      Object.values(args).map((x) =>
        x !== null && typeof x === "object" ? JSON.stringify(x) : x,
      ),
    )
  ).rows[0].result;
}
