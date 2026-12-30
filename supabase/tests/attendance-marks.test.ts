import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PGlite } from "@electric-sql/pglite";
import {
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  expect,
  test,
} from "vitest";
import { createP5Database } from "./p5-database";
import { aggregateMarks, type UnitMark } from "../../packages/core/src/marks";
import {
  p3Alice as alice,
  p3Bob as bob,
  p3Sem as semester,
  p3OtherSem as bobSemester,
  p3Login,
  p3Rpc,
} from "./p3-database";

const filename = "202612290001_m4c_attendance_marks.sql";
const section = randomUUID(),
  version = randomUUID(),
  subject = randomUUID(),
  entry = randomUUID();
const date = "((statement_timestamp() at time zone 'Asia/Kolkata')::date)";
let db: PGlite;
let day: string, prior: string, next: string, tomorrow: string;
let weekday: number;

beforeAll(async () => {
  db = await createP5Database();
  await db.exec(
    await readFile(
      new URL("../migrations/" + filename, import.meta.url),
      "utf8",
    ),
  );
}, 30000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec("reset role; begin; set local time zone 'Pacific/Honolulu'");
  const d = (
    await db.query<{
      today: string;
      prior: string;
      next: string;
      tomorrow: string;
      d: number;
    }>(
      `select ${date}::text today, (${date}-7)::text prior, (${date}+7)::text next,
       (${date}+1)::text tomorrow, extract(isodow from ${date})::int d`,
    )
  ).rows[0];
  day = d.today;
  prior = d.prior;
  next = d.next;
  tomorrow = d.tomorrow;
  weekday = d.d;
  await db.query(
    "insert into public.subjects(id,user_id,semester_id,code,name,credits) values($1,$2,$3,'LAB1','Synthetic Lab',1)",
    [subject, alice, semester],
  );
  await db.query(
    "insert into public.academic_sections(id,user_id,semester_id,label) values($1,$2,$3,'Synthetic')",
    [section, alice, semester],
  );
  await db.query(
    `insert into public.timetable_versions(id,user_id,semester_id,section_id,label,timezone,starts_on,ends_on_exclusive,status)
    values($1,$2,$3,$4,'Test','Asia/Kolkata',${date}-365,${date}+30,'active')`,
    [version, alice, semester, section],
  );
  await addEntry();
  await p3Login(db, alice);
});
afterEach(async () => {
  await db.exec("rollback; reset role");
});

async function addEntry(
  id = entry,
  dow = weekday,
  start = "10:00",
  end = "12:00",
) {
  await db.query(
    `insert into public.timetable_entries
    (id,user_id,semester_id,section_id,version_id,subject_id,subject_code,subject_label,weekday,starts_at,ends_at,attendance_units)
    values ($1,$2,$3,$4,$5,$6,'lab1','Synthetic Lab',$7,$8,$9,2)`,
    [id, alice, semester, section, version, subject, dow, start, end],
  );
}

async function fixture(sql: string, params: unknown[] = []) {
  await db.exec("reset role");
  await db.query(sql, params);
  await p3Login(db, alice);
}

function save(overrides: Record<string, unknown> = {}) {
  return p3Rpc(db, "m4c_save_attendance", {
    p_entry_id: entry,
    p_original_date: day,
    p_status: "present",
    p_entry_revision: 1,
    p_version_revision: 1,
    p_expected_revision: 0,
    ...overrides,
  });
}
async function rejects(
  call: () => Promise<unknown>,
  code: string,
  message?: RegExp,
) {
  await db.exec("savepoint rejected");
  try {
    await expect(call()).rejects.toMatchObject({
      code,
      ...(message ? { message: expect.stringMatching(message) } : {}),
    });
  } finally {
    await db.exec("rollback to rejected; release rejected");
  }
}
async function countable() {
  return (
    await db.query(
      "select status,units_snapshot from public.m4c_countable_attendance($1)",
      [semester],
    )
  ).rows;
}
async function history() {
  return (
    await db.query(
      "select revision,actor_id,snapshot->>'status' status from public.attendance_mark_history order by revision",
    )
  ).rows;
}

test("the dashboard counts only held units from D5, never the recurring schedule, a cancellation or a second owner's marks", async () => {
  async function totals() {
    const rows = await db.query<{ mark: UnitMark }>(
      "select to_jsonb(m) mark from public.m4c_countable_attendance($1) m",
      [semester],
    );
    return aggregateMarks(rows.rows.map((r) => r.mark)).overall;
  }
  expect(await totals()).toMatchObject({ held: 0, percentage: null });
  await save({ p_original_date: prior, p_status: "cancelled" });
  expect(await totals()).toMatchObject({ held: 0, percentage: null });
  await save();
  expect(await totals()).toMatchObject({ held: 2, attended: 2, percentage: 1 });
  await save({
    p_original_date: prior,
    p_expected_revision: 1,
    p_status: "absent",
  });
  expect(await totals()).toMatchObject({
    held: 4,
    attended: 2,
    classesToAttend: 4,
  });
  await p3Login(db, bob);
  expect(await totals()).toMatchObject({ held: 0, percentage: null });
});

