import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { extraction, upload } from "./coverage.mjs";

// Independent, exact expectations for the synthetic PDFs. Never confirm an
// arbitrary exam returned by a provider, even in the run's own semester.
function fixture(label, category, day, next) {
  const starts_on = "2028-02-" + day;
  const title = "Synthetic " + label + " " + starts_on;
  return {
    title,
    category,
    starts_on,
    ends_on_exclusive: "2028-02-" + next,
    description: title,
    start_time: null,
    end_time: null,
    venue: null,
    subject_label: null,
    exam_type: category === "exam" ? "MSE" : null,
  };
}
const holiday = fixture("holiday", "holiday", "07", "08");
const exam = fixture("MSE", "exam", "09", "10");
const semester = fixture("semester begins", "semester_start", "10", "11");
const moved = fixture("MSE", "exam", "11", "12");
const closure = fixture("closure", "closure", "14", "15");
const inScope = (ctx, row) =>
  row?.user_id === ctx.users.A.id && row.semester_id === ctx.scope.semester;

function draft(ctx, expected) {
  const title = ctx.prefix + "-" + expected.title;
  return { ...expected, title, description: title };
}

async function request(ctx, path, reason, body) {
  const response = await ctx.api(path, body && { method: "POST", body });
  ctx.assert(response.ok && response.data, reason);
  return response.data;
}

async function pdf(ctx, source, batch) {
  const { run, candidates } = await extraction(ctx, source, batch);
  const page = run.pages?.[0];
  ctx.assert(
    inScope(ctx, source) &&
      inScope(ctx, run) &&
      run.source_id === source.id &&
      page?.page === 1 &&
      page.method === "pdf_text" &&
      run.pages.length === 1 &&
      candidates.length === 3 &&
      new Set(candidates.map((c) => c.id)).size === 3,
    "Unexpected PDF extraction scope, method or candidate count.",
  );
  const expected = batch
    ? [moved, closure, semester]
    : [holiday, exam, semester];
  const rows = expected.map((item) => {
    const c = candidates.find((row) => row.evidence_quote === item.title);
    ctx.assert(
      inScope(ctx, c) &&
        c.source_id === source.id &&
        c.run_id === run.id &&
        c.status === "pending" &&
        c.method === "pdf_text" &&
        c.page_number === 1 &&
        page.text.split(/\r?\n/)[c.line_number - 1]?.trim() === item.title &&
        same(c.uncertainty, []) &&
        same(c.proposed, item) &&
        same(c.draft, item),
      "PDF evidence or dates do not match the synthetic fixture. Review refused.",
    );
    return c;
  });
  return { run, rows };
}

async function original(ctx) {
  const source = await upload(
    ctx,
    "/v1/semesters/" + ctx.scope.semester + "/sources",
    "acceptance-calendar-text.pdf",
    "application/pdf",
  );
  return { source, ...(await pdf(ctx, source)) };
}

function decision(ctx, candidate, action) {
  return {
    candidate_id: candidate.id,
    expected_revision: candidate.revision,
    action,
    draft: draft(ctx, candidate.draft),
    evidence_reviewed: true,
    exam_date_confirmed:
      action === "accept" && candidate.draft.category === "exam",
    distinct_confirmed: false,
  };
}

async function review(ctx, run, decisions) {
  return request(
    ctx,
    "/v1/extractions/" + run.id + "/review",
    "PDF review failed.",
    {
      run_revision: run.revision,
      operation_id: randomUUID(),
      decisions,
    },
  );
}

// The fresh semester must contain exactly these active events. Include
// withdrawn rows in the read so an extra hidden copy also fails the test.
async function events(ctx, revised = false) {
  const { ok, data } = await ctx.rest("academic_events", {
    query: {
      select: "*",
      user_id: "eq." + ctx.users.A.id,
      semester_id: "eq." + ctx.scope.semester,
    },
  });
  const expected = revised ? [holiday, moved, closure] : [holiday, exam];
  ctx.assert(
    ok &&
      Array.isArray(data) &&
      data.length === expected.length &&
      new Set(data.map((row) => row.id)).size === expected.length,
    "Missing, duplicate or unexpected calendar events in the synthetic semester.",
  );
  const result = {};
  for (const item of expected) {
    const row = data.find((event) => event.category === item.category);
    ctx.assert(
      inScope(ctx, row) &&
        row.reviewed_by === ctx.users.A.id &&
        row.officially_verified === false &&
        row.calendar_status ===
          (revised && item === holiday ? "withdrawn" : "active") &&
        Object.entries(draft(ctx, item)).every(
          ([key, value]) => row[key] === value,
        ) &&
        (item.category !== "exam" ||
          (row.exam_date_confirmed_by === ctx.users.A.id &&
            row.exam_date_confirmed_at)),
      "Calendar event, review status or synthetic exam confirmation did not persist.",
    );
    ctx.track("academic_events", row.id);
    result[item.category] = row;
  }
  return result;
}

export async function reviewPdf(ctx) {
  const { source, run, rows } = await original(ctx);
  const result = await review(
    ctx,
    run,
    rows.map((c) =>
      decision(
        ctx,
        c,
        c.draft.category === "semester_start" ? "reject" : "accept",
      ),
    ),
  );
  ctx.assert(
    result.accepted === 2 && result.rejected === 1,
    "PDF review counts did not match.",
  );
  const saved = await events(ctx);
  const detail = await request(
    ctx,
    "/v1/extractions/" + run.id,
    "Reviewed candidate read failed.",
  );
  for (const candidate of rows) {
    const current = detail.candidates?.find((c) => c.id === candidate.id);
    const event = saved[candidate.draft.category];
    ctx.assert(
      inScope(ctx, current) &&
        current.run_id === run.id &&
        current.status === (event ? "accepted" : "rejected") &&
        current.accepted_event_id === (event?.id ?? null),
      "PDF acceptance or rejection did not persist.",
    );
  }
  return { source, ...saved };
}

