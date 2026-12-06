import { createAcademicApi } from "./app";
import { createBackend } from "./backend";
import { cleanupSources } from "./cleanup";
import { beforeAll, afterAll, expect, test } from "vitest";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { PDFDocument, PDFName } from "pdf-lib";
import { MAX_SOURCE_BYTES } from "@bunkbuddy/shared";
import { validateSize } from "./files";
import {
  startTimetableBackend,
  alice,
  bob,
} from "../../../e2e/support/timetable-backend";
type Backend = Awaited<ReturnType<typeof startTimetableBackend>>;
let backend: Backend,
  scope: Awaited<ReturnType<Backend["setup"]>>,
  pdf: Uint8Array,
  png: Buffer,
  jpg: Buffer;
beforeAll(async () => {
  backend = await startTimetableBackend();
  scope = await backend.setup(9);
  const doc = await PDFDocument.create();
  doc.addPage([100, 100]);
  pdf = await doc.save();
  png = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "#eeeeee" },
  })
    .png()
    .toBuffer();
  jpg = await sharp(png).jpeg().toBuffer();
}, 30000);
afterAll(async () => {
  await backend?.close();
});
async function request(path: string, init: RequestInit = {}, who = alice) {
  return fetch(backend.academicUrl + path, {
    ...init,
    headers: { ...init.headers, Authorization: "Bearer " + backend.token(who) },
  });
}
async function upload(
  path: string,
  content: Uint8Array,
  name: string,
  mime: string,
  id = randomUUID(),
) {
  const form = new FormData();
  form.append(
    "file",
    new Blob([Uint8Array.from(content)], { type: mime }),
    name,
  );
  return request(path, {
    method: "POST",
    headers: { "Idempotency-Key": id },
    body: form,
  });
}
const sourcePath = () => "/v1/semesters/" + scope.semester + "/sources";
const csvHeader =
  "schema_version,subject,weekday,start_time,end_time,academic_section,attendance_units";