test("Kolkata today, past corrections, snapshots and atomic audit, without an opening balance", async () => {
  expect(await countable()).toEqual([]);
  expect(await save({ p_original_date: prior })).toMatchObject({
    status: "present",
    revision: 1,
    units_snapshot: 2,
    subject_code: "LAB1",
    subject_id: subject,
    user_id: alice,
    original_date: prior,
    effective_date: prior,
  });
  await fixture(
    "update public.timetable_entries set attendance_units=1,ends_at='11:00' where id=$1",
    [entry],
  );
  const edit = {
    p_original_date: prior,
    p_entry_revision: 2,
    p_expected_revision: 1,
    p_status: "absent",
  };
  expect(await save(edit)).toMatchObject({
    revision: 2,
    status: "absent",
    units_snapshot: 2,
  });
  expect(await save({ ...edit, p_expected_revision: 2 })).toMatchObject({
    revision: 2,
  });
  expect(await countable()).toEqual([{ status: "absent", units_snapshot: 2 }]);
  expect(await history()).toEqual([
    { revision: 1, actor_id: alice, status: "present" },
    { revision: 2, actor_id: alice, status: "absent" },
  ]);
  await save({ ...edit, p_expected_revision: 2, p_status: "cancelled" });
  expect(await countable()).toEqual([]);
  await save({ p_entry_revision: 2 });
  expect(await countable()).toEqual([{ status: "present", units_snapshot: 1 }]);
  expect((await db.query("select * from public.attendance")).rows).toEqual([]);
});

test("no client writes, foreign reads, foreign RPCs or anonymous execution", async () => {
  await save();
  for (const user of [alice, bob]) {
    await p3Login(db, user);
    for (const table of ["attendance_marks", "attendance_mark_history"]) {
      expect(
        (await db.query("select * from public." + table)).rows,
      ).toHaveLength(user === alice ? 1 : 0);
      for (const sql of [
        "insert into public." + table + " default values",
        "update public." + table + " set revision=9",
        "delete from public." + table,
      ]) {
        await rejects(() => db.exec(sql), "42501");
      }
    }
  }
  expect(await countable()).toEqual([]);
  await rejects(() => save(), "42501");
  await rejects(
    () => save({ p_status: "absent", p_expected_revision: 1 }),
    "42501",
  );
  await p3Login(db, null);
  await rejects(() => save(), "42501");
  await db.exec("set role authenticated");
  await rejects(() => save(), "42501");
  await p3Login(db, alice);
  expect(await history()).toHaveLength(1);
});

test("acceptance probes exercise authenticated D5 RPCs and RLS, then roll back both tables", async () => {
  // Run the same acceptance checks against this suite's existing in-memory fixture.
  const scripts = "../../scripts/acceptance/";
  const { runAttendanceCoverage } = await import(scripts + "coverage.mjs");
  const { createWriteAudit } = await import(scripts + "security.mjs");
  const users = { A: { id: alice }, B: { id: bob } };
  type User = keyof typeof users;
  const checks: string[] = [];
  const failures: string[] = [];
  const security = createWriteAudit({
    prefix: "acceptance-" + randomUUID(),
    write() {},
    recordFailure(name: string) {
      failures.push(name);
    },
  });
  // A rejected request must not abort later probes or the outer test transaction.
  async function request(user: User, work: () => Promise<unknown>) {
    await p3Login(db, users[user].id);
    await db.exec("savepoint probe");
    try {
      return { ok: true, data: await work() };
    } catch (error) {
      await db.exec("rollback to probe");
      if ((error as { code?: string }).code !== "42501") throw error;
      return { ok: false, data: { code: "42501" } };
    } finally {
      await db.exec("release probe");
    }
  }
  const previous = (
    await db.query<{ d: string }>(`select (${date}-14)::text d`)
  ).rows[0].d;
  await runAttendanceCoverage({
    users,
    security,
    assert(condition: unknown, reason: string) {
      expect(condition, reason).toBeTruthy();
    },
    async check(name: string, work: () => Promise<void>) {
      await work();
      checks.push(name);
      return true;
    },
    attendanceFixture: {
      async begin() {
        await db.exec("savepoint attendance_fixture");
        return {
          occurrence: {
            entry,
            semester,
            subject,
            entryRevision: 1,
            versionRevision: 1,
            units: 2,
            date: prior,
            previous,
          },
          rpc(name: string, args: Record<string, unknown>, user: User) {
            return request(user, async () => {
              if (name === "m4c_save_attendance") return p3Rpc(db, name, args);
              expect(name).toBe("m4c_countable_attendance");
              return (
                await db.query<{ mark: unknown }>(
                  "select to_jsonb(m) mark from public.m4c_countable_attendance($1) m",
                  [args.p_semester_id],
                )
              ).rows.map((r) => r.mark);
            });
          },
          rest(
            table: string,
            {
              user,
              method = "GET",
              query = {},
              body,
            }: {
              user: User;
              method?: string;
              query?: Record<string, string>;
              body?: Record<string, unknown>;
            },
          ) {
            return request(user, async () => {
              if (
                table !== "attendance_marks" &&
                table !== "attendance_mark_history"
              )
                throw new Error("Unknown D5 table");
              const target = "public." + table;
              if (method === "POST")
                return db.query(
                  "insert into " +
                    target +
                    " select * from jsonb_populate_record(null::" +
                    target +
                    ",$1)",
                  [JSON.stringify(body)],
                );
              const values: unknown[] = [];
              const where = Object.entries(query)
                .filter(([k]) => k !== "select")
                .map(([k, v]) => {
                  if (
                    !["user_id", "id", "mark_id", "revision"].includes(k) ||
                    !v.startsWith("eq.")
                  )
                    throw new Error("Unexpected D5 filter");
                  return k + "=$" + values.push(v.slice(3));
                })
                .join(" and ");
              if (method === "PATCH") {
                const change =
                  table === "attendance_marks" ? "status" : "snapshot";
                const value =
                  change === "snapshot"
                    ? JSON.stringify(body?.snapshot)
                    : body?.status;
                return db.query(
                  "update " +
                    target +
                    " set " +
                    change +
                    "=$" +
                    values.push(value) +
                    " where " +
                    where,
                  values,
                );
              }
              if (method === "DELETE")
                return db.query(
                  "delete from " + target + " where " + where,
                  values,
                );
              expect(method).toBe("GET");
              return (
                await db.query<{ row: unknown }>(
                  "select to_jsonb(t) as row from " +
                    target +
                    " t where " +
                    where,
                  values,
                )
              ).rows.map((r) => r.row);
            });
          },
        };
      },
      async rollback() {
        await db.exec(
          "rollback to attendance_fixture; release attendance_fixture; reset role",
        );
      },
      async unchanged() {
        return (
          (await db.query("select * from public.attendance_marks")).rows
            .length === 0 && (await history()).length === 0
        );
      },
    },
  });
  expect(checks).toHaveLength(21);
  expect(failures).toEqual([]);
  expect(security.report()).toEqual([]);
});