// Keep a real accepted event while deleting an extra supporting source.
// Its original evidence still provides a permitted final cleanup path.
export async function preserveHoliday(ctx, reviewed) {
  const { source, run, rows } = await original(ctx);
  const target = reviewed.holiday;
  ctx.assert(
    source.id !== reviewed.source.id,
    "Independent supporting PDF required.",
  );
  const result = await review(ctx, run, [
    {
      ...decision(ctx, rows[0], "merge"),
      target_event_id: target.id,
      expected_event_revision: target.revision,
    },
  ]);
  ctx.assert(result.merged === 1, "Synthetic holiday evidence was not merged.");
  await ctx.cleanupSource(source.id, {
    action: "keep",
    expectedEvents: [target.id],
    both: true,
  });
  const saved = await events(ctx);
  ctx.assert(
    saved.holiday.id === target.id &&
      saved.holiday.revision > target.revision &&
      saved.exam.id === reviewed.exam.id,
    "Deleting supporting evidence did not preserve accepted events.",
  );
  reviewed.holiday = saved.holiday;
}

function change(ctx, changes, kind, candidate, target) {
  const row = changes.find((c) => c.candidate_id === (candidate?.id ?? null));
  ctx.assert(
    inScope(ctx, row) &&
      row.kind === kind &&
      row.event_id === (target?.id ?? null) &&
      row.before_event?.id === target?.id &&
      row.before_event?.revision === target?.revision &&
      same(row.proposed, candidate?.proposed ?? null) &&
      row.evidence_quote === (candidate?.evidence_quote ?? null) &&
      (kind !== "changed" || row.changed_fields?.includes("starts_on")),
    "Revised PDF did not report the expected addition, date change or removal.",
  );
  const reject = candidate?.draft.category === "semester_start";
  return {
    change_id: row.id,
    expected_revision: row.revision,
    decision: {
      action: reject ? "reject" : "accept",
      resolution:
        kind === "removed" ? "remove" : kind === "changed" ? "update" : "add",
      target_event_id: target?.id ?? null,
      expected_event_revision: target?.revision ?? null,
      draft: candidate ? draft(ctx, candidate.proposed) : null,
      evidence_reviewed: true,
      exam_date_confirmed: kind === "changed",
      removal_confirmed: kind === "removed",
      distinct_confirmed: false,
      match_confirmed: false,
      shared_event_confirmed: false,
    },
  };
}

export async function reviseCalendar(ctx, reviewed) {
  const revision = (options) =>
    upload(
      ctx,
      "/v1/sources/" + reviewed.source.id + "/revisions",
      "acceptance-calendar-revised.pdf",
      "application/pdf",
      {
        "X-Source-Revision": String(reviewed.source.revision),
        "X-Family-Revision": "0",
      },
      options,
    );
  const { source, batch, repeated } = await revision();
  ctx.assert(
    !repeated &&
      inScope(ctx, batch) &&
      batch.source_id === source.id &&
      batch.base_source_id === reviewed.source.id,
    "Revised PDF has no independent comparison.",
  );
  const { run, rows } = await pdf(ctx, source, batch);
  const path = "/v1/reimports/" + batch.id;
  const latest = await request(ctx, path, "Revised PDF status read failed.");
  const current = latest.context?.batch;
  ctx.assert(
    current?.status === "ready" &&
      current.id === batch.id &&
      current.run_id === run.id,
    "Revised extraction did not reach Ready.",
  );
  const { context, changes } = await request(
    ctx,
    path + "/compare",
    "Revised PDF comparison failed.",
    {
      revision: current.revision,
      rebuild: false,
    },
  );
  ctx.assert(
    context?.batch?.id === batch.id &&
      changes?.length === 4 &&
      changes.every((row) => row.batch_id === batch.id),
    "Unexpected revised comparison scope or count.",
  );
  const receipt = await request(
    ctx,
    path + "/review",
    "Revised calendar review failed.",
    {
      revision: context.batch.revision,
      operation_id: randomUUID(),
      apply: true,
      decisions: [
        change(ctx, changes, "changed", rows[0], reviewed.exam),
        change(ctx, changes, "added", rows[1]),
        // D4 compares against accepted events, so the previously rejected
        // semester line is proposed again. Explicitly reject it again.
        change(ctx, changes, "added", rows[2]),
        change(ctx, changes, "removed", null, reviewed.holiday),
      ],
    },
  );
  ctx.assert(
    receipt.applied === true &&
      receipt.added === 1 &&
      receipt.changed === 1 &&
      receipt.withdrawn === 1 &&
      receipt.rejected === 1,
    "Calendar revision counts did not match.",
  );
  const saved = await events(ctx, true);
  ctx.assert(
    saved.exam.id === reviewed.exam.id &&
      saved.exam.revision > reviewed.exam.revision &&
      saved.holiday.id === reviewed.holiday.id &&
      saved.holiday.revision > reviewed.holiday.revision,
    "Calendar revision replaced existing identities or failed to advance revisions.",
  );
  const repeat = await revision({ repeatSourceId: source.id });
  ctx.assert(
    repeat.repeated === true &&
      repeat.source.id === source.id &&
      repeat.batch?.id === batch.id &&
      repeat.batch.status === "applied" &&
      same(await events(ctx, true), saved),
    "Repeated PDF import changed or duplicated calendar data.",
  );
  return { source, exam: saved.exam, closure: saved.closure };
}
