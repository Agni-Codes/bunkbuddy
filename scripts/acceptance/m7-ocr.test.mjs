import assert from "node:assert/strict";
import { test } from "node:test";
import { checkOcr } from "./m7-ocr.mjs";
import { Inconclusive, SafeError } from "./safety.mjs";

function candidate(category, starts_on, ends_on_exclusive) {
  return {
    draft: {
      title: "untrusted OCR text",
      category,
      starts_on,
      ends_on_exclusive,
    },
  };
}
const holiday = candidate("holiday", "2028-02-07", "2028-02-08");
const exam = candidate("exam", "2028-02-09", "2028-02-10");
const semester = candidate("semester_start", "2028-02-10", "2028-02-11");

function mockOcr(candidates, status = "completed", method = "ocr") {
  const tracked = new Map();
  return checkOcr({
    prefix: "acceptance-mock",
    scope: { semester: "term" },
    users: { A: { id: "owner" } },
    sources: new Map(),
    security: {
      reserve(entry) {
        assert.equal(entry.bucket, "academic-sources");
        assert.equal(
          entry.path,
          `owner/${tracked.get("academic_sources")}/original.png`,
        );
      },
    },
    track(table, id) {
      tracked.set(table, id);
    },
    assert(condition, reason) {
      if (!condition) throw new SafeError(reason);
    },
    async api(path, options = {}) {
      const source = tracked.get("academic_sources");
      const run = tracked.get("extraction_runs");
      if (path === "/v1/semesters/term/sources") {
        assert.equal(options.method, "POST");
        assert.equal(options.headers["Idempotency-Key"], source);
        const image = options.body.get("file");
        assert.equal(image.name, "acceptance-mock-acceptance-calendar-ocr.png");
        assert.equal(image.type, "image/png");
        assert.deepEqual(
          [...new Uint8Array(await image.slice(0, 4).arrayBuffer())],
          [137, 80, 78, 71],
        );
        return { ok: true, data: { id: source, status: "ready", revision: 1 } };
      }
      if (path === `/v1/sources/${source}/extractions`) {
        assert.equal(options.method, "POST");
        assert.equal(options.headers["Idempotency-Key"], run);
        assert.deepEqual(options.body, { revision: 1 });
        return { ok: true, data: { id: run } };
      }
      assert.equal(path, `/v1/extractions/${run}`);
      const scope = {
        source_id: source,
        user_id: "owner",
        semester_id: "term",
      };
      return {
        ok: true,
        data: {
          run: { ...scope, id: run, status, pages: [{ method }] },
          candidates: Array.isArray(candidates)
            ? candidates.map((c) => ({ ...scope, run_id: run, method, ...c }))
            : candidates,
        },
      };
    },
  });
}

test("M7 OCR uploads the PNG, reads extraction and reports only a numeric match summary", async () => {
  assert.equal(
    await mockOcr([semester, {}, exam, holiday, exam]),
    "OCR matches 3/3 (100.0%), threshold 80%",
  );
});

test("M7 OCR duplicate and missing candidates cannot raise recall above the threshold", async () => {
  await assert.rejects(
    mockOcr([holiday, exam, exam]),
    (error) =>
      error instanceof Inconclusive &&
      error.message === "OCR matches 2/3 (66.7%), threshold 80%",
  );
});

test("M7 OCR malformed, unrelated and wrong-range candidates yield inconclusive without leaking text", async () => {
  await assert.rejects(
    mockOcr([
      null,
      { draft: null },
      candidate("holiday", "2028-02-07", null),
      candidate("other", "2028-02-09", "2028-02-10"),
      candidate("semester_start", "2028-02-11", "2028-02-12"),
    ]),
    (error) =>
      error instanceof Inconclusive &&
      error.message === "OCR matches 0/3 (0.0%), threshold 80%",
  );
});

test("M7 OCR missing, malformed, empty or failed extraction is a hard failure", async () => {
  for (const [candidates, status] of [
    [undefined, "completed"],
    ["untrusted OCR text", "completed"],
    [[], "completed"],
    [[exam], "failed"],
    [[exam], "partial"],
  ])
    await assert.rejects(
      mockOcr(candidates, status),
      (error) => error.constructor === SafeError,
    );
});

test("M7 OCR rejects a wrong provider method or a candidate from a different source", async () => {
  await assert.rejects(
    mockOcr([holiday, exam, semester], "completed", "pdf_text"),
    SafeError,
  );
  await assert.rejects(
    mockOcr([holiday, exam, { ...semester, source_id: "other" }]),
    SafeError,
  );
});