test("all D5 routines pin the search path and only the two public RPCs are callable", async () => {
  const result = await db.query<{
    name: string;
    auth: boolean;
    anon: boolean;
    service: boolean;
    safe: boolean;
    definer: boolean;
  }>(`
    select proname name, has_function_privilege('authenticated',p.oid,'execute') auth,
      has_function_privilege('anon',p.oid,'execute') anon,has_function_privilege('service_role',p.oid,'execute') service,
      proconfig @> array['search_path=""'] safe,prosecdef definer
    from pg_proc p where pronamespace='public'::regnamespace and proname like 'm4c_%'`);
  expect(result.rows).toHaveLength(7);
  for (const row of result.rows) {
    const rpc = ["m4c_save_attendance", "m4c_countable_attendance"].includes(
      row.name,
    );
    expect(row).toMatchObject({
      auth: rpc,
      anon: false,
      service: false,
      safe: true,
      definer: rpc,
    });
  }
  for (const table of ["attendance_marks", "attendance_mark_history"]) {
    for (const role of ["anon", "service_role"]) {
      expect(
        (
          await db.query(
            "select has_table_privilege($1::name,$2::text,'select,insert,update,delete,truncate') allowed",
            [role, "public." + table],
          )
        ).rows,
      ).toEqual([{ allowed: false }]);
    }
  }
});

test("rejects forged fields and relationships, missing links, wrong or deleted subject codes", async () => {
  for (const key of [
    "p_user_id",
    "p_subject_id",
    "p_units_snapshot",
    "p_effective_date",
    "p_actor_id",
  ])
    await rejects(() => save({ [key]: bob }), "42883");
  const foreign = randomUUID(),
    wrong = randomUUID(),
    other = randomUUID();
  await db.exec("reset role");
  await db.query(
    "insert into public.semesters(id,user_id,number) values($1,$2,7)",
    [other, alice],
  );
  await db.query(
    "insert into public.subjects(id,user_id,semester_id,code,name,credits) values($1,$2,$3,'LAB1','Foreign',1),($4,$5,$6,'LAB1','Other',1)",
    [foreign, bob, bobSemester, wrong, alice, other],
  );
  for (const id of [foreign, wrong])
    await rejects(
      () => db.query("update public.timetable_entries set subject_id=$1", [id]),
      "23503",
    );
  await p3Login(db, alice);
  await save();
  await db.exec("reset role");
  for (const id of [foreign, wrong])
    await rejects(
      () => db.query("update public.attendance_marks set subject_id=$1", [id]),
      "23503",
    );
  await rejects(
    () =>
      db.query("update public.attendance_marks set section_id=$1", [
        randomUUID(),
      ]),
    "23503",
  );
  await fixture("update public.timetable_entries set subject_id=null");
  await rejects(
    () => save({ p_original_date: prior, p_entry_revision: 2 }),
    "23503",
  );
  await fixture(
    "update public.timetable_entries set subject_id=$1,subject_code='THEORY1'",
    [subject],
  );
  await rejects(
    () => save({ p_original_date: prior, p_entry_revision: 3 }),
    "23503",
  );
  await fixture("update public.timetable_entries set subject_code='LAB1'");
  await fixture("update public.subjects set deleted_at=now() where id=$1", [
    subject,
  ]);
  await rejects(
    () => save({ p_original_date: prior, p_entry_revision: 4 }),
    "23503",
  );
});

