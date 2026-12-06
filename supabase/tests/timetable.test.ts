import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const alice = "00000000-0000-4000-8000-000000000001";
const bob = "00000000-0000-4000-8000-000000000002";
const semA = "00000000-0000-4000-8000-000000000003";
const semA2 = "00000000-0000-4000-8000-000000000004";
const semB = "00000000-0000-4000-8000-000000000005";
const subjectA = "00000000-0000-4000-8000-000000000006";
const subjectA2 = "00000000-0000-4000-8000-000000000007";
const tables = [
  "academic_sections",
  "timetable_versions",
  "timetable_entries",
  "timetable_exceptions",
  "calendar_revisions",
];
let db: PGlite;
const migrationUrl = new URL(
  "../migrations/202612060001_m4b_timetable_foundation.sql",
  import.meta.url,
);
const initialUrl = new URL(
  "../migrations/202612050001_initial.sql",
  import.meta.url,
);

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`create schema auth;
    create table auth.users(id uuid primary key);
    create role anon; create role authenticated; create role service_role bypassrls;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, service_role;
    grant execute on function auth.uid() to authenticated, service_role;`);
  await db.exec(await readFile(initialUrl, "utf8"));
  await db.exec(await readFile(migrationUrl, "utf8"));
  await db.query("insert into auth.users values ($1),($2)", [alice, bob]);
  await db.query(
    "insert into public.semesters(id,user_id,number) values($1,$2,6),($3,$2,7),($4,$5,6)",
    [semA, alice, semA2, semB, bob],
  );
  // Synthetic regression data only, not inferred university credits or dates.
  await db.query(
    "insert into public.subjects(id,user_id,semester_id,name,credits) values($1,$2,$3,'Synthetic theory',4),($4,$2,$5,'Other semester',3)",
    [subjectA, alice, semA, subjectA2, semA2],
  );
  await db.query(
    "insert into public.attendance(subject_id,user_id,attended,held) values($1,$2,30,40)",
    [subjectA, alice],
  );
  await login(alice);
}, 20_000);
afterEach(async () => {
  await db?.close();
});

