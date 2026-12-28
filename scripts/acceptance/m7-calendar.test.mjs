import assert from "node:assert/strict";
import { test } from "node:test";
import { preserveHoliday, reviewPdf, reviseCalendar } from "./m7-calendar.mjs";
import { checkDeletedObject } from "./m7-files.mjs";
import { comparisonName, runM7 } from "./m7.mjs";
import { SafeError } from "./safety.mjs";

const scope = { user_id: "owner", semester_id: "term" };
const prefix = "acceptance-mock";
function candidate(id, title, category, line, ends_on_exclusive) {
  const draft = {
    title,
    description: title,
    category,
    starts_on: title.slice(-10),
    ends_on_exclusive,
    start_time: null,
    end_time: null,
    venue: null,
    subject_label: null,
    exam_type: category === "exam" ? "MSE" : null,
  };
  return {
    ...scope,
    id,
    draft,
    proposed: draft,
    evidence_quote: title,
    line_number: line,
    page_number: 1,
    method: "pdf_text",
    status: "pending",
    revision: 1,
    uncertainty: [],
  };
}
const holiday = candidate(
  "a",
  "Synthetic holiday 2028-02-07",
  "holiday",
  2,
  "2028-02-08",
);
const exam = candidate(
  "b",
  "Synthetic MSE 2028-02-09",
  "exam",
  3,
  "2028-02-10",
);
const semester = candidate(
  "c",
  "Synthetic semester begins 2028-02-10",
  "semester_start",
  4,
  "2028-02-11",
);
const moved = candidate(
  "d",
  "Synthetic MSE 2028-02-11",
  "exam",
  2,
  "2028-02-12",
);
const closure = candidate(
  "e",
  "Synthetic closure 2028-02-14",
  "closure",
  3,
  "2028-02-15",
);
function event(id, { draft }, revision = 1, calendar_status = "active") {
  const title = prefix + "-" + draft.title;
  return {
    ...scope,
    ...draft,
    id,
    revision,
    calendar_status,
    title,
    description: title,
    reviewed_by: "owner",
    officially_verified: false,
    exam_date_confirmed_by: draft.category === "exam" ? "owner" : null,
    exam_date_confirmed_at:
      draft.category === "exam" ? "2028-01-01T00:00:00Z" : null,
  };
}

