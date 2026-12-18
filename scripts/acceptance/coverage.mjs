import { randomInt, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { URL } from "node:url";

// Keep this inventory explicit: adding a user-data table requires reviewing its
// fixture path, isolation probe and cleanup semantics, not silently skipping it.
export const TABLES = [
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

export const SYNC_LIMIT =
  "read-isolation and write-denial only; seeded cross-user read not tested";

const semesterTables = new Set(
  TABLES.slice(11).filter((t) => t !== "calendar_revisions"),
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

async function upload(ctx, path, fixture, mime, extraHeaders = {}) {
  const id = randomUUID(),
    bytes = await readFile(new URL("./fixtures/" + fixture, import.meta.url));
  ctx.assert(
    bytes.length > 0 && bytes.length < 100_000,
    "Calendar fixture must be below 100 KB",
  );
  // Register before the request, so an ambiguous network response is still
  // reconciled by the finally cleanup using the exact idempotency identity.
  ctx.track("academic_sources", id);
  ctx.sources.set(id, { id, semester_id: ctx.scope.semester });
  const form = new globalThis.FormData();
  form.append(
    "file",
    new globalThis.Blob([bytes], { type: mime }),
    ctx.prefix + "-" + fixture,
  );
  const result = ok(
    ctx,
    await ctx.api(path, {
      method: "POST",
      body: form,
      headers: { "Idempotency-Key": id, ...extraHeaders },
    }),
    "Synthetic calendar upload failed",
  );
  const source = result.source ?? result;
  ctx.assert(
    source.id === id && source.status === "ready",
    "Calendar upload did not reach Ready",
  );
  ctx.sources.set(id, source);
  return result;
}

async function extraction(ctx, source, batch) {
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
    if (detail.run.status !== "running") {
      ctx.assert(
        detail.run.status === "completed",
        "Synthetic extraction failed or returned partial results",
      );
      ctx.assert(
        detail.candidates.length > 0,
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
  if (semesterTables.has(table)) query.semester_id = "eq." + ctx.scope.semester;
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
  for (const table of TABLES.slice(11)) {
    for (const row of await rows(ctx, table, scopedQuery(ctx, table)))
      ctx.track(table, row[keyFor(table)]);
  }
}

function forgedInsert(ctx, table, sample) {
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
    body[key] = randomUUID();
    // This ledger also includes failed probes. Exact-ID reconciliation counts
    // only rows that actually exist, and can clean an unexpected successful write.
    ctx.track(table, body[key]);
  }
  return body;
}

export async function runCoverage(ctx) {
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
  for (const table of TABLES) {
    const sync = table.startsWith("sync_");
    await ctx.check("Database " + table, async () => {
      const query = scopedQuery(ctx, table),
        own = await rows(ctx, table, query);
      ctx.assert(
        sync || own.length > 0,
        "Owner positive-control row is missing; isolation is not proven",
      );
      const hidden = await rows(ctx, table, query, "B");
      ctx.assert(
        hidden.length === 0,
        "Cross-user read exposed another account's rows",
      );
      const probe = await ctx.rest(table, {
        user: "B",
        method: "POST",
        body: forgedInsert(ctx, table, sync ? undefined : own[0]),
        headers,
      });
      ctx.assert(
        !probe.ok && probe.data?.code === "42501",
        "Forged insert was not rejected by authorization",
      );
      const before = JSON.stringify(own),
        owner = ownerFor(table);
      const updateQuery = { ...query };
      if (!sync && own.length)
        updateQuery[keyFor(table)] = "eq." + own[0][keyFor(table)];
      else updateQuery[keyFor(table)] = "eq." + randomUUID();
      const update = await ctx.rest(table, {
        user: "B",
        method: "PATCH",
        query: updateQuery,
        headers,
        body: { [owner]: ctx.users.A.id },
      });
      const denied = !update.ok && update.data?.code === "42501";
      const invisible =
        update.ok && Array.isArray(update.data) && update.data.length === 0;
      ctx.assert(
        denied || (!sync && invisible),
        "Cross-user update was not denied",
      );
      ctx.assert(
        JSON.stringify(await rows(ctx, table, query)) === before,
        "Cross-user update changed owner data",
      );
    });
    if (sync) ctx.write("LIMIT " + table + ": " + SYNC_LIMIT);
  }
}

async function hardDelete(ctx, table, id) {
  const result = await ctx.rest(table, {
    method: "DELETE",
    headers,
    query: {
      [keyFor(table)]: "eq." + id,
      [ownerFor(table)]: "eq." + ctx.users.A.id,
    },
  });
  ctx.assert(result.ok, "Synthetic row cleanup failed");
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

export async function cleanupCoverage(ctx) {
  if (!ctx.scope) return;
  // Refresh only rows underneath this run's exact semester/record identities,
  // including writes whose HTTP response may have been lost.
  await ctx.check("Cleanup discover run-owned records", () => discover(ctx));
  for (const table of [
    "timetable_exceptions",
    "timetable_entries",
    "timetable_versions",
    "academic_sections",
  ]) {
    await ctx.check("Cleanup " + table, async () => {
      for (const row of await rows(ctx, table, scopedQuery(ctx, table))) {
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
            ...scopedQuery(ctx, table),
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
    await ctx.check("Cleanup " + table, async () => {
      for (const id of idsFor(ctx, table)) await hardDelete(ctx, table, id);
    });
  }
  if (ctx.synthetic?.settingsCreated) {
    await ctx.check("Cleanup synthetic academic_settings", async () => {
      const own = await rows(ctx, "academic_settings", {
        user_id: "eq." + ctx.users.A.id,
      });
      if (!own.length) return;
      ctx.assert(
        own.length === 1 && own[0].config?.acceptance_run === ctx.prefix,
        "Settings changed since this run created them; refusing cleanup",
      );
      await hardDelete(ctx, "academic_settings", ctx.users.A.id);
    });
  }
  await ctx.check(
    "Cleanup semester or retain referenced synthetic parent",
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
}

export async function retainedCoverage(ctx) {
  if (!ctx.scope) return { total: 0, counts: {} };
  await discover(ctx); // Include immutable cleanup revisions generated above.
  const counts = {};
  for (const [table, ids] of ctx.created) {
    if (!TABLES.includes(table) || !ids.size) continue;
    const found = await rows(ctx, table, {
      [keyFor(table)]: "in.(" + [...ids].join(",") + ")",
      [ownerFor(table)]: "eq." + ctx.users.A.id,
    });
    if (!found.length) continue;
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
      calendar_reimports: (r) => ["cancelled", "applied"].includes(r.status),
      calendar_changes: (r) => r.before_event === null && r.decision === null,
      academic_event_history: (r) =>
        r.before_value === null && r.after_value === null,
      calendar_import_actions: () => true,
    }[table];
    ctx.assert(
      retained && found.every(retained),
      "Unexpected live fixture data remains; it is not retained-by-design metadata",
    );
    counts[table] = found.length;
  }
  return { total: Object.values(counts).reduce((a, b) => a + b, 0), counts };
}
