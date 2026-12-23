import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { URL } from "node:url";
import { csvRoundTrip } from "./m7-csv.mjs";
import { SafeError } from "./safety.mjs";

const prefix = "acceptance-mock";
const scope = {
  user_id: "A",
  semester_id: "term",
  section_id: "section",
  version_id: "week",
};
const csv = readFileSync(
  new URL("./fixtures/acceptance-timetable.csv", import.meta.url),
  "utf8",
)
  .trim()
  .split(/\r?\n/)
  .slice(1);
const columns =
  "schema_version,text_encoding,semester_id,section_id,version_id,entry_id,revision,subject,subject_code,faculty,room,weekday,start_time,end_time,academic_section,attendance_units";

function mockCsv({ alterExport, alterPreview, alterSaved, failCommit } = {}) {
  const batch = (id) => ({
    ...scope,
    id,
    source_id: id,
    version_revision: 1,
    revision: 1,
    status: "staged",
  });
  // Mirror the M6 preview of the real synthetic file, including its run prefix.
  const rows = csv
    .concat("1,fixture class,1,16:00,17:00,Acceptance Section,1")
    .map((line, i) => {
      const [, subject, weekday, starts_at, ends_at, section, units] =
        line.split(",");
      assert.equal(section, "Acceptance Section");
      return {
        row_number: i + 1,
        errors: [],
        match_id: null,
        match_revision: null,
        new_entry_id: "00000000-0000-4000-8000-00000000000" + i,
        entry_data: {
          subject_label:
            i === 3
              ? prefix + "-synthetic fixture class"
              : prefix + " " + subject,
          subject_code: null,
          faculty: null,
          room: null,
          weekday: Number(weekday),
          starts_at,
          ends_at,
          attendance_units: Number(units),
        },
      };
    });
  const oldId = rows[3].new_entry_id;
  const commits = [];
  const exportRows = [...rows].reverse();
  const exported = [
    columns,
    ...exportRows.map(
      ({ new_entry_id, entry_data: d }) =>
        `1,apostrophe-v1,term,section,week,${new_entry_id},1,'${d.subject_label},,,,${d.weekday},${d.starts_at},${d.ends_at},'${prefix}-Acceptance Section,${d.attendance_units}`,
    ),
  ].join("\r\n");
  const bytes = Buffer.from(
    "\uFEFF" + (alterExport ? alterExport(exported) : exported),
  );
  const ctx = {
    prefix,
    users: { A: { id: "A" } },
    scope: {
      semester: "term",
      section: "section",
      version: "week",
      sectionLabel: prefix + "-Acceptance Section",
    },
    created: new Map([["timetable_entries", new Set([oldId])]]),
    sources: new Map(),
    security: {
      reserve: ({ path }) =>
        assert.match(path, /^A\/[a-f0-9-]+\/original\.csv$/),
    },
    csvSource: { id: "first" },
    csvImport: { batch: batch("first"), rows: rows.slice(0, 3) },
    assert(condition, reason) {
      if (!condition) throw new SafeError(reason);
    },
    track(table, id) {
      if (!this.created.has(table)) this.created.set(table, new Set());
      this.created.get(table).add(id);
    },
    async rest(table, { query }) {
      assert.equal(table, "timetable_entries");
      assert.deepEqual(query, {
        select: "*",
        user_id: "eq.A",
        version_id: "eq.week",
        deleted_at: "is.null",
      });
      const data = (commits.length ? rows : rows.slice(3)).map(
        ({ new_entry_id: id, entry_data: d }) => ({
          ...scope,
          ...d,
          id,
          deleted_at: null,
          subject_id: null,
          revision: commits.length === 2 && id !== oldId ? 2 : 1,
          updated_at:
            commits.length === 2 && id !== oldId ? "updated" : "created",
          starts_at: d.starts_at + ":00",
          ends_at: d.ends_at + ":00",
        }),
      );
      alterSaved?.(data, commits.length);
      return { ok: true, data };
    },
    async api(path, options = {}) {
      if (path === "/v1/timetables/week/export") {
        assert.equal(commits.length, 1);
        assert.equal(options.method ?? "GET", "GET");
        return { ok: true, bytes };
      }
      assert.equal(options.method, "POST");
      if (path === "/v1/timetables/week/imports") {
        const id = options.headers["Idempotency-Key"];
        assert.ok(ctx.sources.has(id));
        const file = options.body.get("file");
        assert.equal(file.type, "text/csv");
        assert.ok(file.name.startsWith(prefix));
        assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
        const data = {
          batch: batch(id),
          rows: exportRows.map(({ new_entry_id, entry_data }, i) => ({
            row_number: i + 1,
            match_id: new_entry_id,
            match_revision: 1,
            errors: [],
            entry_data: { ...entry_data },
          })),
        };
        alterPreview?.(data);
        return { ok: true, data };
      }
      const first = commits.length === 0;
      const id = first
        ? "first"
        : [...ctx.created.get("timetable_import_batches")][0];
      assert.equal(path, "/v1/imports/" + id + "/commit");
      assert.equal(ctx.created.get("timetable_entries").size, 4);
      assert.equal(options.body.revision, 1);
      commits.push(options.body.choices);
      if (failCommit === commits.length)
        return { ok: false, data: { message: "untrusted detail" } };
      const summary = first
        ? { added: 3, updated: 0, skipped: 0 }
        : { added: 0, updated: 3, skipped: 1 };
      return { ok: true, data: { applied: true, warnings: [], summary } };
    },
  };
  return { ctx, commits };
}