test("rejects future, non-finite, off-day, invalid statuses, null and stale revisions", async () => {
  await rejects(() => save({ p_original_date: next }), "22023", /Future/);
  await rejects(
    () => save({ p_original_date: tomorrow }),
    "22023",
    /No active/,
  );
  for (const bad of [
    { p_original_date: null },
    { p_original_date: "infinity" },
    { p_status: null },
    { p_status: "unmarked" },
    { p_status: "late" },
    { p_expected_revision: -1 },
    { p_entry_id: null },
    { p_expected_revision: null },
  ])
    await rejects(() => save(bad), "22023");
  for (const bad of [
    { p_version_revision: 2 },
    { p_version_revision: null },
    { p_entry_revision: null },
    { p_entry_revision: 2 },
    { p_expected_revision: 1 },
    { p_exception_id: randomUUID() },
  ])
    await rejects(() => save(bad), "40001");
  expect(await history()).toEqual([]);
});

test("D5 locks the review semester before eligibility on both save paths (single session)", async () => {
  const { rows } = await db.query<{ name: string; body: string }>(`
    select proname name, prosrc body from pg_proc where pronamespace='public'::regnamespace
    and proname in ('m4b_p4_review_candidates','m4b_reimport_review','m4c_save_attendance')`);
  expect(rows).toHaveLength(3);
  for (const { name, body } of rows) {
    if (name !== "m4c_save_attendance") {
      expect(body).toMatch(
        /from public\.semesters where id=\w+\.semester_id and user_id=p_owner for update/i,
      );
      continue;
    }
    const lock = body.indexOf("for share of sem;");
    expect(lock).toBeGreaterThan(0);
    expect(body.slice(0, lock)).toMatch(
      /from public\.semesters sem[\s\S]+t\.semester_id = sem\.id[\s\S]+sem\.user_id = uid and t\.id = p_entry_id/,
    );
    expect(lock).toBeLessThan(body.indexOf("select * into mark"));
    expect(lock).toBeLessThan(body.indexOf("public.m4c_block_reason(mark)"));
  }
  await save();
  expect(
    (
      await db.query(`select mode from pg_locks where pid=pg_backend_pid()
    and relation='public.semesters'::regclass and mode='RowShareLock' and granted`)
    ).rows,
  ).toHaveLength(1);
});

test("one row per original date, including retries and competing revisions", async () => {
  await save();
  await rejects(() => save(), "40001");
  await save({ p_status: "absent", p_expected_revision: 1 });
  await rejects(
    () => save({ p_status: "present", p_expected_revision: 1 }),
    "40001",
  );
  await db.exec("reset role");
  await rejects(
    () =>
      db.exec(`insert into public.attendance_marks
    select (jsonb_populate_record(null::public.attendance_marks,to_jsonb(m)||jsonb_build_object('id',gen_random_uuid()))).*
    from public.attendance_marks m`),
    "23505",
  );
  expect(await history()).toHaveLength(2);
  expect(await countable()).toEqual([{ status: "absent", units_snapshot: 2 }]);
});

test("audit failure rolls back the mark, and existing history cannot be edited or deleted", async () => {
  await save();
  await db.exec("reset role");
  await rejects(
    () => db.exec("truncate public.attendance_mark_history"),
    "55000",
    /immutable/,
  );
  await rejects(
    () => db.exec("truncate public.attendance_marks cascade"),
    "55000",
    /immutable/,
  );
  await rejects(
    () => db.exec("delete from public.attendance_mark_history"),
    "55000",
  );
  await rejects(
    () => db.exec("update public.attendance_mark_history set snapshot='{}'"),
    "55000",
  );
  await fixture(
    "alter table public.attendance_mark_history add constraint simulate_failure check (revision=1)",
  );
  await rejects(
    () => save({ p_status: "absent", p_expected_revision: 1 }),
    "23514",
  );
  expect(await history()).toHaveLength(1);
  expect(await countable()).toEqual([{ status: "present", units_snapshot: 2 }]);
});

test("inactive, out of range and deleted entries reject new marks, archived marks stay editable", async () => {
  await fixture("update public.timetable_versions set status='draft'");
  await rejects(() => save({ p_version_revision: 2 }), "22023");
  await fixture(
    `update public.timetable_versions set status='active',ends_on_exclusive=${date}`,
  );
  await rejects(() => save({ p_version_revision: 3 }), "22023");
  await fixture(
    `update public.timetable_versions set starts_on=${date}, ends_on_exclusive=${date}+1`,
  );
  await rejects(
    () => save({ p_version_revision: 4, p_original_date: prior }),
    "22023",
  );
  await save({ p_version_revision: 4 });
  await fixture("update public.timetable_versions set status='archived'");
  await save({
    p_version_revision: 5,
    p_expected_revision: 1,
    p_status: "absent",
  });
  await fixture(
    "update public.timetable_versions set status='active',starts_on=$1",
    [prior],
  );
  await fixture("update public.timetable_entries set deleted_at=now()");
  await rejects(
    () =>
      save({
        p_version_revision: 6,
        p_entry_revision: 2,
        p_original_date: prior,
      }),
    "22023",
  );
});

