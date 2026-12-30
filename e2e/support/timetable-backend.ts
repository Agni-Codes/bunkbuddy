// Test-only Supabase/Auth/Storage transport. SQL behavior uses M2 and D1–D5 in memory.
// File bytes live in an isolated in-memory store, never a hosted bucket or production bundle.
import {
  createServer as createHttpServer,
  type IncomingMessage,
} from "node:http";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { addCalendarDays, isoWeekday } from "../../packages/core/src/timetable";
import { Buffer } from "node:buffer";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import type { Page } from "@playwright/test";
import {
  p3Login,
  p3Rpc,
  p3Alice as alice,
  p3Bob as bob,
} from "../../supabase/tests/p3-database";
import { createBackend } from "../../apps/academic-api/src/backend";
import { createAcademicApi } from "../../apps/academic-api/src/app";
import { createP5Database } from "../../supabase/tests/p5-database";
import type { ExtractionProvider } from "../../apps/academic-api/src/extraction/provider";
export { alice, bob };
const serviceKey = "test-only-service-key";
const tables = new Set([
  "attendance_marks",
  "subjects",
  "academic_settings",
  "semesters",
  "academic_sections",
  "timetable_versions",
  "timetable_entries",
  "timetable_exceptions",
  "calendar_revisions",
  "academic_sources",
  "timetable_import_batches",
  "timetable_import_rows",
  "extraction_runs",
  "event_candidates",
  "academic_events",
  "event_evidence",
  "academic_review_actions",
  "calendar_source_families",
  "calendar_source_versions",
  "calendar_event_links",
  "calendar_reimports",
  "calendar_changes",
  "academic_event_history",
  "calendar_import_actions",
]);
const columns = new Set([
  "user_id",
  "id",
  "semester_id",
  "section_id",
  "version_id",
  "deleted_at",
  "batch_id",
  "run_id",
  "event_id",
  "source_id",
  "revision",
  "status",
  "starts_on",
  "ends_on_exclusive",
]);
const rpcs = new Set([
  "m4c_countable_attendance",
  "m4c_save_attendance",
  "m4b_save_timetable",
  "m4b_source_begin",
  "m4b_source_uploaded",
  "m4b_source_delete",
  "m4b_import_stage",
  "m4b_import_commit",
  "m4b_extraction_begin",
  "m4b_extraction_finish",
  "m4b_extraction_expire",
  "m4b_review_candidates",
  "m4b_retire_source",
  "m4b_source_deletion_plan",
  "m4b_reimport_begin",
  "m4b_reimport_refresh",
  "m4b_reimport_prepare_run",
  "m4b_reimport_context",
  "m4b_reimport_stage",
  "m4b_reimport_detail",
  "m4b_reimport_review",
  "m4b_reimport_catalog",
]);
async function bytes(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}
async function body(req: IncomingMessage) {
  const buffer = await bytes(req);
  return buffer.length ? JSON.parse(buffer.toString()) : {};
}
export async function startTimetableBackend(provider?: ExtractionProvider) {
  const db = await createP5Database(false);
  await db.exec(
    await readFile(
      new URL(
        "../../supabase/migrations/202612290001_m4c_attendance_marks.sql",
        import.meta.url,
      ),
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
  let missing = false,
    failCleanup = false,
    failUpload = false,
    loseFinalizeResponse = false;
  let queue = Promise.resolve();
  function serial<T>(action: () => Promise<T>): Promise<T> {
    const job = queue.then(action);
    queue = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }
  const objects = new Map<string, { bytes: Buffer; type: string }>();
  const http = createHttpServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader(
      "Access-Control-Allow-Headers",
      String(
        req.headers["access-control-request-headers"] ??
          "authorization,apikey,content-type,x-client-info,prefer,accept,x-supabase-api-version",
      ),
    );
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET,POST,PATCH,DELETE,OPTIONS",
    );
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    void serial(async () => {
      try {
        const url = new URL(req.url ?? "/", "http://localhost"),
          bearer = (req.headers.authorization ?? "").replace(/^Bearer /, ""),
          id = identities.get(bearer),
          service = bearer === serviceKey;
        if (!id && !service) {
          res.writeHead(401);
          res.end(
            JSON.stringify({ message: "Test session required", code: "401" }),
          );
          return;
        }
        await p3Login(db, id ?? null, service);
        let result: unknown;
        if (url.pathname === "/auth/v1/user") {
          if (!id) throw new Error("User token required");
          result = user(id);
        } else if (url.pathname === "/auth/v1/logout") {
          res.writeHead(204);
          res.end();
          return;
        } else if (url.pathname.startsWith("/storage/v1/object/")) {
          const path = decodeURIComponent(
            url.pathname
              .replace("/storage/v1/object/", "")
              .replace(/^authenticated\//, ""),
          );
          if (path === "academic-sources" && req.method === "DELETE") {
            if (failCleanup)
              throw Object.assign(new Error("Synthetic cleanup failure"), {
                code: "storage_failed",
              });
            const p = await body(req);
            result = [];
            for (const key of p.prefixes as string[]) {
              const deleted = await db.query<{ name: string }>(
                "delete from storage.objects where bucket_id='academic-sources' and name=$1 returning name",
                [key],
              );
              if (deleted.rows.length) {
                objects.delete(key);
                (result as unknown[]).push({ name: key });
              }
            }
          } else if (path.startsWith("academic-sources/")) {
            const key = path.slice("academic-sources/".length);
            if (req.method === "POST") {
              if (failUpload)
                throw Object.assign(new Error("Synthetic upload failure"), {
                  code: "storage_failed",
                });
              const content = await bytes(req);
              await db.query(
                "insert into storage.objects(bucket_id,name) values('academic-sources',$1)",
                [key],
              );
              objects.set(key, {
                bytes: content,
                type: String(
                  req.headers["content-type"] ?? "application/octet-stream",
                ),
              });
              result = { Key: "academic-sources/" + key, Id: randomUUID() };
            } else {
              const visible = (
                await db.query(
                  "select id from storage.objects where bucket_id='academic-sources' and name=$1",
                  [key],
                )
              ).rows.length;
              const value = objects.get(key);
              if (!visible || !value) {
                res.writeHead(404, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ message: "Object unavailable" }));
                return;
              }
              res.writeHead(200, { "Content-Type": value.type });
              res.end(value.bytes);
              return;
            }
          } else {
            res.writeHead(404);
            res.end();
            return;
          }
        } else if (url.pathname.startsWith("/rest/v1/rpc/")) {
          const name = url.pathname.split("/").pop()!;
          if (!rpcs.has(name)) throw new Error("Unsupported test RPC");
          if (missing)
            throw Object.assign(new Error("Foundation missing"), {
              code: "PGRST202",
            });
          const args = await body(req);
          if (name === "m4c_countable_attendance") {
            const after =
              url.searchParams.get("id")?.replace(/^gt\./, "") ?? null;
            if (
              url.searchParams.get("order") !== "id.asc" ||
              url.searchParams.get("limit") !== "500"
            )
              throw new Error("Countable records must use ordered pagination");
            const page = await db.query<{ mark: unknown }>(
              "select to_jsonb(m) mark from public.m4c_countable_attendance($1) m where $2::uuid is null or m.id>$2 order by m.id limit 2",
              [args.p_semester_id, after],
            );
            result = page.rows.map((row) => row.mark);
          } else result = await p3Rpc(db, name, args);
          if (
            loseFinalizeResponse &&
            name === "m4b_source_uploaded" &&
            args.p_success
          ) {
            loseFinalizeResponse = false;
            throw new Error("Synthetic lost finalize response");
          }
        } else {
          const table = url.pathname.replace("/rest/v1/", "");
          if (!tables.has(table)) throw new Error("Unsupported test endpoint");
          if (missing && table !== "semesters")
            throw Object.assign(new Error("D1 missing"), { code: "42P01" });
          if (
            table === "academic_settings" &&
            ["POST", "PATCH"].includes(req.method ?? "")
          ) {
            const p = await body(req);
            const rows =
              req.method === "POST"
                ? (
                    await db.query<{ row: unknown }>(
                      "insert into public.academic_settings(user_id,config) values($1,$2) returning to_jsonb(academic_settings) row",
                      [p.user_id, JSON.stringify(p.config)],
                    )
                  ).rows
                : (
                    await db.query<{ row: unknown }>(
                      "update public.academic_settings set config=$1 where user_id=$2 and revision=$3 returning to_jsonb(academic_settings) row",
                      [
                        JSON.stringify(p.config),
                        url.searchParams.get("user_id")?.replace(/^eq\./, ""),
                        Number(
                          url.searchParams
                            .get("revision")
                            ?.replace(/^eq\./, ""),
                        ),
                      ],
                    )
                  ).rows;
            result = (req.headers.accept ?? "").includes("vnd.pgrst.object")
              ? (rows[0]?.row ?? null)
              : rows.map((r) => r.row);
          } else if (req.method === "POST" && table === "semesters") {
            const p = await body(req);
            result = (
              await db.query<{ row: unknown }>(
                "insert into public.semesters(id,user_id,number,label) values($1,$2,$3,$4) returning to_jsonb(semesters) row",
                [p.id, p.user_id, p.number, p.label],
              )
            ).rows[0].row;
          } else {
            const args: unknown[] = [],
              where: string[] = [];
            let order = "",
              limit = "";
            for (const [key, value] of url.searchParams) {
              if (key === "select") continue;
              if (key === "limit") {
                if (!/^[1-9]\d{0,2}$/.test(value) || Number(value) > 500)
                  throw new Error("Unexpected limit");
                limit = " limit " + (Number(value) === 500 ? 2 : 100);
                continue;
              }
              if (key === "order") {
                const parts = value.split(",")[0].split(".");
                if (
                  ![
                    "created_at",
                    "row_number",
                    "id",
                    "started_at",
                    "page_number",
                    "line_number",
                    "starts_on",
                  ].includes(parts[0])
                )
                  throw new Error("Unexpected sort");
                order =
                  " order by " +
                  parts[0] +
                  (parts[1] === "desc" ? " desc" : " asc");
                continue;
              }
              if (!columns.has(key)) throw new Error("Unexpected filter");
              if (value.startsWith("gt.")) {
                args.push(value.slice(3));
                where.push(key + ">$" + args.length);
              } else if (value.startsWith("lt.")) {
                args.push(value.slice(3));
                where.push(key + "<$" + args.length);
              } else if (value.startsWith("in.(") && value.endsWith(")")) {
                args.push(value.slice(4, -1).split(","));
                where.push(
                  key +
                    "=any($" +
                    args.length +
                    (key.endsWith("_id") || key === "id"
                      ? "::uuid[])"
                      : "::text[])"),
                );
              } else if (value === "is.null") where.push(key + " is null");
              else if (value.startsWith("eq.")) {
                args.push(value.slice(3));
                where.push(key + "=$" + args.length);
              } else throw new Error("Unexpected operator");
            }
            const rows = (
              await db.query<{ row: unknown }>(
                "select to_jsonb(t) row from public." +
                  table +
                  " t" +
                  (where.length ? " where " + where.join(" and ") : "") +
                  order +
                  limit,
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
        const p = error as { message: string; code?: string };
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ code: p.code ?? "request", message: p.message }),
        );
      }
    });
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const address = http.address();
  if (!address || typeof address === "string")
    throw new Error("No fixture port");
  const api = "http://127.0.0.1:" + address.port,
    origins: string[] = [];
  const academicApp = await createAcademicApi(
    createBackend(api, serviceKey),
    origins,
    {
      uploadsPerMinute: 200,
      requestsPerMinute: 1000,
      extractionsPerMinute: 200,
    },
    provider,
  );
  const academicUrl = await academicApp.listen({ port: 0, host: "127.0.0.1" });
  const vite = await createViteServer({
    cacheDir: fileURLToPath(
      new URL("../../test-results/vite-" + address.port, import.meta.url),
    ),
    root: fileURLToPath(new URL("../../apps/web/", import.meta.url)),
    envDir: fileURLToPath(
      new URL("../../test-results/empty-env/", import.meta.url),
    ),
    configFile: fileURLToPath(
      new URL("../../apps/web/vite.config.ts", import.meta.url),
    ),
    server: { host: "127.0.0.1", port: 0 },
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(api),
      "import.meta.env.VITE_SUPABASE_ANON_KEY":
        JSON.stringify("test-public-key"),
      "import.meta.env.VITE_ACADEMIC_API_URL": JSON.stringify(academicUrl),
    },
  });
  await vite.listen();
  const appAddress = vite.httpServer?.address();
  if (!appAddress || typeof appAddress === "string")
    throw new Error("No UI port");
  const uiUrl = "http://127.0.0.1:" + appAddress.port;
  origins.push(uiUrl);
  return {
    url: uiUrl,
    academicUrl,
    storageUrl: api,
    token,
    loseFinalizeResponse() {
      loseFinalizeResponse = true;
    },
    failCleanup(value: boolean) {
      failCleanup = value;
    },
    failUpload(value: boolean) {
      failUpload = value;
    },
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
    async setup(number = 9) {
      return serial(async () => {
        await p3Login(db, alice);
        const semester = randomUUID(),
          section = randomUUID(),
          version = randomUUID();
        await db.query(
          "insert into public.semesters(id,user_id,number,label) values($1,$2,$3,$4)",
          [semester, alice, number, "Synthetic semester " + number],
        );
        await p3Rpc(db, "m4b_save_timetable", {
          p_entity: "academic_sections",
          p_id: section,
          p_expected_revision: 0,
          p_data: { semester_id: semester, label: "A" },
        });
        await p3Rpc(db, "m4b_save_timetable", {
          p_entity: "timetable_versions",
          p_id: version,
          p_expected_revision: 0,
          p_data: {
            semester_id: semester,
            section_id: section,
            label: "Synthetic window",
            timezone: "Asia/Kolkata",
          },
        });
        return { semester, section, version };
      });
    },
    async markingDay(day: string, number = 15) {
      const scope = await this.setup(number);
      return serial(async () => {
        await p3Login(db, alice);
        const lab = randomUUID();
        await p3Rpc(db, "m4b_save_timetable", {
          p_entity: "timetable_versions",
          p_id: scope.version,
          p_expected_revision: 1,
          p_data: {
            starts_on: addCalendarDays(day, -60),
            ends_on_exclusive: addCalendarDays(day, 30),
            status: "active",
          },
        });
        for (const [name, code, id, starts, ends, units] of [
          ["Theory", "CS", randomUUID(), "09:00", "10:00", 1],
          ["Practical", "CS-L", lab, "11:00", "13:00", 2],
        ] as const) {
          const subject = randomUUID();
          await db.query(
            "insert into public.subjects(id,user_id,semester_id,code,name,credits) values($1,$2,$3,$4,$5,1)",
            [subject, alice, scope.semester, code, name],
          );
          await p3Rpc(db, "m4b_save_timetable", {
            p_entity: "timetable_entries",
            p_id: id,
            p_expected_revision: 0,
            p_data: {
              semester_id: scope.semester,
              section_id: scope.section,
              version_id: scope.version,
              subject_id: subject,
              subject_code: code,
              subject_label: name,
              weekday: isoWeekday(day),
              starts_at: starts,
              ends_at: ends,
              attendance_units: units,
            },
          });
        }
        await db.exec("reset role");
        await db.query(
          `insert into public.academic_events(user_id,semester_id,title,category,starts_on,ends_on_exclusive,description,reviewed_by)
        values($1,$2,'Synthetic holiday','holiday',$3,$3::date+1,'',$1)`,
          [alice, scope.semester, addCalendarDays(day, -7)],
        );
        await db.query(
          `insert into public.academic_events(user_id,semester_id,title,category,starts_on,ends_on_exclusive,description,reviewed_by,exam_date_confirmed_by,exam_date_confirmed_at,subject_label,start_time,end_time)
        values($1,$2,'Synthetic exam','exam',$3,$3::date+1,'',$1,$1,now(),'CS','08:30','09:30')`,
          [alice, scope.semester, addCalendarDays(day, -14)],
        );
        await p3Login(db, alice);
        return { ...scope, lab };
      });
    },
    async rescheduleLab(
      scope: {
        semester: string;
        section: string;
        version: string;
        lab: string;
      },
      day: string,
    ) {
      await serial(async () => {
        await p3Login(db, alice);
        await p3Rpc(db, "m4b_save_timetable", {
          p_entity: "timetable_exceptions",
          p_id: randomUUID(),
          p_expected_revision: 0,
          p_data: {
            semester_id: scope.semester,
            section_id: scope.section,
            version_id: scope.version,
            entry_id: scope.lab,
            kind: "reschedule",
            recurrence_mode: "once",
            starts_on: day,
            ends_on_exclusive: addCalendarDays(day, 1),
            teaching_effect: "reschedule",
            replacement_on: addCalendarDays(day, 1),
            replacement_starts_at: "13:00",
            replacement_ends_at: "15:00",
            reason: "Synthetic move",
          },
        });
      });
    },
    async retireMarkedLab(lab: string) {
      await serial(async () => {
        await p3Login(db, alice);
        const revision = (
          await db.query<{ revision: number }>(
            "select revision from timetable_entries where id=$1",
            [lab],
          )
        ).rows[0].revision;
        await p3Rpc(db, "m4b_save_timetable", {
          p_entity: "timetable_entries",
          p_id: lab,
          p_expected_revision: revision,
          p_data: {
            subject_id: null,
            subject_code: "NEW",
            attendance_units: 1,
            ends_at: "12:00",
            deleted_at: new Date().toISOString(),
          },
        });
      });
    },
    async bumpAcademicEvent(id: string) {
      await serial(async () => {
        await db.exec("reset role");
        await db.query(
          "update public.academic_events set venue='Changed in another tab',user_corrected=true,revision=revision+1 where id=$1 and user_id=$2",
          [id, alice],
        );
        await p3Login(db, null, true);
      });
    },
    async bumpEntry(id: string) {
      await serial(async () => {
        await p3Login(db, alice);
        const revision = (
          await db.query<{ revision: number }>(
            "select revision from public.timetable_entries where id=$1",
            [id],
          )
        ).rows[0].revision;
        await p3Rpc(db, "m4b_save_timetable", {
          p_entity: "timetable_entries",
          p_id: id,
          p_expected_revision: revision,
          p_data: { faculty: "Changed in another tab" },
          p_acknowledge_conflicts: true,
        });
      });
    },
    async entryId(subject: string, version?: string) {
      return serial(async () => {
        await p3Login(db, alice);
        return (
          await db.query<{ id: string }>(
            "select id from public.timetable_entries where subject_label=$1 and deleted_at is null" +
              (version ? " and version_id=$2" : ""),
            version ? [subject, version] : [subject],
          )
        ).rows[0].id;
      });
    },
    async revisions(id: string) {
      return serial(async () => {
        await p3Login(db, alice);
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
      await academicApp.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
      await queue;
      await db.close();
    },
  };
}