async function login(user: string) {
  await db.exec("reset role; set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
}
type Save = {
  applied: boolean;
  record: Record<string, unknown> | null;
  warnings: { code: string; record_id: string; requires_resolution: boolean }[];
};
async function save(
  entity: string,
  id: string,
  revision: number,
  data: Record<string, unknown>,
  acknowledge = false,
): Promise<Save> {
  return (
    await db.query<{ result: Save }>(
      "select public.m4b_save_timetable($1,$2,$3,$4::jsonb,$5) result",
      [entity, id, revision, JSON.stringify(data), acknowledge],
    )
  ).rows[0].result;
}
async function plan(semester = semA, sectionLabel = "A") {
  const section = randomUUID(),
    version = randomUUID(),
    entry = randomUUID();
  await save("academic_sections", section, 0, {
    semester_id: semester,
    label: sectionLabel,
  });
  await save("timetable_versions", version, 0, {
    semester_id: semester,
    section_id: section,
    label: "Synthetic teaching window",
    timezone: "Asia/Kolkata",
    starts_on: "2027-01-04",
    ends_on_exclusive: "2027-02-01",
  });
  await save("timetable_entries", entry, 0, {
    semester_id: semester,
    section_id: section,
    version_id: version,
    subject_label: "Synthetic lab",
    weekday: 1,
    starts_at: "13:00",
    ends_at: "15:00",
    attendance_units: 2,
  });
  return {
    section,
    version,
    entry,
    scope: { semester_id: semester, section_id: section, version_id: version },
  };
}
function exception(
  p: Awaited<ReturnType<typeof plan>>,
  extra: Record<string, unknown> = {},
) {
  return {
    ...p.scope,
    entry_id: p.entry,
    kind: "reschedule",
    recurrence_mode: "once",
    starts_on: "2027-01-04",
    ends_on_exclusive: "2027-01-05",
    teaching_effect: "reschedule",
    replacement_on: "2027-01-05",
    replacement_starts_at: "13:00",
    replacement_ends_at: "15:00",
    reason: "Synthetic one-time move",
    ...extra,
  };
}

describe("D1 foundation", () => {
  test("enables RLS on all five new tables and denies direct client mutations", async () => {
    const p = await plan();
    for (const table of tables) {
      expect(
        (
          await db.query<{ rowsecurity: boolean }>(
            "select rowsecurity from pg_tables where schemaname='public' and tablename=$1",
            [table],
          )
        ).rows[0].rowsecurity,
      ).toBe(true);
      await expect(
        db.exec("update public." + table + " set user_id=user_id"),
      ).rejects.toThrow(/permission denied/);
      await expect(db.exec("delete from public." + table)).rejects.toThrow(
        /permission denied/,
      );
    }
    await expect(
      db.query(
        "insert into academic_sections(user_id,semester_id,label) values($1,$2,'Forged')",
        [alice, semA],
      ),
    ).rejects.toThrow(/permission denied/);
    expect(
      (await db.query("select * from timetable_entries where id=$1", [p.entry]))
        .rows,
    ).toHaveLength(1);
  });

  test("isolates every row, RPC and warning lookup across users and anonymous callers", async () => {
    const p = await plan();
    await save("timetable_exceptions", randomUUID(), 0, exception(p));
    await login(bob);
    for (const table of tables)
      expect(
        (await db.query("select * from public." + table)).rows,
      ).toHaveLength(0);
    await expect(
      save("academic_sections", p.section, 1, { label: "Stolen" }),
    ).rejects.toThrow(/Revision conflict/);
    await expect(
      save("academic_sections", randomUUID(), 0, {
        semester_id: semA,
        label: "Foreign",
      }),
    ).rejects.toThrow();
    expect(
      (
        await db.query(
          "select m4b_timetable_warnings('timetable_entries',$1) warnings",
          [p.entry],
        )
      ).rows,
    ).toEqual([{ warnings: [] }]);
    await db.exec("reset role; set role anon");
    for (const table of tables)
      await expect(db.exec("select * from public." + table)).rejects.toThrow(
        /permission denied/,
      );
    await expect(
      save("academic_sections", randomUUID(), 0, {
        semester_id: semB,
        label: "No auth",
      }),
    ).rejects.toThrow(/permission denied/);
  });

  test("supports independent semesters/sections, nullable faculty/room and no invented credits", async () => {
    const first = await plan(),
      second = await plan(semA2),
      third = await plan(semA, "B");
    expect(first.section).not.toBe(second.section);
    const rows = (
      await db.query<{ faculty: null; room: null; subject_id: null }>(
        "select faculty,room,subject_id from timetable_entries",
      )
    ).rows;
    expect(rows).toHaveLength(3);
    expect(
      rows.every(
        (r) => r.faculty === null && r.room === null && r.subject_id === null,
      ),
    ).toBe(true);
    await expect(
      save("academic_sections", randomUUID(), 0, {
        semester_id: semA,
        label: " a ",
      }),
    ).rejects.toThrow();
    expect(third.version).not.toBe(first.version);
  });

  test("rejects cross-owner, cross-semester, cross-section and cross-version references", async () => {
    const a = await plan(),
      b = await plan(semA2),
      c = await plan(semA, "B");
    await expect(
      save("timetable_versions", randomUUID(), 0, {
        semester_id: semA2,
        section_id: a.section,
        label: "Wrong semester",
        timezone: "Asia/Kolkata",
      }),
    ).rejects.toThrow();
    await expect(
      save("timetable_entries", randomUUID(), 0, {
        ...a.scope,
        section_id: c.section,
        subject_label: "Wrong section",
        weekday: 2,
        starts_at: "08:00",
        ends_at: "09:00",
        attendance_units: 1,
      }),
    ).rejects.toThrow();
    await expect(
      save("timetable_entries", a.entry, 1, { subject_id: subjectA2 }),
    ).rejects.toThrow();
    await expect(
      save(
        "timetable_exceptions",
        randomUUID(),
        0,
        exception(a, { entry_id: b.entry }),
      ),
    ).rejects.toThrow();
    await expect(
      save("timetable_versions", randomUUID(), 0, {
        semester_id: semA,
        section_id: a.section,
        label: "Bad predecessor",
        timezone: "Asia/Kolkata",
        supersedes_id: b.version,
      }),
    ).rejects.toThrow();
    await login(bob);
    await expect(
      save("timetable_versions", randomUUID(), 0, {
        semester_id: semB,
        section_id: a.section,
        label: "Foreign",
        timezone: "Asia/Kolkata",
      }),
    ).rejects.toThrow();
  });

  test("CAS updates reject stale revisions and cannot forge immutable metadata", async () => {
    const p = await plan();
    expect(
      (await save("timetable_entries", p.entry, 1, { room: "432 A" })).record
        ?.revision,
    ).toBe(2);
    await expect(
      save("timetable_entries", p.entry, 1, { room: "Lost update" }),
    ).rejects.toThrow(/Revision conflict/);
    expect(
      (
        await db.query(
          "select room,revision from timetable_entries where id=$1",
          [p.entry],
        )
      ).rows,
    ).toEqual([{ room: "432 A", revision: 2 }]);
    for (const payload of [
      { user_id: bob },
      { revision: 99 },
      { created_at: "2000-01-01" },
      { id: randomUUID() },
    ])
      await expect(
        save("timetable_entries", p.entry, 2, payload),
      ).rejects.toThrow(/protected field/);
    await expect(
      save("timetable_entries", p.entry, 2, { semester_id: semA2 }),
    ).rejects.toThrow(/immutable/);
    await expect(
      save("calendar_revisions", randomUUID(), 0, {}),
    ).rejects.toThrow(/Unsupported entity/);
  });

  test("generates append-only audit history and rolls back audits on invalid writes", async () => {
    const p = await plan();
    await save("timetable_entries", p.entry, 1, {
      faculty: "Synthetic faculty",
    });
    const history = (
      await db.query<{
        actor_id: string;
        revision: number;
        before_data: Record<string, unknown> | null;
        after_data: Record<string, unknown>;
      }>(
        "select * from calendar_revisions where record_id=$1 order by revision",
        [p.entry],
      )
    ).rows;
    expect(history.map((r) => [r.actor_id, r.revision])).toEqual([
      [alice, 1],
      [alice, 2],
    ]);
    expect(history[0].before_data).toBeNull();
    expect(history[1].before_data?.faculty).toBeNull();
    expect(history[1].after_data.faculty).toBe("Synthetic faculty");
    await expect(
      save("timetable_entries", p.entry, 2, { ends_at: "12:00" }),
    ).rejects.toThrow();
    expect(
      (
        await db.query("select * from calendar_revisions where record_id=$1", [
          p.entry,
        ])
      ).rows,
    ).toHaveLength(2);
    await expect(
      db.query(
        "insert into calendar_revisions(user_id,entity,record_id,revision,operation,after_data) values($1,'academic_sections',$2,9,'update','{}')",
        [alice, p.section],
      ),
    ).rejects.toThrow(/permission denied/);
  });

  test("does not silently overwrite conflicts; explicit acknowledgement preserves both entries", async () => {
    const p = await plan(),
      id = randomUUID();
    const data = {
      ...p.scope,
      subject_label: "Overlapping class",
      weekday: 1,
      starts_at: "14:00",
      ends_at: "15:00",
      attendance_units: 1,
    };
    const blocked = await save("timetable_entries", id, 0, data);
    expect(blocked.applied).toBe(false);
    expect(blocked.warnings[0].code).toBe("entry_overlap");
    expect(
      (
        await db.query("select * from calendar_revisions where record_id=$1", [
          id,
        ])
      ).rows,
    ).toHaveLength(0);
    const confirmed = await save("timetable_entries", id, 0, data, true);
    expect(confirmed.applied).toBe(true);
    expect(confirmed.warnings).toHaveLength(1);
    expect(
      (await db.query("select * from timetable_entries")).rows,
    ).toHaveLength(2);
  });

  test("activation requires real ranges/timezones and overlapping versions need resolution", async () => {
    const p = await plan(),
      id = randomUUID();
    await expect(
      save("timetable_versions", randomUUID(), 0, {
        semester_id: semA,
        section_id: p.section,
        label: "No dates",
        timezone: "Asia/Kolkata",
        status: "active",
      }),
    ).rejects.toThrow();
    await expect(
      save("timetable_versions", p.version, 1, { timezone: "Not/AZone" }),
    ).rejects.toThrow(/timezone/);
    await save("timetable_versions", p.version, 1, { status: "active" });
    const result = await save(
      "timetable_versions",
      id,
      0,
      {
        semester_id: semA,
        section_id: p.section,
        label: "Another active",
        timezone: "Asia/Kolkata",
        status: "active",
        starts_on: "2027-01-04",
        ends_on_exclusive: "2027-02-01",
      },
      true,
    );
    expect(result.applied).toBe(false);
    expect(result.warnings[0].requires_resolution).toBe(true);
    expect(
      (await db.query("select * from timetable_versions where status='active'"))
        .rows,
    ).toHaveLength(1);
  });

  test("one-time rescheduling preserves one original key and one replacement", async () => {
    const p = await plan(),
      id = randomUUID();
    const created = await save("timetable_exceptions", id, 0, exception(p));
    expect(created.record?.entry_id).toBe(p.entry);
    await expect(
      save("timetable_exceptions", randomUUID(), 0, exception(p)),
    ).rejects.toThrow();
    await expect(
      save("timetable_exceptions", id, 0, exception(p)),
    ).rejects.toThrow(/Revision conflict/);
    const moved = await save("timetable_exceptions", id, 1, {
      replacement_on: "2027-01-06",
    });
    expect(moved.record?.revision).toBe(2);
    expect(
      (await db.query("select * from timetable_entries")).rows,
    ).toHaveLength(1);
    expect(
      (
        await db.query(
          "select entry_id,starts_on::text,replacement_on::text from timetable_exceptions",
        )
      ).rows,
    ).toEqual([
      {
        entry_id: p.entry,
        starts_on: "2027-01-04",
        replacement_on: "2027-01-06",
      },
    ]);
    await expect(
      save("timetable_exceptions", id, 2, { starts_on: "2027-01-11" }),
    ).rejects.toThrow(/identity is immutable/);
    await expect(
      save("timetable_entries", p.entry, 1, { weekday: 2 }),
    ).rejects.toThrow(/orphan/);
  });

  test("validates reschedule dates, parent ranges, replacement shape and original weekday", async () => {
    const p = await plan();
    for (const patch of [
      { starts_on: "2027-01-05", ends_on_exclusive: "2027-01-06" },
      { replacement_on: "2027-02-01" },
      { replacement_on: null },
      { replacement_starts_at: "16:00" },
      { recurrence_mode: "weekly", interval_weeks: 1 },
      { kind: "holiday", teaching_effect: "cancel" },
    ])
      await expect(
        save("timetable_exceptions", randomUUID(), 0, exception(p, patch)),
      ).rejects.toThrow();
    await expect(
      save(
        "timetable_exceptions",
        randomUUID(),
        0,
        exception(p, { ends_on_exclusive: "2027-01-06" }),
      ),
    ).rejects.toThrow();
  });

  test("stores bounded recurring and whole-version exceptions without implicit precedence", async () => {
    const p = await plan();
    const recurring = exception(p, {
      kind: "cancellation",
      recurrence_mode: "weekly",
      ends_on_exclusive: "2027-01-25",
      interval_weeks: 2,
      teaching_effect: "cancel",
      replacement_on: null,
      replacement_starts_at: null,
      replacement_ends_at: null,
    });
    await expect(
      save("timetable_exceptions", randomUUID(), 0, {
        ...recurring,
        interval_weeks: null,
      }),
    ).rejects.toThrow();
    expect(
      (await save("timetable_exceptions", randomUUID(), 0, recurring)).applied,
    ).toBe(true);
    const conflict = await save(
      "timetable_exceptions",
      randomUUID(),
      0,
      exception(p),
      true,
    );
    expect(conflict.applied).toBe(false);
    expect(conflict.warnings[0].code).toBe("exception_scope_overlap");
    const closure = exception(p, {
      entry_id: null,
      kind: "closure",
      recurrence_mode: "range",
      starts_on: "2027-01-26",
      ends_on_exclusive: "2027-01-28",
      teaching_effect: "cancel",
      replacement_on: null,
      replacement_starts_at: null,
      replacement_ends_at: null,
    });
    expect(
      (await save("timetable_exceptions", randomUUID(), 0, closure)).applied,
    ).toBe(true);
  });

  test("soft deletion and restore retain history without changing M2 attendance or settings", async () => {
    const p = await plan(),
      id = randomUUID();
    await db.exec("reset role");
    await db.query(
      "insert into academic_settings(user_id,config) values($1,'{}')",
      [alice],
    );
    await login(alice);
    await save("timetable_exceptions", id, 0, exception(p));
    await expect(
      save("timetable_entries", p.entry, 1, {
        deleted_at: "2026-12-06T00:00:00Z",
      }),
    ).rejects.toThrow(/orphan/);
    await save("timetable_exceptions", id, 1, {
      deleted_at: "2026-12-06T00:00:00Z",
    });
    await save("timetable_entries", p.entry, 1, {
      deleted_at: "2026-12-06T00:00:00Z",
    });
    expect(
      (await save("timetable_entries", p.entry, 2, { deleted_at: null })).record
        ?.revision,
    ).toBe(3);
    expect(
      (await db.query("select attended,held from attendance")).rows,
    ).toEqual([{ attended: 30, held: 40 }]);
    expect(
      (await db.query("select revision from academic_settings")).rows,
    ).toEqual([{ revision: 1 }]);
    expect(
      (
        await db.query(
          "select operation from calendar_revisions where record_id=$1 order by revision",
          [p.entry],
        )
      ).rows,
    ).toEqual([
      { operation: "insert" },
      { operation: "soft_delete" },
      { operation: "restore" },
    ]);
  });

  test("RPC allowlist rejects injection, missing auth and malformed envelopes", async () => {
    await expect(
      save("academic_sections;drop table subjects", randomUUID(), 0, {}),
    ).rejects.toThrow(/Unsupported entity/);
    await expect(
      save("academic_sections", randomUUID(), -1, {}),
    ).rejects.toThrow(/Invalid mutation/);
    await db.query("select set_config('request.jwt.claim.sub','',false)");
    await expect(
      save("academic_sections", randomUUID(), 0, {
        semester_id: semA,
        label: "No identity",
      }),
    ).rejects.toThrow(/Authentication required/);
  });
});

test("D1 rollback/reapply preserves M2 data and account deletion clears owned D1 history", async () => {
  const p = await plan();
  await save("timetable_exceptions", randomUUID(), 0, exception(p));
  await db.exec("reset role");
  const before = (await db.query("select attended,held from public.attendance"))
    .rows;
  await db.exec(
    await readFile(
      new URL(
        "../rollback/202612060001_m4b_timetable_foundation.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  expect(
    (await db.query("select attended,held from public.attendance")).rows,
  ).toEqual(before);
  expect((await db.query("select * from public.subjects")).rows).toHaveLength(
    2,
  );
  await db.exec(await readFile(migrationUrl, "utf8"));
  await login(alice);
  await plan();
  await db.exec("reset role");
  await db.query("delete from auth.users where id=$1", [alice]);
  for (const table of tables)
    expect(
      (
        await db.query("select * from public." + table + " where user_id=$1", [
          alice,
        ])
      ).rows,
    ).toHaveLength(0);
});

test("reschedule collisions warn, retired overrides do not create duplicates and retained audit is protected", async () => {
  const p = await plan(),
    first = randomUUID(),
    second = randomUUID();
  await save("timetable_exceptions", first, 0, exception(p));
  const collision = exception(p, {
    starts_on: "2027-01-11",
    ends_on_exclusive: "2027-01-12",
  });
  const result = await save("timetable_exceptions", second, 0, collision);
  expect(result.applied).toBe(false);
  expect(
    result.warnings.some((w) => w.code === "replacement_exception_overlap"),
  ).toBe(true);
  await save("timetable_exceptions", first, 1, {
    deleted_at: "2026-12-06T00:00:00Z",
  });
  expect(
    (await save("timetable_exceptions", second, 0, collision)).applied,
  ).toBe(true);
  await db.exec("reset role; set role service_role");
  for (const verb of ["delete from", "update"]) {
    const statement =
      verb === "update"
        ? "update calendar_revisions set actor_id=null"
        : "delete from calendar_revisions";
    await expect(db.exec(statement)).rejects.toThrow(/permission denied/);
  }
});

test("minute/date validation, backwards identity edits and version range changes fail safely", async () => {
  const p = await plan(),
    id = randomUUID();
  for (const patch of [
    { starts_at: "13:00:30" },
    { starts_at: "24:00" },
    { starts_at: "13:00Z" },
  ])
    await expect(
      save("timetable_entries", p.entry, 1, patch),
    ).rejects.toThrow();
  await expect(
    save("timetable_versions", p.version, 1, { starts_on: "tomorrow" }),
  ).rejects.toThrow(/explicit ISO/);
  await save("timetable_exceptions", id, 0, exception(p));
  await expect(
    save("timetable_versions", p.version, 1, {
      ends_on_exclusive: "2027-01-05",
    }),
  ).rejects.toThrow(/orphan/);
  await expect(
    save("timetable_versions", p.version, 1, { supersedes_id: randomUUID() }),
  ).rejects.toThrow(/immutable/);
  await expect(
    save("academic_sections", p.section, 1, {
      deleted_at: "2026-12-06T00:00:00Z",
    }),
  ).rejects.toThrow(/child versions/);
});