async function addEvent(
  category: string,
  label: string | null = null,
  start: string | null = null,
  end: string | null = null,
  owner = alice,
) {
  const id = randomUUID();
  await fixture(
    `insert into public.academic_events(id,user_id,semester_id,title,category,starts_on,ends_on_exclusive,
    description,reviewed_by,subject_label,start_time,end_time,exam_date_confirmed_by,exam_date_confirmed_at)
    values($1,$2,$3,'Synthetic '||$1::uuid::text,$4,${date},${date}+1,'',$2,$5,$6,$7,
    case when $4 in ('exam','exam_period') then $2::uuid end,case when $4 in ('exam','exam_period') then now() end)`,
    [
      id,
      owner,
      owner === alice ? semester : bobSemester,
      category,
      label,
      start,
      end,
    ],
  );
  return id;
}

test.each(["holiday", "vacation", "closure"])(
  "a reviewed %s prevents marking, including edits, until withdrawn",
  async (category) => {
    await addEvent(category, null, null, null, bob);
    await save();
    const id = await addEvent(category);
    expect(await countable()).toEqual([]);
    await rejects(
      () => save({ p_expected_revision: 1, p_status: "absent" }),
      "22023",
      /calendar/,
    );
    expect(await history()).toHaveLength(1);
    await save({ p_original_date: prior });
    await fixture(
      "update public.academic_events set calendar_status='withdrawn',revision=revision+1 where id=$1",
      [id],
    );
    expect(await countable()).toHaveLength(2);
    await save({ p_expected_revision: 1, p_status: "absent" });
  },
);

test("only a confirmed, timed, overlapping exam for this subject blocks attendance", async () => {
  await addEvent("exam_period", "LAB1", "10:00", "12:00");
  await addEvent("exam", "THEORY1", "10:00", "12:00");
  await addEvent("exam", "LAB1", "09:00", "10:00");
  await addEvent("exam", "LAB1", "12:00", "14:00");
  await addEvent("exam", "LAB1", null, "11:00");
  await addEvent("exam", "LAB1", "11:00", null);
  await addEvent("exam", null, "10:00", "12:00");
  await save();
  expect(await countable()).toHaveLength(1);
  await addEvent("exam", " lab1 ", "11:59", "12:30");
  expect(await countable()).toEqual([]);
  await rejects(
    () => save({ p_status: "cancelled", p_expected_revision: 1 }),
    "22023",
    /calendar/,
  );
});

test("matching by unambiguous subject name works, ambiguous names do not cancel a different stream", async () => {
  await addEvent("exam", " synthetic lab ", "09:00", "10:01");
  await rejects(() => save(), "22023", /calendar/);
  await fixture(
    "insert into public.subjects(user_id,semester_id,code,name,credits) values($1,$2,'THEORY1','Synthetic Lab',1)",
    [alice, semester],
  );
  await save();
  expect(await countable()).toHaveLength(1);
});

test("an exact exam code wins over a different subject's name in the same semester", async () => {
  const theory = randomUUID();
  await fixture(
    "insert into public.subjects(id,user_id,semester_id,code,name,credits) values($1,$2,$3,'TH1',' lab1 ',1)",
    [theory, alice, semester],
  );
  await addEvent("exam", " LAB1 ", "10:00", "12:00");
  await rejects(() => save(), "22023", /calendar/);
  await fixture(
    "update public.timetable_entries set subject_id=$1,subject_code='TH1'",
    [theory],
  );
  expect(await save({ p_entry_revision: 2 })).toMatchObject({
    subject_id: theory,
  });
  expect(await countable()).toHaveLength(1);
});

test("empty exam names and blank labels never identify a subject", async () => {
  await fixture("update public.subjects set name='   ' where id=$1", [subject]);
  await addEvent("exam", " ", "10:00", "12:00");
  await save();
  expect(await countable()).toHaveLength(1);
});

async function moveClass(from: string, to: string) {
  const id = randomUUID();
  await fixture(
    `insert into public.timetable_exceptions(
    id,user_id,semester_id,section_id,version_id,entry_id,kind,recurrence_mode,starts_on,ends_on_exclusive,
    teaching_effect,replacement_on,replacement_starts_at,replacement_ends_at,reason)
    values($1,$2,$3,$4,$5,$6,'reschedule','once',$7,$7::date+1,'reschedule',$8,'13:00','15:00','Synthetic')`,
    [id, alice, semester, section, version, entry, from, to],
  );
  return { p_original_date: from, p_exception_id: id, p_exception_revision: 1 };
}

