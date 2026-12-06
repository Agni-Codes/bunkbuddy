// Test-only Supabase HTTP facade backed by the unmodified M2 + D1 PostgreSQL migrations.
// It is never imported by the application or included in a production build.
import {
  createServer as createHttpServer,
  type IncomingMessage,
} from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { createServer as createViteServer } from "vite";
import type { Page } from "@playwright/test";

export const alice = "00000000-0000-4000-8000-000000000001";
export const bob = "00000000-0000-4000-8000-000000000002";
const tables = new Set([
  "semesters",
  "academic_sections",
  "timetable_versions",
  "timetable_entries",
  "timetable_exceptions",
  "calendar_revisions",
]);
const columns = new Set([
  "user_id",
  "id",
  "semester_id",
  "section_id",
  "version_id",
  "deleted_at",
]);
async function body(req: IncomingMessage) {
  let result = "";
  for await (const chunk of req) result += chunk;
  if (result.length > 100000) throw new Error("Test request too large");
  return result ? JSON.parse(result) : {};
}
export async function startTimetableBackend() {
  const db = new PGlite();
  await db.exec(
    "create schema auth; create table auth.users(id uuid primary key); create role anon; create role authenticated; create role service_role bypassrls; create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$; grant usage on schema auth to authenticated,service_role; grant execute on function auth.uid() to authenticated,service_role;",
  );
  for (const name of [
    "202612050001_initial.sql",
    "202612060001_m4b_timetable_foundation.sql",
  ])
    await db.exec(
      await readFile(
        new URL("../../supabase/migrations/" + name, import.meta.url),
        "utf8",
      ),
    );
  await db.query("insert into auth.users values($1),($2)", [alice, bob]);
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = (id: string) =>
    [
      Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
        "base64url",
      ),
      Buffer.from(
        JSON.stringify({ sub: id, role: "authenticated", exp }),
      ).toString("base64url"),
      Buffer.from("test-only-not-a-signature").toString("base64url"),
    ].join(".");
  const identities = new Map([
    [token(alice), alice],
    [token(bob), bob],
  ]);
  const user = (id: string) => ({
    id,
    email: id === alice ? "alice@example.test" : "bob@example.test",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: { provider: "email" },
    user_metadata: {},
    created_at: "2027-01-01T00:00:00Z",
  });
  let missing = false;
  let queue = Promise.resolve();
  function serial<T>(action: () => Promise<T>): Promise<T> {
    const job = queue.then(action);
    queue = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }
  async function login(id: string) {
    await db.exec("reset role;set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  }
  const http = createHttpServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader(
      "Access-Control-Allow-Headers",
      String(
        req.headers["access-control-request-headers"] ??
          "authorization,apikey,content-type,x-client-info,prefer,accept,x-supabase-api-version",
      ),
    );
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    void serial(async () => {
      try {
        const url = new URL(req.url ?? "/", "http://localhost");
        const id = identities.get(
          (req.headers.authorization ?? "").replace(/^Bearer /, ""),
        );
        if (!id) {
          res.writeHead(401);
          res.end(
            JSON.stringify({ message: "Test session required", code: "401" }),
          );
          return;
        }
        await login(id);
        let result: unknown;
        if (url.pathname === "/auth/v1/user") result = user(id);
        else if (url.pathname === "/auth/v1/logout") {
          res.writeHead(204);
          res.end();
          return;
        } else if (url.pathname === "/rest/v1/rpc/m4b_save_timetable") {
          if (missing)
            throw Object.assign(new Error("D1 missing"), { code: "PGRST202" });
          const p = await body(req);
          result = (
            await db.query<{ result: unknown }>(
              "select public.m4b_save_timetable($1,$2,$3,$4::jsonb,$5) result",
              [
                p.p_entity,
                p.p_id,
                p.p_expected_revision,
                JSON.stringify(p.p_data),
                p.p_acknowledge_conflicts ?? false,
              ],
            )
          ).rows[0].result;
        } else {
          const table = url.pathname.replace("/rest/v1/", "");
          if (!tables.has(table)) throw new Error("Unsupported test endpoint");
          if (missing && table !== "semesters")
            throw Object.assign(new Error("D1 missing"), { code: "42P01" });
          if (req.method === "POST" && table === "semesters") {
            const p = await body(req);
            result = (
              await db.query<{ row: unknown }>(
                "insert into public.semesters(id,user_id,number,label) values($1,$2,$3,$4) returning to_jsonb(semesters) row",
                [p.id, p.user_id, p.number, p.label],
              )
            ).rows[0].row;
          } else {
            const args: string[] = [],
              where: string[] = [];
            for (const [key, value] of url.searchParams) {
              if (key === "select") continue;
              if (!columns.has(key)) throw new Error("Unexpected test filter");
              if (value === "is.null") where.push(key + " is null");
              else if (value.startsWith("eq.")) {
                args.push(value.slice(3));
                where.push(key + "=$" + args.length);
              } else throw new Error("Unexpected test operator");
            }
            const rows = (
              await db.query<{ row: unknown }>(
                "select to_jsonb(t) row from public." +
                  table +
                  " t" +
                  (where.length ? " where " + where.join(" and ") : ""),
                args,
              )
            ).rows.map((r) => r.row);
            result = (req.headers.accept ?? "").includes("vnd.pgrst.object")
              ? (rows[0] ?? null)
              : rows;
          }
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (error) {
        const problem = error as { code?: string; message: string };
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: problem.code ?? "request",
            message: problem.message,
          }),
        );
      }
    });
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const address = http.address();
  if (!address || typeof address === "string") throw new Error("No API port");
  const api = "http://127.0.0.1:" + address.port;
  const root = fileURLToPath(new URL("../../apps/web/", import.meta.url));
  const vite = await createViteServer({
    root,
    configFile: fileURLToPath(
      new URL("../../apps/web/vite.config.ts", import.meta.url),
    ),
    server: { host: "127.0.0.1", port: 0 },
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(api),
      "import.meta.env.VITE_SUPABASE_ANON_KEY":
        JSON.stringify("test-public-key"),
    },
  });
  await vite.listen();
  const appAddress = vite.httpServer?.address();
  if (!appAddress || typeof appAddress === "string")
    throw new Error("No UI port");
  return {
    url: "http://127.0.0.1:" + appAddress.port,
    async signIn(page: Page, id = alice) {
      await page.addInitScript(
        ({ session }) =>
          localStorage.setItem("sb-127-auth-token", JSON.stringify(session)),
        {
          session: {
            access_token: token(id),
            refresh_token: randomUUID(),
            token_type: "bearer",
            expires_in: 3600,
            expires_at: exp,
            user: user(id),
          },
        },
      );
    },
    missing(value: boolean) {
      missing = value;
    },
    async bumpEntry(id: string) {
      await serial(async () => {
        await login(alice);
        const revision = (
          await db.query<{ revision: number }>(
            "select revision from public.timetable_entries where id=$1",
            [id],
          )
        ).rows[0].revision;
        await db.query(
          "select public.m4b_save_timetable('timetable_entries',$1,$2,$3::jsonb,true)",
          [id, revision, JSON.stringify({ faculty: "Changed in another tab" })],
        );
      });
    },
    async entryId(subject: string) {
      return serial(async () => {
        await login(alice);
        return (
          await db.query<{ id: string }>(
            "select id from public.timetable_entries where subject_label=$1 and deleted_at is null",
            [subject],
          )
        ).rows[0].id;
      });
    },
    async revisions(id: string) {
      return serial(async () => {
        await login(alice);
        return Number(
          (
            await db.query<{ n: number }>(
              "select count(*)::int n from public.calendar_revisions where record_id=$1",
              [id],
            )
          ).rows[0].n,
        );
      });
    },
    async close() {
      await vite.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
      await queue;
      await db.close();
    },
  };
}