function mockCalendar(mutate = () => {}) {
  let root,
    source,
    run,
    batch,
    rows,
    applied = false;
  const writes = [];
  const respond = (phase, data) => {
    const response = globalThis.structuredClone({ ok: true, data });
    mutate(phase, response);
    return response;
  };
  const ctx = {
    prefix,
    users: { A: { id: "owner" } },
    scope: { semester: "term" },
    created: new Map(),
    sources: new Map(),
    security: { reserve() {}, resolved() {} },
    track(table, id) {
      if (!this.created.has(table)) this.created.set(table, new Set());
      this.created.get(table).add(id);
    },
    assert(value, reason) {
      if (!value) throw new SafeError(reason);
    },
    async cleanupSource(id, options) {
      assert.notEqual(id, root);
      assert.equal(id, source.id);
      assert.deepEqual(options, {
        action: "keep",
        expectedEvents: ["holiday"],
        both: true,
      });
      rows[0].revision++;
    },
    async rest(table, options) {
      assert.equal(table, "academic_events");
      assert.deepEqual(options.query, {
        select: "*",
        user_id: "eq.owner",
        semester_id: "eq.term",
      });
      return respond(applied ? "revised" : "accepted", rows);
    },
    async api(path, { headers, body, method } = {}) {
      const id = headers?.["Idempotency-Key"];
      if (path.endsWith("/sources") || path.endsWith("/revisions")) {
        const revised = path.endsWith("/revisions");
        const file = body.get("file");
        assert.equal(method, "POST");
        assert.equal(file.type, "application/pdf");
        assert.equal(
          file.name,
          prefix +
            "-acceptance-calendar-" +
            (revised ? "revised" : "text") +
            ".pdf",
        );
        assert.equal(await file.slice(0, 5).text(), "%PDF-");
        if (revised) {
          assert.equal(path, "/v1/sources/" + root + "/revisions");
          assert.equal(headers["X-Source-Revision"], "2");
          assert.equal(headers["X-Family-Revision"], "0");
          if (batch) {
            assert.notEqual(source.id, id);
            return respond("repeat", { source, batch, repeated: true });
          }
          batch = {
            ...scope,
            id,
            source_id: id,
            base_source_id: root,
            revision: 2,
            status: "queued",
          };
        } else {
          assert.equal(path, "/v1/semesters/term/sources");
          root ??= id;
        }
        source = { ...scope, id, revision: 2, status: "ready" };
        return respond(
          "upload",
          revised ? { source, batch, repeated: false } : source,
        );
      }
      if (id) {
        assert.equal(
          path,
          batch
            ? "/v1/reimports/" + batch.id + "/extract"
            : "/v1/sources/" + source.id + "/extractions",
        );
        assert.equal(body.revision, 2);
        const lines = batch
          ? [moved, closure, semester]
          : [holiday, exam, semester];
        const text = ["Synthetic", ...lines.map((c) => c.evidence_quote)].join(
          "\n",
        );
        run = {
          run: {
            ...scope,
            id,
            source_id: source.id,
            status: "completed",
            revision: 2,
            pages: [{ page: 1, method: "pdf_text", text }],
          },
          candidates: lines.map((c) => ({
            ...c,
            run_id: id,
            source_id: source.id,
          })),
        };
        if (batch)
          Object.assign(batch, { status: "ready", revision: 4, run_id: id });
        return respond("extract", {});
      }
      const read = "/v1/extractions/" + run.run.id;
      if (path === read)
        return respond(batch ? "revisedEvidence" : "evidence", run);
      if (path === read + "/review") {
        writes.push(body);
        assert.equal(body.run_revision, 2);
        if (source.id !== root) {
          assert.equal(
            body.decisions[0].expected_event_revision,
            rows[0].revision,
          );
          rows[0].revision++;
          return respond("merge", { merged: 1 });
        }
        rows = [event("holiday", holiday), event("exam", exam)];
        for (const [i, c] of run.candidates.entries()) {
          c.status = rows[i] ? "accepted" : "rejected";
          c.accepted_event_id = rows[i]?.id ?? null;
        }
        return respond("review", { accepted: 2, rejected: 1 });
      }
      const base = "/v1/reimports/" + batch.id;
      if (path === base) return respond("status", { context: { batch } });
      if (path === base + "/compare") {
        assert.deepEqual(body, { revision: 4, rebuild: false });
        const change = (kind, c, target) => ({
          ...scope,
          batch_id: batch.id,
          id: "change-" + (c?.id ?? "absent"),
          revision: 1,
          kind,
          candidate_id: c?.id ?? null,
          proposed: c?.proposed ?? null,
          evidence_quote: c?.evidence_quote ?? null,
          event_id: target?.id ?? null,
          before_event: target ?? null,
          changed_fields:
            kind === "changed" ? ["starts_on", "ends_on_exclusive"] : [],
        });
        batch.revision++;
        return respond("compare", {
          context: { batch },
          changes: [
            change("removed", null, rows[0]),
            change("added", semester),
            change("added", closure),
            change("changed", moved, rows[1]),
          ],
        });
      }
      assert.equal(path, base + "/review");
      writes.push(body);
      assert.equal(body.revision, 5);
      assert.equal(body.apply, true);
      applied = true;
      rows = [
        event("holiday", holiday, rows[0].revision + 1, "withdrawn"),
        event("exam", moved, 2),
        event("closure", closure),
      ];
      batch.status = "applied";
      return respond("applied", {
        applied,
        changed: 1,
        added: 1,
        rejected: 1,
        withdrawn: 1,
      });
    },
  };
  return { ctx, writes };
}

for (const seconds of [40, 70])
  test(
    "M7 compares, applies and repeats after keep-events owner denial at " +
      seconds +
      "s",
    async () => {
      const phases = [],
        output = [];
      const { ctx } = mockCalendar((phase) => phases.push(phase));
      const keep = ctx.cleanupSource;
      let now = 0;
      const clock = {
        now: () => now,
        async wait(ms) {
          now += ms;
        },
      };
      ctx.write = (line) => output.push(line);
      ctx.request = async (_base, _path, { user }) =>
        user === "A" && now < seconds * 1000
          ? { ok: true, status: 200, bytes: new Uint8Array(3) }
          : { ok: false, status: 403 };
      ctx.cleanupSource = async (id, options) => {
        await keep(id, options);
        await checkDeletedObject(
          ctx,
          { id, object_key: "owner/" + id + "/original.pdf" },
          true,
          clock,
        );
        phases.push("access denied");
      };
      // Exercise the runner's PDF path. Unrelated CSV, OCR, setup and teardown
      // have their own fixtures and are outside this calendar backend.
      ctx.check = async (name, work) => {
        if (
          name.startsWith("M7 PDF evidence") ||
          name === "M7 delete source and retain accepted events" ||
          name === comparisonName
        ) {
          await work();
          phases.push(name);
        }
        return true;
      };
      await runM7(ctx);
      const expected = [
        "access denied",
        "M7 delete source and retain accepted events",
        "compare",
        "applied",
        "repeat",
        comparisonName,
      ];
      assert.deepEqual(
        phases.filter((phase) => expected.includes(phase)),
        expected,
      );
      assert.equal(now, seconds * 1000);
      assert.equal(
        output.some((line) => line.startsWith("WARN |")),
        seconds > 60,
      );
    },
  );