test("reschedules keep one original key and validate effective time, date, replacement identity and revision", async () => {
  const moved = await moveClass(prior, day);
  await rejects(() => save({ p_original_date: prior }), "40001");
  await rejects(() => save({ ...moved, p_exception_revision: 2 }), "40001");
  await rejects(
    () => save({ ...moved, p_exception_id: randomUUID() }),
    "40001",
  );
  await addEvent("exam", "LAB1", "10:00", "12:00");
  expect(await save(moved)).toMatchObject({
    original_date: prior,
    effective_date: day,
    units_snapshot: 2,
  });
  await rejects(() => save(moved), "40001");
  await addEvent("exam", "LAB1", "14:00", "16:00");
  expect(await countable()).toEqual([]);
  await rejects(
    () => save({ ...moved, p_expected_revision: 1, p_status: "absent" }),
    "22023",
    /calendar/,
  );
});

test("a future replacement cannot be marked from the past original", async () => {
  const moved = await moveClass(prior, tomorrow);
  await rejects(() => save(moved), "22023", /Future/);
});

test("cancellation on a replacement day prevents marking the moved class", async () => {
  const moved = await moveClass(prior, day);
  await fixture(
    `insert into public.timetable_exceptions(user_id,semester_id,section_id,version_id,kind,recurrence_mode,
    starts_on,ends_on_exclusive,teaching_effect,reason)
    values($1,$2,$3,$4,'closure','once',${date},${date}+1,'cancel','Closed')`,
    [alice, semester, section, version],
  );
  await rejects(() => save(moved), "22023", /Cancelled replacement/);
});

test("a cancelled regular occurrence leaves another week's incoming replacement eligible", async () => {
  const moved = await moveClass(prior, day);
  await fixture(
    `insert into public.timetable_exceptions(user_id,semester_id,section_id,version_id,entry_id,
      kind,recurrence_mode,starts_on,ends_on_exclusive,teaching_effect,reason)
    values($1,$2,$3,$4,$5,'cancellation','once',${date},${date}+1,'cancel','Regular class only')`,
    [alice, semester, section, version, entry],
  );
  await rejects(() => save(), "22023", /Cancelled class/);
  await save(moved);
  expect(await countable()).toHaveLength(1);
  await save({ ...moved, p_expected_revision: 1, p_status: "absent" });
  expect(await countable()).toEqual([{ status: "absent", units_snapshot: 2 }]);
});

test("recurring cancellations respect cadence, information only exceptions and overlapping effects", async () => {
  await fixture(
    `insert into public.timetable_exceptions(user_id,semester_id,section_id,version_id,entry_id,kind,recurrence_mode,
    interval_weeks,starts_on,ends_on_exclusive,teaching_effect,reason)
    values($1,$2,$3,$4,$5,'cancellation','weekly',2,${date}-14,${date}+1,'cancel','Synthetic'),
    ($1,$2,$3,$4,null,'holiday','range',null,${date}-14,${date}+1,'none','Info')`,
    [alice, semester, section, version, entry],
  );
  await rejects(() => save(), "22023", /Cancelled class/);
  await save({ p_original_date: prior });
  await fixture(
    "update public.timetable_exceptions set teaching_effect='cancel' where kind='holiday'",
  );
  await rejects(() => save(), "22023", /Unresolved/);
  expect(await countable()).toEqual([]);
});

test("overlapping classes, active versions and incoming replacements require review", async () => {
  await db.exec("reset role");
  await addEntry(randomUUID(), weekday, "11:00", "13:00");
  await p3Login(db, alice);
  await rejects(() => save(), "22023", /overlap/);
  await fixture(
    "update public.timetable_entries set deleted_at=now() where id<>$1",
    [entry],
  );
  await fixture(
    `insert into public.timetable_versions(user_id,semester_id,section_id,label,timezone,starts_on,ends_on_exclusive,status)
    values($1,$2,$3,'Other','Asia/Kolkata',${date}-2,${date}+2,'active')`,
    [alice, semester, section],
  );
  await rejects(() => save(), "22023", /overlap/);
  await fixture(
    "update public.timetable_versions set status='archived' where id<>$1",
    [version],
  );
  await moveClass(prior, day);
  await fixture(
    "update public.timetable_exceptions set replacement_starts_at='11:00'",
  );
  await rejects(() => save(), "22023", /overlap/);
});

test("mismatched one- and two-hour units require correction before the first mark", async () => {
  await fixture("update public.timetable_entries set attendance_units=1");
  await rejects(() => save({ p_entry_revision: 2 }), "22023", /units/);
  await fixture(
    "update public.timetable_entries set attendance_units=2, ends_at='11:00'",
  );
  await rejects(() => save({ p_entry_revision: 3 }), "22023", /units/);
  expect(await history()).toEqual([]);
});

