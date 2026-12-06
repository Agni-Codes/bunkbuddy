import { beforeAll, afterAll, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  startTimetableBackend,
  alice,
  bob,
} from "../../../../e2e/support/timetable-backend";
import type { ExtractionProvider } from "./provider";
import { IsolatedLocalProvider } from "./isolated";
type Backend = Awaited<ReturnType<typeof startTimetableBackend>>;
let backend: Backend,
  semester: string,
  pdf: Uint8Array,
  mode = "real";
const local = new IsolatedLocalProvider(20000);
const provider: ExtractionProvider = {
  id: "integration-test-local",
  version: "1",
  render: (input, page) => local.render(input, page),
  async extract(input, progress, signal) {
    if (mode === "throw")
      throw new Error("Synthetic failure with private text never returned");
    if (mode === "wait")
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
    if (mode === "partial")
      return {
        pages: [
          { page: 1, text: "MSE 03/04/2027", method: "ocr", confidence: 0.5 },
        ],
        errors: ["page_extraction_failed"],
      };
    return local.extract(input, progress, signal);
  },
};
beforeAll(async () => {
  backend = await startTimetableBackend(provider);
  semester = (await backend.setup(8)).semester;
  const d = await PDFDocument.create(),
    font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([800, 400]);
  p.drawText("Holiday 2027-01-26", { font, size: 22, x: 30, y: 330 });
  p.drawText("MSE 2027-02-02", { font, size: 22, x: 30, y: 280 });
  pdf = await d.save();
}, 30000);
afterAll(async () => {
  await backend?.close();
});
async function req(
  path: string,
  body?: unknown,
  who = alice,
  method = body ? "POST" : "GET",
  headers: Record<string, string> = {},
) {
  return fetch(backend.academicUrl + "/v1" + path, {
    method,
    headers: {
      Authorization: "Bearer " + backend.token(who),
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
async function upload() {
  const form = new FormData();
  form.append(
    "file",
    new Blob([Uint8Array.from(pdf)], { type: "application/pdf" }),
    "synthetic-review.pdf",
  );
  const r = await fetch(
    backend.academicUrl + "/v1/semesters/" + semester + "/sources",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + backend.token(alice),
        "Idempotency-Key": randomUUID(),
      },
      body: form,
    },
  );
  expect(r.status).toBe(200);
  return r.json();
}
async function start(s: { id: string; revision: number }) {
  const r = await req(
    "/sources/" + s.id + "/extractions",
    { revision: s.revision },
    alice,
    "POST",
    { "Idempotency-Key": randomUUID() },
  );
  expect(r.status, await r.clone().text()).toBe(202);
  return r.json();
}
async function done(id: string) {
  let d;
  for (let i = 0; i < 150; i++) {
    d = await (await req("/extractions/" + id)).json();
    if (d.run.status !== "running") return d;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Test extraction did not finish");
}
function choices(d: { candidates: Record<string, unknown>[] }) {
  return d.candidates.map((c) => ({
    candidate_id: c.id,
    expected_revision: c.revision,
    action: "accept",
    draft: c.draft,
    evidence_reviewed: true,
    exam_date_confirmed: false,
    distinct_confirmed: false,
    target_event_id: null,
    expected_event_revision: null,
  }));
}
test("authenticated extraction, private page rendering, atomic review and retention work through HTTP", async () => {
  mode = "real";
  const source = await upload(),
    run = await start(source);
  expect(run).not.toHaveProperty("worker_nonce");
  const d = await done(run.id);
  expect(d.run.status).toBe("completed");
  expect(d.candidates).toHaveLength(2);
  const page = await req("/sources/" + source.id + "/pages/1");
  expect(page.status, await page.clone().text()).toBe(200);
  expect(page.headers.get("content-type")).toContain("image/png");
  expect(page.headers.get("cache-control")).toContain("no-store");
  expect((await req("/sources/" + source.id + "/pages/41")).status).toBe(400);
  for (const path of [
    "/sources/" + source.id + "/pages/1",
    "/extractions/" + run.id,
    "/sources/" + source.id + "/deletion-plan",
  ])
    expect((await req(path, undefined, bob)).status).toBe(404);
  expect(
    (
      await (
        await req("/semesters/" + semester + "/events", undefined, bob)
      ).json()
    ).events,
  ).toEqual([]);
  const decisions = choices(d),
    body = {
      run_revision: d.run.revision,
      operation_id: randomUUID(),
      decisions,
    };
  expect((await req("/extractions/" + run.id + "/review", body)).status).toBe(
    422,
  );
  expect(
    (await (await req("/semesters/" + semester + "/events")).json()).events,
  ).toEqual([]);
  decisions.forEach((c) => (c.exam_date_confirmed = true));
  const forged = await req("/extractions/" + run.id + "/review", {
    ...body,
    reviewed_by: bob,
  });
  expect(forged.status).toBe(400);
  const accepted = await req("/extractions/" + run.id + "/review", body);
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  expect(await accepted.json()).toMatchObject({ accepted: 2 });
  expect((await req("/extractions/" + run.id + "/review", body)).status).toBe(
    200,
  );
  expect(
    (
      await req("/extractions/" + run.id + "/review", {
        ...body,
        operation_id: randomUUID(),
      })
    ).status,
  ).toBe(409);
  const events = await (await req("/semesters/" + semester + "/events")).json();
  expect(events.events).toHaveLength(2);
  expect(events.events[1]).toMatchObject({
    officially_verified: false,
    exam_date_confirmed_by: alice,
  });
  const plan = await (
    await req("/sources/" + source.id + "/deletion-plan")
  ).json();
  expect(
    (
      await req(
        "/sources/" + source.id,
        { revision: source.revision, keep_imported_classes: true },
        alice,
        "DELETE",
      )
    ).status,
  ).toBe(409);
  const removed = await req(
    "/sources/" + source.id,
    {
      revision: plan.source_revision,
      keep_imported_classes: true,
      event_action: "keep",
      event_revisions: plan.events.map(
        (e: { id: string; revision: number }) => ({
          id: e.id,
          revision: e.revision,
        }),
      ),
      delete_shared_confirmed: false,
    },
    alice,
    "DELETE",
  );
  expect(removed.status, await removed.clone().text()).toBe(200);
  const retained = await (
    await req("/semesters/" + semester + "/events")
  ).json();
  expect(retained.events).toHaveLength(2);
  expect(
    retained.evidence.every(
      (e: { source_deleted: boolean; quote: null }) =>
        e.source_deleted && e.quote === null,
    ),
  ).toBe(true);
  const erased = await done(run.id);
  expect(erased.run.pages).toEqual([]);
  expect(
    erased.candidates.every((c: { draft: unknown }) => c.draft === null),
  ).toBe(true);
}, 30000);
test("partial output retains ambiguity and a provider failure never leaks errors or publishes", async () => {
  mode = "partial";
  const p = await done((await start(await upload())).id);
  expect(p.run.status).toBe("partial");
  expect(p.candidates[0].draft.starts_on).toBeNull();
  expect(p.candidates[0].uncertainty).toContain("ambiguous_numeric_date");
  mode = "throw";
  const failed = await done((await start(await upload())).id);
  expect(failed.run.status).toBe("failed");
  expect(failed.run.errors).toEqual(["provider_failed"]);
  expect(failed.candidates).toEqual([]);
});
test("deleting a source during processing cancels its lease and late provider output stays erased", async () => {
  mode = "wait";
  const s = await upload(),
    run = await start(s);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const busy = await req(
    "/sources/" + s.id + "/extractions",
    { revision: s.revision },
    alice,
    "POST",
    { "Idempotency-Key": randomUUID() },
  );
  expect(busy.status).toBe(503);
  const deleted = await req(
    "/sources/" + s.id,
    { revision: s.revision, keep_imported_classes: true },
    alice,
    "DELETE",
  );
  expect(deleted.status, await deleted.clone().text()).toBe(200);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const d = await done(run.id);
  expect(d.run.status).toBe("cancelled");
  expect(d.candidates).toEqual([]);
  expect(d.run.pages).toEqual([]);
});