async function stage(text: string) {
  return upload(
    "/v1/timetables/" + scope.version + "/imports",
    new TextEncoder().encode(text),
    "timetable.csv",
    "text/csv",
  );
}
async function commit(
  batch: { id: string; revision: number },
  choices: unknown[],
  extra: Record<string, unknown> = {},
) {
  return request("/v1/imports/" + batch.id + "/commit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: batch.revision, choices, ...extra }),
  });
}
test("server accepts four allowed document extensions after decoding actual content", async () => {
  for (const [content, name, mime] of [
    [pdf, "calendar.pdf", "application/pdf"],
    [png, "calendar.png", "image/png"],
    [jpg, "calendar.jpg", "image/jpeg"],
    [jpg, "calendar.JPEG", "image/jpeg"],
  ] as const) {
    const response = await upload(sourcePath(), content, name, mime);
    expect(response.status, await response.clone().text()).toBe(200);
    const source = await response.json();
    expect(source).toMatchObject({
      user_id: alice,
      semester_id: scope.semester,
      status: "ready",
      verification_status: "unverified",
      revision: 2,
    });
    expect(source.object_key).toMatch(new RegExp("^" + alice + "/"));
    expect(source).not.toHaveProperty("public_url");
  }
});
test("type spoofing, corrupt content, encrypted PDFs and over-limit files are rejected on the server", async () => {
  const bad = await upload(sourcePath(), png, "fake.pdf", "application/pdf");
  expect(bad.status).toBe(422);
  expect(
    (
      await upload(
        sourcePath(),
        new TextEncoder().encode("<svg/>"),
        "fake.png",
        "image/png",
      )
    ).status,
  ).toBe(422);
  expect((await upload(sourcePath(), jpg, "x.jpg", "image/png")).status).toBe(
    422,
  );
  expect(
    (
      await upload(
        sourcePath(),
        png.subarray(0, 30),
        "truncated.png",
        "image/png",
      )
    ).status,
  ).toBe(422);
  const tooBig = new Uint8Array(MAX_SOURCE_BYTES + 1);
  expect(
    (await upload(sourcePath(), tooBig, "large.pdf", "application/pdf")).status,
  ).toBe(413);
  expect(() => validateSize(new Uint8Array(MAX_SOURCE_BYTES))).not.toThrow();
  expect(() => validateSize(tooBig)).toThrow();
});
test("the exact 15,000,000-byte multipart file boundary is accepted without subtracting envelope overhead", async () => {
  const padded = new Uint8Array(MAX_SOURCE_BYTES);
  padded.fill(32);
  padded.set(pdf);
  padded.set(new TextEncoder().encode("\n%%EOF"), padded.length - 6);
  const response = await upload(
    sourcePath(),
    padded,
    "boundary.pdf",
    "application/pdf",
  );
  expect(response.status, await response.clone().text()).toBe(200);
});
test("private originals require ownership; direct storage reads and uploads obey RLS", async () => {
  const response = await upload(sourcePath(), png, "private.png", "image/png"),
    source = await response.json();
  const file = await request("/v1/sources/" + source.id + "/file");
  expect(file.status).toBe(200);
  expect(file.headers.get("cache-control")).toContain("no-store");
  expect(Buffer.from(await file.arrayBuffer())).toEqual(png);
  expect(
    (await request("/v1/sources/" + source.id + "/file", {}, bob)).status,
  ).toBe(404);
  const direct = await fetch(
    backend.storageUrl +
      "/storage/v1/object/academic-sources/" +
      source.object_key,
    { headers: { Authorization: "Bearer " + backend.token(bob) } },
  );
  expect(direct.status).toBe(404);
  const bypass = await fetch(
    backend.storageUrl +
      "/storage/v1/object/academic-sources/" +
      bob +
      "/unvalidated.png",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + backend.token(bob),
        "Content-Type": "image/png",
      },
      body: Uint8Array.from(png),
    },
  );
  expect(bypass.ok).toBe(false);
  const publicFile = await fetch(
    backend.storageUrl +
      "/storage/v1/object/public/academic-sources/" +
      source.object_key,
  );
  expect(publicFile.ok).toBe(false);
});
test("cleanup failures hide files and can be retried without deleting timetable data", async () => {
  const source = await (
    await upload(sourcePath(), png, "delete.png", "image/png")
  ).json();
  backend.failCleanup(true);
  const remove = (revision: number) =>
    request("/v1/sources/" + source.id, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, keep_imported_classes: true }),
    });
  expect((await remove(source.revision)).status).toBe(503);
  expect((await request("/v1/sources/" + source.id + "/file")).status).toBe(
    409,
  );
  backend.failCleanup(false);
  const sources = await (await request(sourcePath())).json(),
    current = sources.find((s: { id: string }) => s.id === source.id);
  expect(current.status).toBe("cleanup_failed");
  expect((await remove(current.revision)).status).toBe(200);
  const final = await (await request(sourcePath())).json();
  expect(final.find((s: { id: string }) => s.id === source.id)).toMatchObject({
    status: "deleted",
    original_filename: null,
    sha256: null,
  });
});
test("authentication, ownership and deletion confirmation cannot be forged", async () => {
  expect((await fetch(backend.academicUrl + sourcePath())).status).toBe(401);
  const bad = await request(
    "/v1/semesters/" + scope.semester + "/sources",
    { method: "POST" },
    bob,
  );
  expect(bad.ok).toBe(false);
  const source = await (
    await upload(sourcePath(), png, "protected.png", "image/png")
  ).json();
  const forbidden = await request("/v1/sources/" + source.id, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: source.revision,
      keep_imported_classes: false,
      user_id: alice,
    }),
  });
  expect(forbidden.status).toBe(400);
  const other = await request(
    "/v1/sources/" + source.id,
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        revision: source.revision,
        keep_imported_classes: true,
      }),
    },
    bob,
  );
  expect(other.status).toBe(404);
  const cors = await request(sourcePath(), {
    headers: { Origin: "https://untrusted.example" },
  });
  expect(cors.headers.get("access-control-allow-origin")).toBeNull();
});
test("CSV previews expose row errors; only selected valid rows commit; duplicate re-import cannot Add", async () => {
  const response = await stage(
    csvHeader + "\n1,API class,1,08:00,09:00,A,1\n1,Invalid,9,10:00,11:00,A,0",
  );
  expect(response.status, await response.clone().text()).toBe(200);
  const preview = await response.json();
  expect(preview.rows[0].errors).toEqual([]);
  expect(preview.rows[1].errors.length).toBeGreaterThan(0);
  const choices = [
      { row_number: 1, action: "add" },
      { row_number: 2, action: "skip" },
    ],
    result = await commit(preview.batch, choices);
  expect(result.status, await result.clone().text()).toBe(200);
  expect((await result.json()).summary).toEqual({
    added: 1,
    updated: 0,
    skipped: 1,
  });
  expect((await commit(preview.batch, choices)).status).toBe(200);
  const again = await (
    await stage(csvHeader + "\n1,API class,1,08:00,09:00,A,1")
  ).json();
  expect(again.rows[0].match_id).toBeTruthy();
  expect(
    (await commit(again.batch, [{ row_number: 1, action: "add" }])).status,
  ).toBe(409);
  const exported = await request("/v1/timetables/" + scope.version + "/export");
  expect(await exported.text()).toContain("'API class");
});
test("CSV malformed input, duplicate rows and scope mismatches preserve existing timetable", async () => {
  expect((await stage(csvHeader + '\n1,"unterminated')).status).toBe(422);
  const duplicate = await (
    await stage(csvHeader + "\n1,X,1,10:00,11:00,A,1\n1,X,1,10:00,11:00,A,1")
  ).json();
  expect(
    duplicate.rows.every((r: { errors: string[] }) =>
      r.errors.includes("Duplicate CSV row or repeated entry ID"),
    ),
  ).toBe(true);
  const mismatch = await (
    await stage(csvHeader + "\n1,X,1,10:00,11:00,B,1")
  ).json();
  expect(mismatch.rows[0].errors).toContain(
    "Academic section does not match the selected target",
  );
  const before = await (
    await request("/v1/timetables/" + scope.version + "/export")
  ).text();
  expect(
    (
      await commit(duplicate.batch, [
        { row_number: 1, action: "add" },
        { row_number: 2, action: "skip" },
      ])
    ).ok,
  ).toBe(false);
  expect(
    await (await request("/v1/timetables/" + scope.version + "/export")).text(),
  ).toBe(before);
});
test("stale CSV updates do not commit earlier rows in the same request", async () => {
  const preview = await (
      await stage(
        csvHeader +
          "\n1,New in batch,1,12:00,13:00,A,1\n1,API class,1,08:00,09:00,A,2",
      )
    ).json(),
    match = preview.rows[1];
  await backend.bumpEntry(match.match_id);
  const result = await commit(preview.batch, [
    { row_number: 1, action: "add" },
    {
      row_number: 2,
      action: "update",
      target_id: match.match_id,
      expected_revision: match.match_revision,
    },
  ]);
  expect(result.status).toBe(409);
  const csv = await (
    await request("/v1/timetables/" + scope.version + "/export")
  ).text();
  expect(csv).not.toContain("New in batch");
});