test("a pending date, foreign semester and withdrawn closure cannot block a new mark", async () => {
  const source = randomUUID(),
    run = randomUUID();
  await fixture(
    `insert into public.academic_sources(id,user_id,semester_id,source_kind,object_key,original_filename,mime_type,size_bytes,sha256,status)
    values($1,$2,$3,'document',$2::uuid::text||'/'||$1::uuid::text||'/original.pdf','fixture.pdf','application/pdf',100,repeat('a',64),'ready')`,
    [source, alice, semester],
  );
  await fixture(
    `insert into public.extraction_runs(id,user_id,semester_id,source_id,source_revision,status,provider_id,provider_version,deadline_at)
    values($1,$2,$3,$4,1,'completed','fixture','1',now())`,
    [run, alice, semester, source],
  );
  await fixture(
    `insert into public.event_candidates(user_id,semester_id,source_id,run_id,page_number,line_number,
    evidence_quote,method,proposed,draft)
    select $1,$2,$3,$4,1,1,'Synthetic holiday','pdf_text',value,value from
    (select jsonb_build_object('category','holiday','starts_on',${date},'ends_on_exclusive',${date}+1) as value) proposed`,
    [alice, semester, source, run],
  );
  const id = await addEvent("holiday");
  await rejects(() => save(), "22023", /calendar/);
  await fixture(
    "update public.academic_events set calendar_status='withdrawn' where id=$1",
    [id],
  );
  const other = randomUUID();
  await fixture(
    "insert into public.semesters(id,user_id,number) values($1,$2,7)",
    [other, alice],
  );
  await fixture(
    `insert into public.academic_events(user_id,semester_id,title,category,starts_on,ends_on_exclusive,description,reviewed_by)
      values ($1,$2,'Other term','holiday',${date},${date}+1,'',$1)`,
    [alice, other],
  );
  await save();
  expect(await countable()).toHaveLength(1);
});

test("changing or removing a replacement preserves the record but requires review before counting", async () => {
  const moved = await moveClass(prior, day);
  await save(moved);
  await fixture(
    "update public.timetable_exceptions set replacement_starts_at='13:15'",
  );
  await rejects(
    () => save({ ...moved, p_status: "absent", p_expected_revision: 1 }),
    "40001",
  );
  await rejects(
    () =>
      save({
        ...moved,
        p_status: "absent",
        p_expected_revision: 1,
        p_exception_revision: 2,
      }),
    "22023",
    /review/,
  );
  expect(await countable()).toEqual([]);
  await fixture("update public.timetable_exceptions set deleted_at=now()");
  await rejects(
    () =>
      save({
        p_original_date: prior,
        p_status: "absent",
        p_expected_revision: 1,
      }),
    "22023",
    /review/,
  );
  expect(await countable()).toEqual([]);
  expect(await history()).toHaveLength(1);
});

test("historical correction keeps the first subject when the timetable is relinked", async () => {
  await save({ p_original_date: prior });
  const theory = randomUUID();
  await fixture(
    "insert into public.subjects(id,user_id,semester_id,code,name,credits) values($1,$2,$3,'THEORY1','Synthetic Theory',1)",
    [theory, alice, semester],
  );
  await fixture(
    "update public.timetable_entries set subject_id=$1,subject_code='THEORY1'",
    [theory],
  );
  expect(
    await save({
      p_original_date: prior,
      p_entry_revision: 2,
      p_expected_revision: 1,
      p_status: "absent",
    }),
  ).toMatchObject({ subject_id: subject, subject_code: "LAB1" });
  expect(await save({ p_entry_revision: 2 })).toMatchObject({
    subject_id: theory,
    subject_code: "THEORY1",
  });
});

test("reusing a former regular slot cannot lock a past mark or weaken checks on new marks", async () => {
  await save({ p_original_date: prior });
  await fixture(
    "update public.timetable_entries set starts_at='13:00', ends_at='15:00'",
  );
  await db.exec("reset role");
  await addEntry(randomUUID());
  await addEntry(randomUUID(), weekday, "14:00", "16:00");
  await p3Login(db, alice);
  await rejects(() => save({ p_entry_revision: 2 }), "22023", /overlap/);
  expect(
    await save({
      p_original_date: prior,
      p_entry_revision: 2,
      p_expected_revision: 1,
      p_status: "absent",
    }),
  ).toMatchObject({ starts_at: "10:00:00", ends_at: "12:00:00", revision: 2 });
});

test("a conflicting original peer becoming uncancelled still blocks correction", async () => {
  const peer = randomUUID();
  await db.exec("reset role");
  await addEntry(peer);
  await fixture(
    `insert into public.timetable_exceptions(user_id,semester_id,section_id,version_id,entry_id,
      kind,recurrence_mode,starts_on,ends_on_exclusive,teaching_effect,reason)
    values($1,$2,$3,$4,$5,'cancellation','once',${date},${date}+1,'cancel','Other slot')`,
    [alice, semester, section, version, peer],
  );
  await save();
  await fixture("update public.timetable_exceptions set deleted_at=now()");
  await rejects(
    () => save({ p_expected_revision: 1, p_status: "absent" }),
    "22023",
    /overlap/,
  );
});

