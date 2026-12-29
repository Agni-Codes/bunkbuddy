import { randomInt, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { URL } from "node:url";
import { uploadFile } from "./m7-files.mjs";

// Keep this inventory explicit: adding a user-data table requires reviewing its
// fixture path, isolation probe and cleanup semantics, not silently skipping it.
const stage3Tables = [
  "profiles",
  "semesters",
  "subjects",
  "attendance",
  "assessment_components",
  "assessment_scores",
  "grade_results",
  "targets",
  "academic_settings",
  "sync_runs",
  "sync_snapshots",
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
];

// D5 marks cannot be erased by an application user. Their probes require
// an isolated, rollback-capable fixture, never a hosted REST transaction.
export const attendanceTables = ["attendance_marks", "attendance_mark_history"];
export const TABLES = [...stage3Tables, ...attendanceTables];

export const SYNC_LIMIT =
  "read-isolation and write-denial only; seeded cross-user read not tested";

const semesterTables = new Set(
  stage3Tables.slice(11).filter((t) => t !== "calendar_revisions"),
);
const keyFor = (table) =>
  ({
    profiles: "id",
    academic_settings: "user_id",
    attendance: "subject_id",
    assessment_scores: "component_id",
    grade_results: "subject_id",
    calendar_source_versions: "source_id",
    calendar_event_links: "event_id",
    timetable_import_rows: "new_entry_id",
  })[table] ?? "id";
const ownerFor = (table) => (table === "profiles" ? "id" : "user_id");
const idsFor = (ctx, table) => [...(ctx.created.get(table) ?? [])];
const headers = { Prefer: "return=representation" };
const compositeKeys = {
  attendance_mark_history: ["mark_id", "revision"],
  timetable_import_rows: ["batch_id", "row_number"],
  calendar_event_links: ["family_id", "event_id"],
};
const timetableTables = [
  "timetable_exceptions",
  "timetable_entries",
  "timetable_versions",
  "academic_sections",
];
const deletableTables = [
  "assessment_scores",
  "attendance",
  "grade_results",
  "assessment_components",
  "targets",
  "subjects",
  "academic_settings",
  "semesters",
];
const identityFor = (table, row) =>
  Object.fromEntries(
    (compositeKeys[table] ?? [keyFor(table)]).map((key) => [key, row[key]]),
  );
const identityQuery = (identity) =>
  Object.fromEntries(
    Object.entries(identity).map(([key, value]) => [key, "eq." + value]),
  );
const identityToken = (table, row) =>
  compositeKeys[table]
    ? JSON.stringify(identityFor(table, row))
    : row[keyFor(table)];
const canonical = (value) =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
const sameRows = (left, right) =>
  canonical(left.map(canonical).sort()) ===
  canonical(right.map(canonical).sort());

function probeRows(ctx, table, row) {
  return (ctx.databaseProbes ?? []).some(
    (probe) =>
      probe.table === table &&
      probe.newRow &&
      Object.entries(probe.identity).every(
        ([key, value]) => row[key] === value,
      ),
  );
}

function ledgerQuery(ctx, table) {
  const ids = idsFor(ctx, table);
  if (!compositeKeys[table])
    return { [keyFor(table)]: "in.(" + ids.join(",") + ")" };
  return {
    or:
      "(" +
      ids
        .map(
          (id) =>
            "and(" +
            Object.entries(JSON.parse(id))
              .map(([key, value]) => key + ".eq." + value)
              .join(",") +
            ")",
        )
        .join(",") +
      ")",
  };
}

// These errors are authoritative rejections of a single transactional table write.
// Transport errors and unknown responses remain pending for final reconciliation.
function nonwrite(response) {
  return (
    !response.ok &&
    [
      "42501",
      "23502",
      "23503",
      "23505",
      "23514",
      "22023",
      "22P02",
      "PGRST102",
      "PGRST204",
    ].includes(response.data?.code)
  );
}

function ok(ctx, response, reason) {
  ctx.assert(response.ok, reason);
  return response.data;
}

async function rows(ctx, table, query = {}, user = "A") {
  const response = await ctx.rest(table, {
    user,
    query: { select: "*", ...query },
  });
  const data = ok(ctx, response, "Database read failed");
  ctx.assert(Array.isArray(data), "Database returned an unexpected row shape");
  return data;
}

async function insert(ctx, table, body) {
  ctx.track(table, body[keyFor(table)]);
  const result = ok(
    ctx,
    await ctx.rest(table, { method: "POST", body, headers }),
    "Synthetic database fixture could not be created",
  );
  ctx.assert(
    Array.isArray(result) && result.length === 1,
    "Fixture insert was not confirmed",
  );
  return result[0];
}

async function save(ctx, table, id, data, revision = 0) {
  ctx.track(table, id);
  const result = ok(
    ctx,
    await ctx.rpc("m4b_save_timetable", {
      p_entity: table,
      p_id: id,
      p_expected_revision: revision,
      p_data: data,
      p_acknowledge_conflicts: false,
    }),
    "Revision-aware timetable save failed",
  );
  ctx.assert(
    result?.applied === true && result.record?.id === id,
    "Timetable fixture needs conflict review",
  );
  return result.record;
}

export async function prepareCoverage(ctx) {
  const owner = ctx.users.A.id;
  ctx.synthetic = { settingsCreated: false };
  // A settings UPDATE advances its revision even if values do not change.
  // Use dedicated accounts so a failed isolation probe never alters real rules.
  ctx.assert(
    (await rows(ctx, "academic_settings", { user_id: "eq." + owner }))
      .length === 0,
    "Use a dedicated test account with no saved academic settings.",
  );
  const semester = randomUUID(),
    section = randomUUID(),
    version = randomUUID();
  ctx.scope = {
    semester,
    section,
    version,
    sectionLabel: ctx.prefix + "-Acceptance Section",
  };
  await insert(ctx, "semesters", {
    id: semester,
    user_id: owner,
    number: randomInt(100_000_000, 1_000_000_000),
    label: ctx.prefix + "-semester",
    start_date: "2028-02-01",
    end_date: "2028-02-29",
  });
  const subject = randomUUID(),
    component = randomUUID();
  await insert(ctx, "subjects", {
    id: subject,
    user_id: owner,
    semester_id: semester,
    code: ctx.prefix + "-subject",
    name: ctx.prefix + "-synthetic subject",
    credits: 0,
  });
  await insert(ctx, "attendance", {
    subject_id: subject,
    user_id: owner,
    attended: 1,
    held: 2,
  });
  await insert(ctx, "assessment_components", {
    id: component,
    user_id: owner,
    subject_id: subject,
    name: ctx.prefix + "-synthetic assessment",
    kind: "other",
    max_marks: 10,
    weight_percent: 100,
  });
  await insert(ctx, "assessment_scores", {
    component_id: component,
    user_id: owner,
    score: 5,
  });
  await insert(ctx, "grade_results", {
    subject_id: subject,
    user_id: owner,
    grade: "SYNTHETIC",
    grade_points: 0,
    credits: 0,
  });
  await insert(ctx, "targets", {
    id: randomUUID(),
    user_id: owner,
    semester_id: semester,
    target_sgpa: 5,
  });
  // Recheck immediately before INSERT; a racing pre-existing singleton is
  // never upserted, replaced, restored or deleted.
  const settings = await rows(ctx, "academic_settings", {
    user_id: "eq." + owner,
  });
  ctx.assert(
    settings.length === 0,
    "Test account settings changed during preparation; use a dedicated account.",
  );
  ctx.synthetic.settingsCreated = true;
  await insert(ctx, "academic_settings", {
    user_id: owner,
    config: { acceptance_run: ctx.prefix },
  });
  await save(ctx, "academic_sections", section, {
    semester_id: semester,
    label: ctx.scope.sectionLabel,
  });
  await save(ctx, "timetable_versions", version, {
    semester_id: semester,
    section_id: section,
    label: ctx.prefix + "-version",
    timezone: "Asia/Kolkata",
    starts_on: "2028-02-01",
    ends_on_exclusive: "2028-03-01",
    status: "active",
  });
  const entry = await save(ctx, "timetable_entries", randomUUID(), {
    semester_id: semester,
    section_id: section,
    version_id: version,
    subject_label: ctx.prefix + "-synthetic fixture class",
    weekday: 1,
    starts_at: "16:00",
    ends_at: "17:00",
    attendance_units: 1,
  });
  await save(ctx, "timetable_exceptions", randomUUID(), {
    semester_id: semester,
    section_id: section,
    version_id: version,
    entry_id: entry.id,
    kind: "cancellation",
    recurrence_mode: "once",
    starts_on: "2028-02-07",
    ends_on_exclusive: "2028-02-08",
    teaching_effect: "cancel",
    reason: ctx.prefix + "-synthetic cancellation",
  });
}

export async function upload(
  ctx,
  path,
  fixture,
  mime,
  headers = {},
  options = {},
) {
  const bytes = await readFile(
    new URL("./fixtures/" + fixture, import.meta.url),
  );
  ctx.assert(
    bytes.length > 0 && bytes.length < 100_000,
    "Calendar fixture must be below 100 KB",
  );
  return uploadFile(ctx, {
    path,
    filename: fixture,
    mime,
    bytes,
    headers,
    extension: mime === "application/pdf" ? "pdf" : "png",
    repeatSourceId: options.repeatSourceId,
  });
}

export async function extraction(ctx, source, batch) {
  const id = randomUUID();
  ctx.track("extraction_runs", id);
  ok(
    ctx,
    await ctx.api(
      batch
        ? "/v1/reimports/" + batch.id + "/extract"
        : "/v1/sources/" + source.id + "/extractions",
      {
        method: "POST",
        headers: { "Idempotency-Key": id },
        body: batch
          ? { revision: batch.revision, discard: false }
          : { revision: source.revision },
      },
    ),
    "Synthetic extraction could not start",
  );
  const deadline = Date.now() + 145_000;
  while (Date.now() < deadline) {
    const detail = ok(
      ctx,
      await ctx.api("/v1/extractions/" + id),
      "Extraction status read failed",
    );
    ctx.assert(
      detail?.run?.id === id,
      "Extraction status returned a different run.",
    );
    if (detail.run.status !== "running") {
      ctx.assert(
        detail.run.status === "completed",
        "Synthetic extraction failed or returned partial results",
      );
      ctx.assert(
        Array.isArray(detail?.candidates) && detail.candidates.length > 0,
        "Synthetic extraction returned no candidates",
      );
      return detail;
    }
    await setTimeout(2000);
  }
  ctx.assert(false, "Synthetic extraction timed out");
}

async function academicFixtures(ctx) {
  const source = await upload(
    ctx,
    "/v1/semesters/" + ctx.scope.semester + "/sources",
    "acceptance-calendar-text.pdf",
    "application/pdf",
  );
  const detail = await extraction(ctx, source);
  const holiday = detail.candidates.find(
    (c) =>
      c.draft?.category === "holiday" &&
      c.draft.starts_on &&
      c.draft.ends_on_exclusive,
  );
  ctx.assert(
    holiday,
    "Synthetic holiday was not extracted with complete dates",
  );
  // Explicit review is restricted to a synthetic non-exam candidate. Never
  // confirm an exam or publish the other extracted candidates automatically.
  ok(
    ctx,
    await ctx.api("/v1/extractions/" + detail.run.id + "/review", {
      method: "POST",
      body: {
        run_revision: detail.run.revision,
        operation_id: randomUUID(),
        decisions: [
          {
            candidate_id: holiday.id,
            expected_revision: holiday.revision,
            action: "accept",
            draft: {
              ...holiday.draft,
              title: ctx.prefix + "-synthetic holiday",
              description: ctx.prefix + " synthetic acceptance data only",
            },
            evidence_reviewed: true,
            exam_date_confirmed: false,
            distinct_confirmed: false,
          },
        ],
      },
    }),
    "Synthetic non-exam candidate review failed",
  );
  for (const event of await rows(ctx, "academic_events", {
    user_id: "eq." + ctx.users.A.id,
    semester_id: "eq." + ctx.scope.semester,
    title: "eq." + ctx.prefix + "-synthetic holiday",
  }))
    ctx.track("academic_events", event.id);
  const revision = await upload(
    ctx,
    "/v1/sources/" + source.id + "/revisions",
    "acceptance-calendar-ocr.png",
    "image/png",
    {
      "X-Source-Revision": String(source.revision),
      "X-Family-Revision": "0",
    },
  );
  ctx.assert(
    revision.batch?.id && !revision.repeated,
    "Revised fixture did not create an independent comparison",
  );
  ctx.m6CalendarSources = [revision.source.id, source.id];
  await extraction(ctx, revision.source, revision.batch);
  const latest = ok(
    ctx,
    await ctx.api("/v1/reimports/" + revision.batch.id),
    "Comparison status read failed",
  );
  ctx.assert(
    latest.context?.batch?.status === "ready",
    "Revised extraction did not reach Ready",
  );
  const comparison = ok(
    ctx,
    await ctx.api("/v1/reimports/" + revision.batch.id + "/compare", {
      method: "POST",
      body: { revision: latest.context.batch.revision, rebuild: false },
    }),
    "Synthetic comparison failed",
  );
  ctx.assert(
    comparison.changes?.length > 0,
    "Synthetic comparison contains no change rows",
  );
}

function scopedQuery(ctx, table) {
  const query = { [ownerFor(table)]: "eq." + ctx.users.A.id };
  if (table === "attendance_mark_history") query.mark_id = "eq." + ctx.mark.id;
  else if (table === "attendance_marks") query.id = "eq." + ctx.mark.id;
  else if (semesterTables.has(table))
    query.semester_id = "eq." + ctx.scope.semester;
  else if (table === "calendar_revisions") {
    const records = [
      "academic_sections",
      "timetable_versions",
      "timetable_entries",
      "timetable_exceptions",
    ].flatMap((t) => idsFor(ctx, t));
    query.record_id = "in.(" + records.join(",") + ")";
  } else if (
    !["profiles", "academic_settings", "sync_runs", "sync_snapshots"].includes(
      table,
    )
  ) {
    query[keyFor(table)] = "in.(" + idsFor(ctx, table).join(",") + ")";
  }
  return query;
}

async function discover(ctx) {
  for (const table of stage3Tables.slice(11)) {
    const inspected = await ctx.check(
      "Discover run-owned " + table,
      async () => {
        for (const row of await rows(ctx, table, scopedQuery(ctx, table)))
          if (!probeRows(ctx, table, row))
            ctx.track(table, identityToken(table, row));
      },
    );
    if (!inspected)
      manualPlanned(
        ctx,
        table,
        "Descendant discovery failed; inspect only this run's exact recorded identities and parent scope.",
      );
  }
}

function plannedIdentity(table, id) {
  return compositeKeys[table] ? JSON.parse(id) : { [keyFor(table)]: id };
}

function manualPlanned(ctx, table, reason) {
  const identities = idsFor(ctx, table).map((id) => plannedIdentity(table, id));
  // If a derived row could not be discovered, identify its exact run parent;
  // never invent a child ID or widen automatic cleanup to an owner-wide query.
  if (!identities.length && ctx.scope?.semester) {
    identities.push({ id: ctx.scope.semester });
    reason = table + ": " + reason;
    table = "semesters";
  }
  for (const identity of identities) {
    const attempt = ctx.security.reserve({
      kind: "row",
      table,
      identity,
      operation: "DELETE",
      expected: true,
    });
    ctx.security.manual(attempt, reason);
  }
}

function forgedInsert(ctx, table, sample) {
  if (table === "attendance_mark_history")
    return { ...sample, revision: ctx.mark.revision + 1 };
  if (table === "attendance_marks")
    return {
      ...sample,
      id: randomUUID(),
      original_date: ctx.occurrence.previous,
      effective_date: ctx.occurrence.previous,
    };
  const body =
    table === "profiles"
      ? {
          id: ctx.users.A.id,
          display_name: ctx.prefix + "-synthetic profile",
          institution_id: "default",
        }
      : sample
        ? { ...sample }
        : table === "sync_runs"
          ? {
              user_id: ctx.users.A.id,
              adapter_id: ctx.prefix + "-synthetic",
              adapter_version: "synthetic",
              status: "failed",
            }
          : {
              user_id: ctx.users.A.id,
              sync_run_id: randomUUID(),
              payload: { acceptance_run: ctx.prefix },
            };
  const key = keyFor(table);
  if (!["profiles", "academic_settings"].includes(table)) {
    if (table === "timetable_import_rows") {
      body.row_number = randomInt(100_000_000, 1_000_000_000);
      body.new_entry_id = randomUUID();
    } else body[key] = randomUUID();
  }
  if (table === "semesters")
    body.number = randomInt(100_000_000, 1_000_000_000);
  return body;
}

export async function runCoverage(ctx) {
  ctx.databaseProbes ??= [];
  await ctx.check(
    "Database fixture creation through permitted APIs",
    async () => {
      try {
        await academicFixtures(ctx);
      } finally {
        // Reconcile an accepted event even if its review response, a later upload
        // or OCR failed. Cleanup must not depend on the happy-path receipt.
        await discover(ctx);
      }
    },
  );
  await probeTables(ctx, stage3Tables);
  if (ctx.attendanceFixture) await runAttendanceCoverage(ctx);
  else
    ctx.write(
      "LIMIT attendance_marks and attendance_mark_history: local rollback fixture only. Hosted D5 isolation is unverified.",
    );
}

// The fixture supplies an isolated transaction and a linked past class. Only
// its own client is used for D5. Never fall back to the persistent run client.
export async function runAttendanceCoverage(parent) {
  const fixture = parent.attendanceFixture;
  const firstAttempt = parent.security.attempts.length;
  try {
    const { occurrence, rpc, rest } = await fixture.begin();
    const ctx = { ...parent, occurrence, rpc, rest, databaseProbes: [] };
    // Keep rollback-only attempts out of the regular REST cleanup ledger.
    fixture.probes = ctx.databaseProbes;
    const saveMark = (user, status, revision, date = occurrence.date) =>
      ctx.rpc(
        "m4c_save_attendance",
        {
          p_entry_id: occurrence.entry,
          p_original_date: date,
          p_entry_revision: occurrence.entryRevision,
          p_version_revision: occurrence.versionRevision,
          p_status: status,
          p_expected_revision: revision,
        },
        user,
      );
    const totals = (user) =>
      ctx.rpc(
        "m4c_countable_attendance",
        { p_semester_id: occurrence.semester },
        user,
      );
    const owner = ctx.users.A.id;
    const snapshots = [];
    const ready = await ctx.check(
      "D5 owner creates and corrects through authenticated RPC",
      async () => {
        for (const status of ["present", "absent"]) {
          const mark = ok(
            ctx,
            await saveMark("A", status, snapshots.length),
            "Attendance RPC failed",
          );
          ctx.assert(
            mark?.id &&
              mark.user_id === owner &&
              mark.entry_id === occurrence.entry &&
              mark.semester_id === occurrence.semester &&
              mark.subject_id === occurrence.subject &&
              mark.original_date === occurrence.date &&
              mark.units_snapshot === occurrence.units &&
              mark.revision === snapshots.length + 1 &&
              mark.status === status &&
              (!snapshots.length || mark.id === snapshots[0].id),
            "Unexpected attendance snapshot",
          );
          snapshots.push(globalThis.structuredClone(mark));
        }
        ctx.mark = snapshots[1];
      },
    );
    if (!ready) return;
    const controls = {};
    let historyBaseline;
    async function verifyOwner() {
      const marks = await rows(
        ctx,
        "attendance_marks",
        scopedQuery(ctx, "attendance_marks"),
      );
      const audit = await rows(
        ctx,
        "attendance_mark_history",
        scopedQuery(ctx, "attendance_mark_history"),
      );
      const counted = ok(ctx, await totals("A"), "Owner totals read failed");
      ctx.assert(
        sameRows(marks, [ctx.mark]) &&
          Array.isArray(counted) &&
          sameRows(counted, marks),
        "Owner mark or countable attendance changed",
      );
      ctx.assert(
        audit.length === 2 &&
          (!historyBaseline || sameRows(audit, historyBaseline)) &&
          snapshots.every((snapshot, index) =>
            audit.some(
              (row) =>
                row.mark_id === ctx.mark.id &&
                row.user_id === owner &&
                row.actor_id === owner &&
                row.revision === index + 1 &&
                row.operation === (index ? "correct" : "create") &&
                canonical(row.snapshot) === canonical(snapshot),
            ),
          ),
        "Invalid or changed attendance history",
      );
      historyBaseline ??= globalThis.structuredClone(audit);
      controls.attendance_marks = marks[0];
      controls.attendance_mark_history = audit.find(
        (row) => row.revision === 1,
      );
    }
    if (
      !(await ctx.check(
        "D5 owner reads mark and immutable revisions",
        verifyOwner,
      ))
    )
      return;
    await probeTables(ctx, attendanceTables);
    await ctx.check(
      "D5 B cannot read A through countable attendance",
      async () => {
        const data = ok(
          ctx,
          await totals("B"),
          "Attendance totals request failed",
        );
        ctx.assert(
          Array.isArray(data) && !data.length,
          "Cross-user totals exposed attendance",
        );
      },
    );
    async function deniedWrite(table, operation, identity, request) {
      const attempt = ctx.security.reserve({
        kind: "row",
        table,
        operation,
        identity,
      });
      const response = await request();
      if (response.ok) ctx.security.allowed(attempt);
      else if (nonwrite(response)) ctx.security.denied(attempt);
      ctx.assert(
        !response.ok && response.data?.code === "42501",
        "Expected an authorization denial",
      );
    }
    await ctx.check(
      "D5 B cannot mark A's other occurrence through the save RPC",
      () =>
        deniedWrite(
          "attendance_marks",
          "INSERT",
          { entry_id: occurrence.entry, original_date: occurrence.previous },
          () => saveMark("B", "present", 0, occurrence.previous),
        ),
    );
    await ctx.check("D5 B cannot correct A through the save RPC", () =>
      deniedWrite("attendance_marks", "UPDATE", { id: ctx.mark.id }, () =>
        saveMark("B", "present", 2),
      ),
    );
    for (const table of attendanceTables) {
      const sample = controls[table];
      for (const user of ["A", "B"]) {
        const identity = identityFor(table, sample);
        const query = { ...identityQuery(identity), user_id: "eq." + owner };
        await ctx.check("D5 " + user + " " + table + " DELETE denial", () =>
          deniedWrite(table, "DELETE", identity, () =>
            ctx.rest(table, { user, method: "DELETE", headers, query }),
          ),
        );
        if (user === "A") {
          const body = forgedInsert(ctx, table, sample);
          await ctx.check("D5 A " + table + " INSERT denial", () =>
            deniedWrite(table, "INSERT", identityFor(table, body), () =>
              ctx.rest(table, { user, method: "POST", headers, body }),
            ),
          );
          await ctx.check("D5 A " + table + " UPDATE denial", () =>
            deniedWrite(table, "UPDATE", identity, () =>
              ctx.rest(table, {
                user,
                method: "PATCH",
                headers,
                query,
                body:
                  table === "attendance_marks"
                    ? { status: "present" }
                    : { snapshot: {} },
              }),
            ),
          );
        }
      }
    }
    await ctx.check("D5 owner state unchanged after denials", verifyOwner);
  } finally {
    await parent.check("D5 rollback restores the pre-run state", async () => {
      await fixture.rollback();
      parent.assert(
        await fixture.unchanged(),
        "D5 fixture cleanup could not be verified",
      );
      // Rollback clears local cleanup obligations, never recorded failures.
      for (const attempt of parent.security.attempts.slice(firstAttempt))
        if (
          attendanceTables.includes(attempt.resource.table) &&
          attempt.needsManual
        )
          parent.security.resolved(attempt);
    });
  }
}

async function probeTables(ctx, tables) {
  for (const table of tables) {
    const sync = table.startsWith("sync_");
    const strictDenial = sync || attendanceTables.includes(table);
    const query = scopedQuery(ctx, table);
    let own;
    await ctx.check("Database " + table + " read isolation", async () => {
      own = await rows(ctx, table, query);
      ctx.assert(
        sync || own.length > 0,
        "Owner positive-control row is missing; isolation is not proven",
      );
      const hidden = await rows(ctx, table, query, "B");
      if (hidden.length)
        ctx.unexpectedRead?.({
          kind: "row",
          table,
          operation: "SELECT",
          identity: own.length
            ? identityFor(table, own[0])
            : { user_id: ctx.users.A.id },
        });
      ctx.assert(
        hidden.length === 0,
        "Cross-user read exposed another account's rows",
      );
    });
    await ctx.check("Database " + table + " INSERT denial", async () => {
      own ??= await rows(ctx, table, query);
      ctx.assert(
        sync || own.length > 0,
        "INSERT probe needs its owner control row",
      );
      const body = forgedInsert(ctx, table, sync ? undefined : own[0]);
      const identity = identityFor(table, body);
      const newRow = !["profiles", "academic_settings"].includes(table);
      const attempt = ctx.security.reserve({
        kind: "row",
        table,
        identity,
        operation: "INSERT",
        newRow,
        ...(table === "profiles" ? { existingProfile: true } : {}),
      });
      ctx.databaseProbes.push({
        attempt,
        table,
        identity,
        body,
        newRow,
        baseline: !newRow ? JSON.parse(canonical(own)) : undefined,
      });
      const probe = await ctx.rest(table, {
        user: "B",
        method: "POST",
        body,
        headers,
      });
      if (probe.ok) ctx.security.allowed(attempt);
      else if (nonwrite(probe)) ctx.security.denied(attempt);
      ctx.assert(
        !probe.ok && probe.data?.code === "42501",
        "Forged insert was not rejected by authorization",
      );
    });
    await ctx.check("Database " + table + " UPDATE denial", async () => {
      own ??= await rows(ctx, table, query);
      ctx.assert(
        sync || own.length > 0,
        "UPDATE probe needs its owner control row",
      );
      const identity = sync ? { id: randomUUID() } : identityFor(table, own[0]);
      const updateQuery = {
        ...identityQuery(identity),
        [ownerFor(table)]: "eq." + ctx.users.A.id,
      };
      const baseline = JSON.parse(
        canonical(await rows(ctx, table, updateQuery)),
      );
      ctx.assert(
        sync || baseline.length === 1,
        "UPDATE target is not one exact owner row",
      );
      const attempt = ctx.security.reserve({
        kind: "row",
        table,
        identity,
        operation: "UPDATE",
        newRow: false,
        ...(table === "profiles" ? { existingProfile: true } : {}),
      });
      ctx.databaseProbes.push({
        attempt,
        table,
        identity,
        baseline,
        newRow: false,
      });
      const update = await ctx.rest(table, {
        user: "B",
        method: "PATCH",
        query: updateQuery,
        headers,
        body:
          table === "attendance_marks"
            ? { status: "present" }
            : table === "attendance_mark_history"
              ? { snapshot: {} }
              : { [ownerFor(table)]: ctx.users.A.id },
      });
      const denied = !update.ok && update.data?.code === "42501";
      const invisible =
        update.ok && Array.isArray(update.data) && update.data.length === 0;
      if (update.ok && (strictDenial || !invisible))
        ctx.security.allowed(attempt);
      else if (nonwrite(update)) ctx.security.denied(attempt);
      const unchanged = sameRows(await rows(ctx, table, updateQuery), baseline);
      if (!unchanged) ctx.security.allowed(attempt);
      if (invisible && unchanged && !strictDenial)
        ctx.security.resolved(attempt);
      if (table === "profiles" && unchanged && update.ok)
        ctx.security.resolved(attempt);
      ctx.assert(
        denied || (!strictDenial && invisible && unchanged),
        "Cross-user update was not denied",
      );
      ctx.assert(unchanged, "Cross-user update changed owner data");
    });
    if (sync) ctx.write("LIMIT " + table + ": " + SYNC_LIMIT);
  }
}

async function hardDelete(ctx, table, id, requireReceipt = false) {
  const result = await ctx.rest(table, {
    method: "DELETE",
    headers,
    query: {
      [keyFor(table)]: "eq." + id,
      [ownerFor(table)]: "eq." + ctx.users.A.id,
    },
  });
  ctx.assert(result.ok, "Synthetic row cleanup failed");
  if (requireReceipt)
    ctx.assert(
      Array.isArray(result.data) &&
        result.data.some(
          (row) =>
            row[keyFor(table)] === id &&
            row[ownerFor(table)] === ctx.users.A.id,
        ),
      "Unexpected row deletion lacks an exact positive receipt",
    );
  ctx.assert(
    (
      await rows(ctx, table, {
        [keyFor(table)]: "eq." + id,
        [ownerFor(table)]: "eq." + ctx.users.A.id,
      })
    ).length === 0,
    "Synthetic row remains after cleanup",
  );
}

async function cleanProbeInsert(ctx, probe) {
  const { attempt, table, identity, body } = probe;
  const found = await rows(ctx, table, identityQuery(identity));
  if (!found.length) {
    ctx.security.manual(
      attempt,
      "The unexpected INSERT is not visible; absence cannot be proven under a failed authorization boundary.",
    );
    return;
  }
  // A lost response is not permission to forget a write confirmed by its
  // pre-reserved, previously absent identity. Record the failure before cleanup.
  ctx.security.allowed(attempt);
  ctx.assert(
    found.length === 1,
    "Probe identity matched more than one row; cleanup refused",
  );
  const row = found[0];
  ctx.assert(
    row[ownerFor(table)] === ctx.users.A.id,
    "Probe row ownership changed; cleanup refused",
  );
  if (deletableTables.includes(table)) {
    ctx.assert(
      Object.entries(body).every(
        ([key, value]) => canonical(row[key]) === canonical(value),
      ),
      "Probe row changed since its reserved write; cleanup refused",
    );
    if (table === "semesters")
      ctx.assert(
        row.label?.startsWith(ctx.prefix + "-") &&
          row.id !== ctx.scope.semester,
        "Extra semester does not match its synthetic identity",
      );
    await hardDelete(ctx, table, row[keyFor(table)], true);
    ctx.security.resolved(attempt);
  } else if (timetableTables.includes(table)) {
    ctx.assert(
      row.semester_id === ctx.scope.semester &&
        (table === "academic_sections" ||
          row.section_id === ctx.scope.section) &&
        (!["timetable_entries", "timetable_exceptions"].includes(table) ||
          row.version_id === ctx.scope.version),
      "Probe timetable row has an unfamiliar parent; cleanup refused",
    );
    if (!row.deleted_at) {
      const result = ok(
        ctx,
        await ctx.rpc("m4b_save_timetable", {
          p_entity: table,
          p_id: row.id,
          p_expected_revision: row.revision,
          p_data: { deleted_at: new Date().toISOString() },
          p_acknowledge_conflicts: false,
        }),
        "Probe timetable retirement failed",
      );
      ctx.assert(
        result?.applied === true,
        "Probe timetable retirement was not applied",
      );
    }
    const latest = await rows(ctx, table, identityQuery(identity));
    ctx.assert(
      latest.length === 1 && !!latest[0].deleted_at,
      "Probe timetable retirement was not confirmed",
    );
    ctx.security.manual(
      attempt,
      "Safely retired, unexpected probe tombstone remains; inspect this exact row.",
    );
  } else if (table === "academic_sources") {
    ctx.assert(
      row.semester_id === ctx.scope.semester &&
        row.original_filename?.startsWith(ctx.prefix + "-") &&
        ["pdf", "png", "jpg", "csv"].some(
          (extension) =>
            row.object_key ===
            ctx.users.A.id + "/" + row.id + "/original." + extension,
        ),
      "Probe source does not match its reserved object scope; cleanup refused",
    );
    ctx.sources.set(row.id, row);
    await ctx.cleanupSource(row.id);
    ctx.security.manual(
      attempt,
      "Safely retired, unexpected probe tombstone remains; inspect this exact row.",
    );
  } else {
    ctx.security.manual(
      attempt,
      "This table has no permitted automatic row removal path; inspect the exact probe identity.",
    );
    return;
  }
}

async function cleanupProbeInserts(ctx) {
  const order = ["academic_sources", ...timetableTables, ...deletableTables];
  const probes = (ctx.databaseProbes ?? [])
    .filter(
      (probe) =>
        probe.newRow && !["denied", "resolved"].includes(probe.attempt.state),
    )
    .sort((a, b) => {
      const priority = (table) =>
        order.includes(table) ? order.indexOf(table) : order.length;
      return priority(a.table) - priority(b.table);
    });
  for (const probe of probes) {
    const cleaned = await ctx.check(
      "Cleanup unexpected INSERT " + probe.table,
      () => cleanProbeInsert(ctx, probe),
    );
    if (!cleaned)
      ctx.security.manual(
        probe.attempt,
        "Automatic cleanup could not confirm safe removal; inspect this exact row identity.",
      );
  }
}

async function reconcileProbes(ctx) {
  for (const probe of ctx.databaseProbes ?? []) {
    const { attempt, table, identity } = probe;
    if (["denied", "resolved"].includes(attempt.state) || probe.newRow)
      continue;
    if (probe.inspectionFailed) continue;
    const checked = await ctx.check(
      "Cleanup reconcile " + table + " " + attempt.resource.operation,
      async () => {
        const found = await rows(ctx, table, identityQuery(identity));
        if (!found.length) {
          ctx.security.resolved(attempt);
          return;
        }
        if (
          attempt.resource.operation === "UPDATE" &&
          table === "profiles" &&
          sameRows(found, probe.baseline)
        ) {
          ctx.security.resolved(attempt);
          return;
        }
        if (
          attempt.resource.operation === "UPDATE" &&
          found.length === 1 &&
          found[0].user_id === ctx.users.A.id &&
          found[0].semester_id === ctx.scope.semester &&
          ((timetableTables.includes(table) && !!found[0].deleted_at) ||
            (table === "academic_sources" &&
              ctx.sources.has(found[0].id) &&
              found[0].status === "deleted"))
        ) {
          ctx.security.resolved(attempt);
          return;
        }
        ctx.security.manual(
          attempt,
          table === "profiles"
            ? "Existing profile data must not be deleted or blindly restored; compare this exact profile in Table Editor."
            : "The probe target remains and cannot be safely removed or restored automatically; inspect its exact identity.",
        );
      },
    );
    if (!checked)
      ctx.security.manual(
        attempt,
        "Final probe reconciliation failed; inspect this exact row identity.",
      );
  }
}

async function inspectProbeUpdates(ctx) {
  for (const probe of ctx.databaseProbes ?? []) {
    const { attempt, table, identity, baseline } = probe;
    if (
      attempt.resource.operation !== "UPDATE" ||
      probe.observedBeforeCleanup ||
      ["denied", "resolved"].includes(attempt.state)
    )
      continue;
    probe.observedBeforeCleanup = true;
    const inspected = await ctx.check(
      "Inspect attempted UPDATE before cleanup " + table,
      async () => {
        const found = await rows(ctx, table, identityQuery(identity));
        if (!sameRows(found, baseline)) ctx.security.allowed(attempt);
        if (
          (table === "profiles" && sameRows(found, baseline)) ||
          (table.startsWith("sync_") && !found.length)
        )
          ctx.security.resolved(attempt);
      },
    );
    if (!inspected) {
      probe.inspectionFailed = true;
      ctx.security.manual(
        attempt,
        "UPDATE effects could not be inspected before cleanup; compare this exact target with its synthetic scope.",
      );
    }
  }
}

export async function inspectCoverage(ctx) {
  await inspectProbeUpdates(ctx);
}

export async function cleanupCoverage(ctx) {
  if (!ctx.scope) return;
  await inspectProbeUpdates(ctx);
  // Refresh only rows underneath this run's exact semester/record identities,
  // including writes whose HTTP response may have been lost.
  await ctx.check("Cleanup discover run-owned records", () => discover(ctx));
  await cleanupProbeInserts(ctx);
  for (const table of timetableTables) {
    for (const id of idsFor(ctx, table))
      await plannedCleanup(ctx, table, { id }, "UPDATE", async () => {
        const found = await rows(ctx, table, {
          id: "eq." + id,
          user_id: "eq." + ctx.users.A.id,
        });
        for (const row of found) {
          ctx.assert(
            row.semester_id === ctx.scope.semester,
            "Timetable cleanup parent changed; retirement refused",
          );
          if (!row.deleted_at)
            await save(
              ctx,
              table,
              row.id,
              { deleted_at: new Date().toISOString() },
              row.revision,
            );
        }
        ctx.assert(
          (
            await rows(ctx, table, {
              id: "eq." + id,
              user_id: "eq." + ctx.users.A.id,
              deleted_at: "is.null",
            })
          ).length === 0,
          "Live timetable data remains after cleanup",
        );
      });
  }
  for (const table of [
    "assessment_scores",
    "attendance",
    "grade_results",
    "assessment_components",
    "targets",
    "subjects",
  ]) {
    for (const id of idsFor(ctx, table))
      await plannedCleanup(ctx, table, { [keyFor(table)]: id }, "DELETE", () =>
        hardDelete(ctx, table, id),
      );
  }
  if (ctx.synthetic?.settingsCreated) {
    await plannedCleanup(
      ctx,
      "academic_settings",
      { user_id: ctx.users.A.id },
      "DELETE",
      async () => {
        const own = await rows(ctx, "academic_settings", {
          user_id: "eq." + ctx.users.A.id,
        });
        if (!own.length) return;
        ctx.assert(
          own.length === 1 && own[0].config?.acceptance_run === ctx.prefix,
          "Settings changed since this run created them; refusing cleanup",
        );
        await hardDelete(ctx, "academic_settings", ctx.users.A.id);
      },
    );
  }
  await plannedCleanup(
    ctx,
    "semesters",
    { id: ctx.scope.semester },
    "DELETE",
    async () => {
      const response = await ctx.rest("semesters", {
        method: "DELETE",
        headers,
        query: {
          id: "eq." + ctx.scope.semester,
          user_id: "eq." + ctx.users.A.id,
          label: "eq." + ctx.prefix + "-semester",
        },
      });
      ctx.assert(
        response.ok || response.data?.code === "23503",
        "Semester cleanup failed for a reason other than retained references",
      );
    },
  );
  await reconcileProbes(ctx);
}

async function plannedCleanup(ctx, table, identity, operation, work) {
  const attempt = ctx.security.reserve({
    kind: "row",
    table,
    identity,
    operation,
    expected: true,
  });
  const cleaned = await ctx.check(
    "Cleanup " + table + " " + Object.values(identity).join("/"),
    async () => {
      await work();
      ctx.security.resolved(attempt);
    },
  );
  if (!cleaned)
    ctx.security.manual(
      attempt,
      "Planned fixture cleanup failed; inspect this exact run-owned identity before any manual removal.",
    );
}

export async function retainedCoverage(ctx) {
  if (!ctx.scope) return { total: 0, counts: {} };
  await discover(ctx); // Include immutable cleanup revisions generated above.
  const counts = {};
  let complete = true;
  for (const [table, ids] of ctx.created) {
    if (!TABLES.includes(table) || !ids.size) continue;
    const inspected = await ctx.check(
      "Inventory retained " + table,
      async () => {
        const found = (
          await rows(ctx, table, {
            ...ledgerQuery(ctx, table),
            [ownerFor(table)]: "eq." + ctx.users.A.id,
          })
        ).filter((row) => !probeRows(ctx, table, row));
        if (!found.length) return;
        const retained = {
          semesters: () => true, // Exact run parent retained by restrictive foreign keys.
          academic_sections: (r) => !!r.deleted_at,
          timetable_versions: (r) => !!r.deleted_at,
          timetable_entries: (r) => !!r.deleted_at,
          timetable_exceptions: (r) => !!r.deleted_at,
          calendar_revisions: () => true,
          academic_sources: (r) => r.status === "deleted",
          timetable_import_batches: (r) =>
            ["discarded", "committed"].includes(r.status),
          extraction_runs: (r) => ["erased", "cancelled"].includes(r.status),
          event_candidates: (r) => r.status === "erased",
          academic_review_actions: () => true,
          calendar_source_families: () => true,
          calendar_source_versions: (r) => r.document_sha === null,
          calendar_reimports: (r) =>
            ["cancelled", "applied"].includes(r.status),
          calendar_changes: (r) =>
            r.before_event === null && r.decision === null,
          academic_event_history: (r) =>
            r.before_value === null && r.after_value === null,
          calendar_import_actions: () => true,
        }[table];
        ctx.assert(
          retained && found.every(retained),
          "Unexpected live fixture data remains; it is not retained-by-design metadata",
        );
        counts[table] = found.length;
      },
    );
    if (!inspected) {
      complete = false;
      manualPlanned(
        ctx,
        table,
        "Retained metadata could not be safely inventoried; inspect only these exact run-owned identities.",
      );
    }
  }
  ctx.assert(
    complete,
    "Retained fixture inventory is incomplete or contains unexpected live data",
  );
  return { total: Object.values(counts).reduce((a, b) => a + b, 0), counts };
}