test("encryption-marked PDFs and unsupported extensions are rejected before storage", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([100, 100]);
  doc.context.trailerInfo.Encrypt = doc.context.register(
    doc.context.obj({ Filter: PDFName.of("Standard") }),
  );
  const encrypted = await doc.save();
  expect(
    (await upload(sourcePath(), encrypted, "encrypted.pdf", "application/pdf"))
      .status,
  ).toBe(422);
  expect(
    (await upload(sourcePath(), png, "not-a-document.svg", "image/svg+xml"))
      .status,
  ).toBe(422);
});
test("failed uploads remain recoverable; a lost finalize response never erases a saved original", async () => {
  backend.failUpload(true);
  expect(
    (await upload(sourcePath(), png, "failed.png", "image/png")).status,
  ).toBe(503);
  backend.failUpload(false);
  const list = await (await request(sourcePath())).json();
  expect(
    list.find(
      (s: { original_filename: string }) =>
        s.original_filename === "failed.png",
    ).status,
  ).toBe("failed");
  backend.loseFinalizeResponse();
  const id = randomUUID(),
    response = await upload(
      sourcePath(),
      png,
      "recovered.png",
      "image/png",
      id,
    );
  expect(response.status, await response.clone().text()).toBe(200);
  const source = await response.json();
  expect(source.status).toBe("ready");
  expect((await request("/v1/sources/" + source.id + "/file")).status).toBe(
    200,
  );
  expect(
    (await upload(sourcePath(), png, "recovered.png", "image/png", id)).status,
  ).toBe(200);
});
test("cleanup reconciliation scans only requested deletions and preserves ready originals", async () => {
  const result = await cleanupSources(
    createBackend(backend.storageUrl, "test-only-service-key"),
  );
  expect(result.failed).toBe(0);
  expect(result.cleaned).toBeGreaterThan(0);
  const list = await (await request(sourcePath())).json(),
    ready = list.find(
      (s: { original_filename: string }) =>
        s.original_filename === "recovered.png",
    );
  expect((await request("/v1/sources/" + ready.id + "/file")).status).toBe(200);
});

test("only two uploads can occupy processing slots; excess work gets a retryable response", async () => {
  const real = createBackend(backend.storageUrl, "test-only-service-key");
  let release!: () => void,
    started!: () => void,
    count = 0;
  const gate = new Promise<void>((resolve) => {
      release = resolve;
    }),
    ready = new Promise<void>((resolve) => {
      started = resolve;
    });
  const app = await createAcademicApi(
    {
      ...real,
      upload: async (...args) => {
        count++;
        if (count === 2) started();
        await gate;
        return real.upload(...args);
      },
    },
    [],
  );
  const url = await app.listen({ port: 0, host: "127.0.0.1" });
  const send = () => {
    const form = new FormData();
    form.append(
      "file",
      new Blob([Uint8Array.from(png)], { type: "image/png" }),
      "concurrent.png",
    );
    return fetch(url + sourcePath(), {
      method: "POST",
      headers: {
        Authorization: "Bearer " + backend.token(alice),
        "Idempotency-Key": randomUUID(),
      },
      body: form,
    });
  };
  try {
    const first = send(),
      second = send();
    await ready;
    const third = await send();
    expect(third.status).toBe(503);
    expect((await third.json()).error).toBe("upload_busy");
    release();
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
  } finally {
    release();
    await app.close();
  }
});