test("M7 CSV adds the fixture, reuploads exact bytes and updates by ID, preserving the original class", async () => {
  const { ctx, commits } = mockCsv();
  assert.match(await csvRoundTrip(ctx), /16 CSV columns/);
  assert.deepEqual(commits, [
    [1, 2, 3].map((row_number) => ({ action: "add", row_number })),
    [
      { action: "skip", row_number: 1 },
      ...[2, 3, 4].map((row_number) => ({
        action: "update",
        row_number,
        expected_revision: 1,
        target_id: ctx.csvImport.rows[4 - row_number].new_entry_id,
      })),
    ],
  ]);
});

test("M7 CSV rejects a foreign initial preview before any commit", async () => {
  const { ctx, commits } = mockCsv();
  ctx.csvImport.batch.user_id = "B";
  await assert.rejects(csvRoundTrip(ctx), /invalid scope/);
  assert.equal(commits.length, 0);
});

test("M7 CSV never commits an initial preview that changes synthetic values or reuses a class ID", async () => {
  for (const alter of [
    (rows) => {
      rows[1].entry_data.attendance_units = 1;
    },
    (rows) => {
      rows[1].new_entry_id = rows[0].new_entry_id;
    },
    (rows) => {
      rows[1].match_id = rows[0].new_entry_id;
    },
  ]) {
    const { ctx, commits } = mockCsv();
    alter(ctx.csvImport.rows);
    await assert.rejects(csvRoundTrip(ctx), /expected new synthetic classes/);
    assert.equal(commits.length, 0);
    assert.equal(ctx.created.get("timetable_entries").size, 1);
  }
});

test("M7 CSV checks each of the 16 exported values, including optional and scope fields", async () => {
  for (let i = 0; i < 16; i++) {
    const { ctx, commits } = mockCsv({
      alterExport(text) {
        const lines = text.split("\r\n");
        const fields = lines[1].split(",");
        fields[i] = "untrusted detail";
        lines[1] = fields.join(",");
        return lines.join("\r\n");
      },
    });
    await assert.rejects(csvRoundTrip(ctx), {
      message: "CSV export columns or values differ from the saved timetable.",
    });
    assert.equal(commits.length, 1);
  }
});

test("M7 CSV refuses duplicate or stale matches, validation errors and changed preview values", async () => {
  for (const alterPreview of [
    ({ rows }) => {
      rows[1] = { ...rows[0], row_number: 2 };
    },
    ({ rows }) => {
      rows[2].match_revision++;
    },
    ({ rows }) => {
      rows[1].entry_data.faculty = "untrusted detail";
    },
    ({ rows }) => {
      rows[1].errors = ["untrusted detail"];
    },
    ({ batch }) => {
      batch.version_id = "other";
    },
    ({ batch }) => {
      batch.version_revision++;
    },
  ]) {
    const { ctx, commits } = mockCsv({ alterPreview });
    await assert.rejects(
      csvRoundTrip(ctx),
      (error) =>
        error instanceof SafeError && !error.message.includes("untrusted"),
    );
    assert.equal(commits.length, 1);
  }
});

test("M7 CSV detects lost fields after add, duplicates and unintended revisions after update", async () => {
  for (const alterSaved of [
    (data, n) => {
      if (n === 1) data[1].attendance_units = 1;
    },
    (data, n) => {
      if (n === 2) data.push(data[0]);
    },
    (data, n) => {
      if (n === 2) data[1].room = "untrusted detail";
    },
    (data, n) => {
      if (n === 2) data[1].revision--;
    },
    (data, n) => {
      if (n === 2) data[3].revision++;
    },
  ]) {
    const { ctx } = mockCsv({ alterSaved });
    await assert.rejects(
      csvRoundTrip(ctx),
      /CSV (add changed|re-import changed)/,
    );
  }
});

test("M7 CSV commit failures are masked, do not retry and retain cleanup IDs", async () => {
  for (const failCommit of [1, 2]) {
    const { ctx, commits } = mockCsv({ failCommit });
    await assert.rejects(csvRoundTrip(ctx), {
      message: "CSV commit failed or returned unexpected counts or warnings.",
    });
    assert.equal(commits.length, failCommit);
    assert.equal(ctx.created.get("timetable_entries").size, 4);
    assert.equal(ctx.sources.size, failCommit - 1);
  }
});