test("reconciliation is explicit, owner-only and audited even without a status change", async () => {
  const moved = await moveClass(prior, day);
  await rejects(() => save({ ...moved, p_reconcile: true }), "22023");
  await save(moved);
  const review = { ...moved, p_reconcile: true, p_expected_revision: 1 };
  await rejects(() => save(review), "22023", /No changed/);
  await fixture(
    "update public.timetable_exceptions set replacement_starts_at='15:00',replacement_ends_at='17:00'",
  );
  await rejects(() => save(review), "40001");
  const current = { ...review, p_exception_revision: 2 };
  await p3Login(db, bob);
  await rejects(() => save(current), "42501");
  await p3Login(db, alice);
  await rejects(() => save({ ...current, p_version_revision: 2 }), "40001");
  await rejects(
    () => save({ ...current, p_exception_id: randomUUID() }),
    "40001",
  );
  await rejects(
    () => save({ ...current, p_reconcile: false }),
    "22023",
    /review/,
  );
  expect(await save(current)).toMatchObject({
    revision: 2,
    starts_at: "15:00:00",
    exception_revision: 2,
  });
  await rejects(() => save(current), "40001");
  await save({
    ...current,
    p_expected_revision: 2,
    p_reconcile: false,
    p_status: "absent",
  });
  expect(await countable()).toEqual([{ status: "absent", units_snapshot: 2 }]);

  // Removing a move restores the first regular slot, even after editing the weekly timetable.
  await fixture("update public.timetable_exceptions set deleted_at=now()");
  await fixture(
    "update public.timetable_entries set starts_at='08:00',ends_at='09:00',attendance_units=1,subject_id=null",
  );
  await db.exec("reset role");
  await addEntry(randomUUID());
  await p3Login(db, alice);
  const undo = {
    p_original_date: prior,
    p_reconcile: true,
    p_expected_revision: 3,
    p_status: "absent",
  };
  await rejects(() => save(undo), "40001");
  expect(await save({ ...undo, p_entry_revision: 2 })).toMatchObject({
    revision: 4,
    original_date: prior,
    effective_date: prior,
    starts_at: "10:00:00",
    ends_at: "12:00:00",
    exception_id: null,
    exception_revision: null,
    units_snapshot: 2,
    subject_id: subject,
  });
  await save({
    p_original_date: prior,
    p_entry_revision: 2,
    p_expected_revision: 4,
  });
  expect(await countable()).toEqual([{ status: "present", units_snapshot: 2 }]);
  expect(
    (
      await db.query(`select operation,snapshot->>'starts_at' as start_time,
    snapshot->>'subject_id' as subject_id,snapshot->>'units_snapshot' units,actor_id
    from public.attendance_mark_history order by revision`)
    ).rows,
  ).toEqual(
    [
      ["create", "13:00:00"],
      ["reconcile", "15:00:00"],
      ["correct", "15:00:00"],
      ["reconcile", "10:00:00"],
      ["correct", "10:00:00"],
    ].map(([operation, start_time]) => ({
      operation,
      start_time,
      subject_id: subject,
      units: "2",
      actor_id: alice,
    })),
  );
});

test("reconciliation rejects future dates, overlapping slots, reviewed closures and failed audit writes", async () => {
  await save({ p_original_date: prior });
  const moved = await moveClass(prior, tomorrow);
  const review = { ...moved, p_reconcile: true, p_expected_revision: 1 };
  await rejects(() => save(review), "22023", /Future/);
  await fixture(
    "update public.timetable_exceptions set replacement_on=$1,replacement_starts_at='11:00'",
    [day],
  );
  await rejects(
    () => save({ ...review, p_exception_revision: 2 }),
    "22023",
    /overlap/,
  );
  await fixture(
    "update public.timetable_exceptions set replacement_starts_at='13:00'",
  );
  const current = { ...review, p_exception_revision: 3 };
  await addEvent("holiday");
  await rejects(() => save(current), "22023", /calendar/);
  await fixture(
    "update public.academic_events set calendar_status='withdrawn'",
  );
  await db.exec(
    "reset role; alter table public.attendance_mark_history add constraint no_review check (operation <> 'reconcile')",
  );
  await p3Login(db, alice);
  await rejects(() => save(current), "23514");
  expect(await history()).toHaveLength(1);
  expect(await countable()).toEqual([]);
  await db.exec(
    "reset role; alter table public.attendance_mark_history drop constraint no_review",
  );
  await p3Login(db, alice);
  expect(await save(current)).toMatchObject({
    revision: 2,
    effective_date: day,
    exception_id: moved.p_exception_id,
  });
});

test("erasing an account removes its marks and history while preserving the other account", async () => {
  await save();
  await db.exec("reset role");
  await db.query("delete from auth.users where id=$1", [alice]);
  expect(await history()).toEqual([]);
  expect(
    (await db.query("select id from public.attendance_marks")).rows,
  ).toEqual([]);
  expect((await db.query("select id from auth.users")).rows).toEqual([
    { id: bob },
  ]);
});

test("D5 rollback refuses to destroy recorded attendance", async () => {
  await save();
  await db.exec("reset role");
  const rollback = await readFile(
    new URL("../rollback/" + filename, import.meta.url),
    "utf8",
  );
  await rejects(() => db.exec(rollback), "55000", /D5 data exists/);
  expect(await history()).toHaveLength(1);
});
