import { beforeAll, afterAll, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  startTimetableBackend,
  alice,
  bob,
} from "../../../e2e/support/timetable-backend";
import { IsolatedLocalProvider } from "./extraction/isolated";
import type { ExtractionProvider } from "./extraction/provider";
import {
  reimportDetailSchema,
  initialChangeDecision,
  type ReimportReview,
} from "@bunkbuddy/shared";
type Backend = Awaited<ReturnType<typeof startTimetableBackend>>;
let backend: Backend,
  mode = "real";
const local = new IsolatedLocalProvider(20000);
const provider: ExtractionProvider = {
  id: "test-local-provider",
  version: "1",
  render: (input, page) => local.render(input, page),
  async extract(input, progress, signal) {
    if (mode === "failed")
      throw new Error("Synthetic private provider error must not be returned");
    if (mode === "partial")
      return {
        pages: [
          { page: 1, text: "ESE 03/04/2027", method: "ocr", confidence: 0.4 },
        ],
        errors: ["page_extraction_failed"],
      };
    if (mode === "waiting")
      return new Promise((resolve) => {
        signal?.addEventListener(
          "abort",
          () =>
            resolve({
              pages: [
                {
                  page: 1,
                  text: "Holiday 2027-01-26",
                  method: "pdf_text",
                  confidence: null,
                },
              ],
              errors: [],
            }),
          { once: true },
        );
      });
    return local.extract(input, progress, signal);
  },
};
beforeAll(async () => {
  backend = await startTimetableBackend(provider);
}, 30000);
afterAll(async () => {
  await backend?.close();
});
async function pdf(text: string) {
  const d = await PDFDocument.create(),
    font = await d.embedFont(StandardFonts.Helvetica),
    p = d.addPage([1000, 600]);
  for (const [i, line] of text.split("\n").entries())
    p.drawText(line, { font, size: 24, x: 30, y: 520 - i * 55 });
  return d.save();
}
async function request(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
  who = alice,
  extra: Record<string, string> = {},
) {
  return fetch(backend.academicUrl + "/v1" + path, {
    method,
    headers: {
      Authorization: "Bearer " + backend.token(who),
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...extra,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
async function upload(
  path: string,
  bytes: Uint8Array,
  headers: Record<string, string> = {},
  who = alice,
) {
  const data = new FormData();
  data.append(
    "file",
    new Blob([Uint8Array.from(bytes)], { type: "application/pdf" }),
    "synthetic-revision.pdf",
  );
  return fetch(backend.academicUrl + "/v1" + path, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + backend.token(who),
      "Idempotency-Key": randomUUID(),
      ...headers,
    },
    body: data,
  });
}
async function wait(path: string, property = "run") {
  for (let n = 0; n < 200; n++) {
    const r = await request(path),
      d = await r.json();
    expect(r.status, JSON.stringify(d)).toBe(200);
    const status = property === "batch" ? d.context.batch.status : d.run.status;
    if (!["running", "extracting"].includes(status)) return d;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Synthetic extraction did not finish");
}
async function original(
  number: number,
  text = "Holiday 2027-01-26",
  correct?: string,
) {
  mode = "real";
  const semester = (await backend.setup(number)).semester;
  const uploaded = await upload(
    "/semesters/" + semester + "/sources",
    await pdf(text),
  );
  expect(uploaded.status).toBe(200);
  const source = await uploaded.json();
  const run = await request(
    "/sources/" + source.id + "/extractions",
    { revision: source.revision },
    "POST",
    alice,
    { "Idempotency-Key": randomUUID() },
  );
  expect(run.status, await run.clone().text()).toBe(202);
  const d = await wait("/extractions/" + (await run.json()).id);
  const reviewed = await request("/extractions/" + d.run.id + "/review", {
    run_revision: d.run.revision,
    operation_id: randomUUID(),
    decisions: d.candidates.map(
      (c: { id: string; revision: number; draft: object }) => ({
        candidate_id: c.id,
        expected_revision: c.revision,
        action: "accept",
        draft: correct ? { ...c.draft, title: correct } : c.draft,
        evidence_reviewed: true,
        exam_date_confirmed: true,
        distinct_confirmed: true,
        target_event_id: null,
        expected_event_revision: null,
      }),
    ),
  });
  expect(reviewed.status, await reviewed.clone().text()).toBe(200);
  return { semester, source };
}
async function revise(
  source: { id: string; revision: number },
  bytes: Uint8Array,
  familyRevision = 0,
) {
  return upload("/sources/" + source.id + "/revisions", bytes, {
    "X-Source-Revision": String(source.revision),
    "X-Family-Revision": String(familyRevision),
  });
}
async function extracted(id: string, revision: number) {
  const start = await request(
    "/reimports/" + id + "/extract",
    { revision },
    "POST",
    alice,
    { "Idempotency-Key": randomUUID() },
  );
  expect(start.status, await start.clone().text()).toBe(200);
  return wait("/reimports/" + id, "batch");
}
async function compared(
  source: { id: string; revision: number },
  text: string,
  bytes?: Uint8Array,
) {
  const uploaded = await revise(source, bytes ?? (await pdf(text)));
  expect(uploaded.status, await uploaded.clone().text()).toBe(200);
  const saved = await uploaded.json();
  const d = await extracted(saved.batch.id, saved.batch.revision);
  const response = await request("/reimports/" + saved.batch.id + "/compare", {
    revision: d.context.batch.revision,
    rebuild: false,
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return reimportDetailSchema.parse(await response.json());
}
function choices(
  detail: ReturnType<typeof reimportDetailSchema.parse>,
): ReimportReview {
  return {
    revision: detail.context.batch.revision,
    operation_id: randomUUID(),
    apply: true,
    decisions: detail.changes.map((row) => ({
      change_id: row.id,
      expected_revision: row.revision,
      decision: {
        ...initialChangeDecision(row),
        action: "accept",
        evidence_reviewed: true,
        exam_date_confirmed: true,
        removal_confirmed: true,
        distinct_confirmed: true,
        match_confirmed: true,
        shared_event_confirmed: true,
      },
    })),
  };
}
test("real revised PDFs compare, preserve IDs, apply atomically and reuse identical documents", async () => {
  const { semester, source } = await original(
      1,
      "Holiday 2027-01-26\nMSE 2027-02-02",
    ),
    text = "Holiday 2027-01-26\nMSE 2027-02-03\nOrientation 2027-03-01";
  const revisedBytes = await pdf(text);
  const d = await compared(source, text, revisedBytes),
    body = choices(d),
    exam = d.changes.find((c) => c.kind === "changed")!.event_id;
  const pagePath = "/sources/" + d.context.source.id + "/pages/1";
  const previews = await Promise.all([
    request(pagePath),
    request(pagePath),
    request(pagePath, undefined, "GET", bob),
  ]);
  expect(previews.map((r) => r.status)).toEqual([200, 200, 404]);
  for (const preview of previews.slice(0, 2)) {
    expect(preview.headers.get("cache-control")).toContain("no-store");
    expect(preview.headers.get("content-type")).toContain("image/png");
  }
  const noExam = {
    ...body,
    decisions: body.decisions.map((v) => ({
      ...v,
      decision: { ...v.decision, exam_date_confirmed: false },
    })),
  };
  expect(
    (await request("/reimports/" + d.context.batch.id + "/review", noExam))
      .status,
  ).toBe(422);
  expect(
    (await (await request("/semesters/" + semester + "/events")).json()).events,
  ).toHaveLength(2);
  const accepted = await request(
    "/reimports/" + d.context.batch.id + "/review",
    body,
  );
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  expect(await accepted.json()).toMatchObject({ added: 1, changed: 1 });
  expect(
    (await request("/reimports/" + d.context.batch.id + "/review", body))
      .status,
  ).toBe(200);
  const events = (
    await (await request("/semesters/" + semester + "/events")).json()
  ).events;
  expect(events).toHaveLength(3);
  expect(events.find((e: { id: string }) => e.id === exam)).toMatchObject({
    starts_on: "2027-02-03",
    officially_verified: false,
  });
  const unified = await request(
    "/semesters/" + semester + "/calendar?start=2027-01-20&end=2027-03-02",
  );
  expect(unified.status).toBe(200);
  const feed = await unified.json();
  expect(feed.events.map((e: { id: string }) => e.id).sort()).toEqual(
    events.map((e: { id: string }) => e.id).sort(),
  );
  expect(feed.events.find((e: { id: string }) => e.id === exam)).toMatchObject({
    starts_on: "2027-02-03",
    exam_date_confirmed_by: alice,
  });
  const repeated = await revise(source, revisedBytes);
  expect(repeated.status).toBe(200);
  const again = await repeated.json();
  expect(again.repeated).toBe(true);
  expect(again.batch.id).toBe(d.context.batch.id);
  expect(
    await (await request("/semesters/" + semester + "/sources")).json(),
  ).toHaveLength(2);
  const history = await request("/semesters/" + semester + "/event-history");
  expect(history.status).toBe(200);
  expect(
    (await history.json()).some(
      (h: { batch_id: string }) => h.batch_id === d.context.batch.id,
    ),
  ).toBe(true);
}, 30000);
test("manual corrections survive new proposals; forged reviewers and foreign access are denied", async () => {
  const { source, semester } = await original(
      2,
      "Holiday 2027-01-26",
      "My holiday",
    ),
    d = await compared(source, "Holiday 2027-01-26\nOrientation 2027-02-01");
  const body = choices(d);
  body.decisions[1].decision.action = "reject";
  expect(
    (await request("/reimports/" + d.context.batch.id, undefined, "GET", bob))
      .status,
  ).toBe(404);
  expect(
    (
      await request(
        "/reimports/" + d.context.batch.id + "/review",
        body,
        "POST",
        bob,
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await request("/reimports/" + d.context.batch.id + "/review", {
        ...body,
        reviewed_by: bob,
      })
    ).status,
  ).toBe(400);
  const forged = structuredClone(body);
  Object.assign(forged.decisions[0].decision.draft!, {
    officially_verified: true,
  });
  expect(
    (await request("/reimports/" + d.context.batch.id + "/review", forged))
      .status,
  ).toBe(400);
  expect(
    (await request("/reimports/" + d.context.batch.id + "/review", body))
      .status,
  ).toBe(200);
  expect(
    (await (await request("/semesters/" + semester + "/events")).json())
      .events[0].title,
  ).toBe("My holiday");
  expect(
    (
      await request("/extractions/" + d.context.run!.id + "/review", {
        run_revision: d.context.run!.revision,
        operation_id: randomUUID(),
        decisions: [],
      })
    ).status,
  ).toBe(400);
}, 30000);
test("concurrent revised uploads reserve one active comparison and preserve the accepted calendar", async () => {
  const { source, semester } = await original(3),
    a = await pdf("Holiday 2027-01-27"),
    b = await pdf("Holiday 2027-01-28");
  const responses = await Promise.all([revise(source, a), revise(source, b)]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    (await (await request("/semesters/" + semester + "/events")).json())
      .events[0].starts_on,
  ).toBe("2027-01-26");
  const catalog = await (
    await request("/semesters/" + semester + "/reimports")
  ).json();
  expect(catalog.batches).toHaveLength(1);
  const malformed = await revise(source, new TextEncoder().encode("not a PDF"));
  expect(malformed.status).toBe(422);
}, 30000);
test("failed and partial extraction preserves the previous calendar and can be retried explicitly", async () => {
  const { source, semester } = await original(
    4,
    "MSE 2027-02-02\nHoliday 2027-01-26",
  );
  const uploaded = await revise(source, await pdf("MSE 2027-02-03")),
    saved = await uploaded.json();
  mode = "failed";
  const failure = await extracted(saved.batch.id, saved.batch.revision);
  expect(failure.context.batch.status).toBe("failed");
  expect(failure.context.batch.errors).toEqual(["provider_failed"]);
  mode = "partial";
  const partial = await extracted(
    saved.batch.id,
    failure.context.batch.revision,
  );
  expect(partial.context.batch.status).toBe("ready");
  expect(partial.context.run.status).toBe("partial");
  const comparison = await request(
    "/reimports/" + saved.batch.id + "/compare",
    { revision: partial.context.batch.revision, rebuild: false },
  );
  expect(comparison.status).toBe(200);
  const d = reimportDetailSchema.parse(await comparison.json());
  expect(
    d.changes.some((c) => c.flags.includes("absence_in_partial_extraction")),
  ).toBe(true);
  const body = choices(d);
  expect(
    (await request("/reimports/" + saved.batch.id + "/review", body)).status,
  ).toBe(422);
  expect(
    (await (await request("/semesters/" + semester + "/events")).json()).events,
  ).toHaveLength(2);
}, 30000);
test("source deletion cancels an in-flight revised extraction and rejects late review", async () => {
  const { source, semester } = await original(5),
    saved = await (
      await revise(source, await pdf("Holiday 2027-01-27"))
    ).json();
  mode = "waiting";
  const started = await request(
    "/reimports/" + saved.batch.id + "/extract",
    { revision: saved.batch.revision },
    "POST",
    alice,
    { "Idempotency-Key": randomUUID() },
  );
  expect(started.status).toBe(200);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const deletion = await request(
    "/sources/" + saved.source.id,
    { revision: saved.source.revision, keep_imported_classes: true },
    "DELETE",
  );
  expect(deletion.status, await deletion.clone().text()).toBe(200);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const d = await wait("/reimports/" + saved.batch.id, "batch");
  expect(d.context.batch.status).toBe("cancelled");
  expect(d.changes).toEqual([]);
  expect(d.context.run.pages).toEqual([]);
  expect(
    (await (await request("/semesters/" + semester + "/events")).json())
      .events[0].starts_on,
  ).toBe("2027-01-26");
}, 30000);