test("M7 reviews only synthetic evidence, keeps a merged holiday, applies exact changes and repeats without duplicates", async () => {
  const { ctx, writes } = mockCalendar();
  const saved = await reviewPdf(ctx);
  await preserveHoliday(ctx, saved);
  const revised = await reviseCalendar(ctx, saved);
  assert.equal(revised.exam.id, saved.exam.id);
  assert.equal(ctx.sources.size, 3);
  assert.deepEqual(
    [...ctx.created.get("academic_events")],
    ["holiday", "exam", "closure"],
  );
  const [pdf, merge, revision] = writes;
  assert.deepEqual(
    pdf.decisions.map((d) => [d.candidate_id, d.action, d.exam_date_confirmed]),
    [
      ["a", "accept", false],
      ["b", "accept", true],
      ["c", "reject", false],
    ],
  );
  assert.equal(merge.decisions.length, 1);
  assert.equal(merge.decisions[0].action, "merge");
  assert.equal(merge.decisions[0].target_event_id, "holiday");
  assert.deepEqual(
    revision.decisions.map(({ change_id, decision: d }) => [
      change_id,
      d.action,
      d.resolution,
      d.target_event_id,
      d.expected_event_revision,
      d.exam_date_confirmed,
      d.removal_confirmed,
    ]),
    [
      ["change-d", "accept", "update", "exam", 1, true, false],
      ["change-e", "accept", "add", null, null, false, false],
      ["change-c", "reject", "add", null, null, false, false],
      ["change-absent", "accept", "remove", "holiday", 3, false, true],
    ],
  );
  for (const item of writes.flatMap((w) => w.decisions)) {
    const decision = item.decision ?? item;
    assert.equal(decision.evidence_reviewed, true);
    if (decision.draft) assert(decision.draft.title.startsWith(prefix + "-"));
  }
});

for (const [name, phase, corrupt, expected] of [
  [
    "failed extraction",
    "evidence",
    (d) => (d.run.status = "failed"),
    /failed or returned partial/,
  ],
  ["empty extraction", "evidence", (d) => (d.candidates = []), /no candidates/],
  [
    "wrong evidence",
    "evidence",
    (d) => (d.run.pages[0].text = "untrusted"),
    /evidence or dates/,
  ],
  [
    "uncertain exam",
    "evidence",
    (d) => d.candidates[1].uncertainty.push("ambiguous_numeric_date"),
    /evidence or dates/,
  ],
  [
    "different semester",
    "evidence",
    (d) => (d.candidates[1].semester_id = "other"),
    /evidence or dates/,
  ],
  [
    "exam missing confirmation",
    "accepted",
    (d) => (d[1].exam_date_confirmed_by = null),
    /exam confirmation/,
  ],
  [
    "rejection published",
    "accepted",
    (d) => d.push(event("extra", semester)),
    /unexpected calendar/,
  ],
  [
    "changed exam missing",
    "compare",
    (d) => (d.changes[3].kind = "unchanged"),
    /date change/,
  ],
  [
    "wrong removal",
    "compare",
    (d) => (d.changes[0].event_id = "foreign"),
    /removal/,
  ],
  [
    "ambiguous addition",
    "compare",
    (d) => (d.changes[2].kind = "ambiguous"),
    /addition/,
  ],
  [
    "wrong revised exam",
    "revisedEvidence",
    (d) => (d.candidates[0].draft.starts_on = "2028-02-12"),
    /evidence or dates/,
  ],
  [
    "duplicate event",
    "revised",
    (d) => d.push(event("extra", moved)),
    /duplicate/,
  ],
  [
    "old holiday active",
    "revised",
    (d) => (d[0].calendar_status = "active"),
    /did not persist/,
  ],
  [
    "exam identity replaced",
    "revised",
    (d) => (d[1].id = "replacement"),
    /replaced existing/,
  ],
  [
    "different repeat batch",
    "repeat",
    (d) => (d.batch.id = "unexpected"),
    /Repeated PDF/,
  ],
]) {
  test("M7 calendar fails closed on " + name, async () => {
    const { ctx, writes } = mockCalendar((stage, response) => {
      if (stage === phase) corrupt(response.data);
    });
    await assert.rejects(
      async () => {
        const reviewed = await reviewPdf(ctx);
        await reviseCalendar(ctx, reviewed);
      },
      (e) => e instanceof SafeError && expected.test(e.message),
    );
    if (phase === "evidence") assert.equal(writes.length, 0);
    if (phase === "compare" || phase === "revisedEvidence")
      assert.equal(writes.length, 1);
  });
}

test("M7 calendar never includes an API error body in the diagnostic", async () => {
  const { ctx } = mockCalendar((phase, response) => {
    if (phase === "review") {
      response.ok = false;
      response.data = {
        message: "untrusted server diagnostic",
        code: "unknown",
      };
    }
  });
  await assert.rejects(
    reviewPdf(ctx),
    (e) => e instanceof SafeError && e.message === "PDF review failed.",
  );
});
