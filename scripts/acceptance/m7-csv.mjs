import { Buffer } from "node:buffer";
import { isDeepStrictEqual as same } from "node:util";
import { uploadFile } from "./m7-files.mjs";

const header =
  "schema_version,text_encoding,semester_id,section_id,version_id,entry_id,revision,subject,subject_code,faculty,room,weekday,start_time,end_time,academic_section,attendance_units";

// Independent expectations for acceptance-timetable.csv after M6 applies its run prefix.
function fixture(prefix) {
  return [
    ["theory", 1, "09:00", "10:00", 1],
    ["lab", 2, "10:00", "12:00", 2],
    ["seminar", 3, "13:00", "14:00", 1],
  ].map(([name, weekday, starts_at, ends_at, attendance_units]) => ({
    subject_label: prefix + " Synthetic " + name,
    subject_code: null,
    faculty: null,
    room: null,
    weekday,
    starts_at,
    ends_at,
    attendance_units,
  }));
}

function inScope(ctx, row) {
  return (
    row?.user_id === ctx.users.A.id &&
    row.semester_id === ctx.scope.semester &&
    row.section_id === ctx.scope.section &&
    row.version_id === ctx.scope.version
  );
}

async function entries(ctx) {
  const { ok, data } = await ctx.rest("timetable_entries", {
    query: {
      select: "*",
      user_id: "eq." + ctx.users.A.id,
      version_id: "eq." + ctx.scope.version,
      deleted_at: "is.null",
    },
  });
  ctx.assert(
    ok &&
      Array.isArray(data) &&
      data.every((row) => inScope(ctx, row) && row.deleted_at === null),
    "CSV timetable read failed or returned a foreign row.",
  );
  return data;
}

function verifyPreview(ctx, preview, count) {
  const { batch, rows } = preview ?? {};
  ctx.assert(
    inScope(ctx, batch) &&
      batch.id === batch.source_id &&
      batch.status === "staged" &&
      batch.version_revision === 1 &&
      batch.revision === 1 &&
      Array.isArray(rows) &&
      rows.length === count &&
      rows.every(
        (row, index) => row.row_number === index + 1 && same(row.errors, []),
      ),
    "CSV preview has invalid scope, revision, rows or errors.",
  );
}

async function commit(ctx, batch, choices, summary) {
  const result = await ctx.api("/v1/imports/" + batch.id + "/commit", {
    method: "POST",
    body: { revision: batch.revision, choices },
  });
  ctx.assert(
    result.ok &&
      result.data?.applied === true &&
      same(result.data.summary, summary) &&
      same(result.data.warnings, []),
    "CSV commit failed or returned unexpected counts or warnings.",
  );
}

// Only the run's synthetic values occur here. None require CSV quoting.
function exportLine(ctx, row) {
  const text = (value) => (value === null ? "" : "'" + value);
  return [
    1,
    "apostrophe-v1",
    row.semester_id,
    row.section_id,
    row.version_id,
    row.id,
    row.revision,
    text(row.subject_label),
    text(row.subject_code),
    text(row.faculty),
    text(row.room),
    row.weekday,
    row.starts_at.slice(0, 5),
    row.ends_at.slice(0, 5),
    text(ctx.scope.sectionLabel),
    row.attendance_units,
  ].join(",");
}

export async function csvRoundTrip(ctx) {
  const expected = fixture(ctx.prefix);
  verifyPreview(ctx, ctx.csvImport, expected.length);
  const { batch, rows } = ctx.csvImport;
  const baseline = await entries(ctx);
  const original = baseline[0];
  ctx.assert(
    batch.id === ctx.csvSource?.id &&
      baseline.length === 1 &&
      ctx.created.get("timetable_entries")?.has(original.id) &&
      original.subject_label === ctx.prefix + "-synthetic fixture class",
    "CSV source or original isolation class is missing.",
  );
  const classes = new Map([[original.id, original]]);
  for (const [i, row] of rows.entries()) {
    ctx.assert(
      row.match_id === null &&
        row.match_revision === null &&
        same(row.entry_data, expected[i]) &&
        /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
          row.new_entry_id,
        ) &&
        !classes.has(row.new_entry_id),
      "CSV preview does not match the expected new synthetic classes.",
    );
    classes.set(row.new_entry_id, {
      ...expected[i],
      id: row.new_entry_id,
      revision: 1,
      subject_id: null,
      starts_at: expected[i].starts_at + ":00",
      ends_at: expected[i].ends_at + ":00",
    });
  }
  // Track planned IDs even if the commit response is lost.
  for (const row of rows) ctx.track("timetable_entries", row.new_entry_id);
  await commit(
    ctx,
    batch,
    rows.map(({ row_number }) => ({ row_number, action: "add" })),
    { added: rows.length, updated: 0, skipped: 0 },
  );

  const before = await entries(ctx);
  ctx.assert(
    before.length === classes.size &&
      [...classes.values()].every((expectedRow) => {
        const actual = before.find((row) => row.id === expectedRow.id);
        return (
          actual &&
          Object.keys(expectedRow).every(
            (key) => expectedRow[key] === actual[key],
          )
        );
      }),
    "CSV add changed the wrong classes or stored different fields.",
  );
  const path = "/v1/timetables/" + ctx.scope.version;
  const exported = await ctx.api(path + "/export");
  ctx.assert(exported.ok && exported.bytes?.length, "CSV export failed.");
  const [columns, ...lines] = Buffer.from(exported.bytes)
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/);
  ctx.assert(
    columns === header &&
      same(lines.sort(), before.map((row) => exportLine(ctx, row)).sort()),
    "CSV export columns or values differ from the saved timetable.",
  );

  const again = await uploadFile(ctx, {
    path: path + "/imports",
    filename: "timetable-export.csv",
    bytes: exported.bytes,
    mime: "text/csv",
    extension: "csv",
  });
  verifyPreview(ctx, again, before.length);
  const unmatched = new Map(before.map((row) => [row.id, row]));
  const choices = again.rows.map(
    ({ row_number, match_id, match_revision, entry_data }) => {
      const matched = unmatched.get(match_id);
      ctx.assert(
        matched &&
          match_revision === matched.revision &&
          same(entry_data, {
            subject_label: matched.subject_label,
            subject_code: matched.subject_code,
            faculty: matched.faculty,
            room: matched.room,
            weekday: matched.weekday,
            starts_at: matched.starts_at.slice(0, 5),
            ends_at: matched.ends_at.slice(0, 5),
            attendance_units: matched.attendance_units,
          }),
        "CSV re-import lost a field, identity or revision, or duplicated a match.",
      );
      unmatched.delete(match_id);
      return match_id === original.id
        ? { row_number, action: "skip" }
        : {
            row_number,
            action: "update",
            target_id: match_id,
            expected_revision: match_revision,
          };
    },
  );
  await commit(ctx, again.batch, choices, {
    added: 0,
    updated: rows.length,
    skipped: 1,
  });
  const after = await entries(ctx);
  ctx.assert(
    after.length === before.length &&
      before.every((row) => {
        const saved = after.find((item) => item.id === row.id);
        if (row.id === original.id) return same(row, saved);
        // An UPDATE should change only the revision and server timestamp.
        return (
          saved &&
          same(
            {
              ...row,
              revision: row.revision + 1,
              updated_at: saved.updated_at,
            },
            saved,
          )
        );
      }),
    "CSV re-import changed fields, revisions or class identities.",
  );
  return "Three adds and three updates verified across all 16 CSV columns. Original class preserved.";
}
