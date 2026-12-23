import { randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { URL } from "node:url";
import { LIMIT_FAILURE } from "./security.mjs";

// Reserve the exact object before sending bytes. A lost response must not
// prevent reconciliation via the API in the runner's finally block.
function reserveUpload(ctx, id, extension, limitProbe = false) {
  ctx.track("academic_sources", id);
  ctx.sources.set(id, { id, semester_id: ctx.scope.semester });
  return ctx.security.reserve({
    kind: "source",
    bucket: "academic-sources",
    path: ctx.users.A.id + "/" + id + "/original." + extension,
    sourceId: id,
    operation: "INSERT",
    expected: !limitProbe,
    limitProbe,
  });
}

function releaseUnused(ctx, id, attempt) {
  ctx.sources.delete(id);
  ctx.created.get("academic_sources")?.delete(id);
  ctx.security.resolved(attempt);
}

function send(ctx, id, { path, filename, bytes, mime, headers }) {
  const form = new globalThis.FormData();
  form.append(
    "file",
    new globalThis.Blob([bytes], { type: mime }),
    ctx.prefix + "-" + filename,
  );
  return ctx.api(path, {
    method: "POST",
    headers: { ...headers, "Idempotency-Key": id },
    body: form,
  });
}

export async function uploadFile(ctx, file) {
  const id = randomUUID();
  const attempt = reserveUpload(ctx, id, file.extension);
  const response = await send(ctx, id, file);
  const result = response.data;
  ctx.assert(response.ok && result, "Synthetic fixture upload failed.");
  if (file.extension === "csv") {
    ctx.assert(result.batch?.id === id, "CSV preview identity mismatch.");
    ctx.track("timetable_import_batches", id);
    return result;
  }
  const source = result.source ?? result;
  if (
    file.repeatSourceId &&
    result.repeated === true &&
    source.id === file.repeatSourceId &&
    ctx.sources.has(source.id)
  ) {
    releaseUnused(ctx, id, attempt);
  } else {
    ctx.assert(source.id === id, "Calendar upload identity mismatch.");
    ctx.sources.set(id, source);
  }
  ctx.assert(source.status === "ready", "Calendar upload did not reach Ready");
  return result;
}

export const denied = (response) =>
  [401, 403, 404].includes(response.status) ||
  (response.status === 400 &&
    ["401", "403", "404"].includes(String(response.data?.statusCode)));

function download(ctx, path, user) {
  return ctx.request(
    "supabase",
    "/storage/v1/object/authenticated/academic-sources/" +
      path.split("/").map(encodeURIComponent).join("/"),
    { user },
  );
}

export async function checkLiveObject(ctx, source) {
  const result = await download(ctx, source.object_key, "A");
  ctx.assert(
    source.status === "ready" &&
      result.ok &&
      !result.bodyError &&
      result.bytes.length > 0 &&
      result.bytes.length === source.size_bytes,
    "Owner could not download the live object before deletion.",
  );
}

export async function checkDeletedObject(ctx, source, both) {
  const checks = await Promise.allSettled(
    (both ? ["A", "B"] : ["A"]).map(async (user) => {
      const result = await download(ctx, source.object_key, user);
      if (both && result.ok) {
        const attempt = ctx.security.reserve({
          kind: "storage",
          bucket: "academic-sources",
          path: source.object_key,
          sourceId: source.id,
          operation: "DOWNLOAD",
        });
        ctx.security.allowed(attempt);
      }
      return denied(result);
    }),
  );
  ctx.assert(
    checks.every((check) => check.status === "fulfilled" && check.value),
    "Deleted source remains directly downloadable or denial could not be verified.",
  );
}

// Check all live supporting evidence, including records outside the primary
// source. Only a fully reconciled, run-owned set may authorize shared erasure.
export async function confirmEventScope(ctx, id, plan) {
  ctx.assert(plan.source_id === id, "Deletion plan source mismatch.");
  let shared = false;
  for (const event of plan.events) {
    ctx.assert(
      event.user_id === ctx.users.A.id &&
        event.semester_id === ctx.scope.semester &&
        event.title?.startsWith(ctx.prefix + "-"),
      "Refused deletion of an event outside this synthetic run.",
    );
    const response = await ctx.rest("event_evidence", {
      query: {
        event_id: "eq." + event.id,
        source_deleted: "eq.false",
        select: "source_id,user_id,semester_id,event_id,source_deleted",
      },
    });
    const evidence = response.data;
    ctx.assert(
      response.ok &&
        Array.isArray(evidence) &&
        evidence.every(
          (row) =>
            row.user_id === ctx.users.A.id &&
            row.semester_id === ctx.scope.semester &&
            row.event_id === event.id &&
            row.source_deleted === false &&
            ctx.sources.has(row.source_id) &&
            ctx.created.get("academic_sources")?.has(row.source_id),
        ),
      "Untracked event evidence. Shared deletion refused.",
    );
    const sources = new Set(evidence.map((row) => row.source_id));
    ctx.assert(
      sources.has(id) && sources.size === event.supporting_sources,
      "Incomplete supporting evidence. Shared deletion refused.",
    );
    // Recover an event after an interrupted review response using the same
    // prefix, owner, semester and complete source proof as normal cleanup.
    ctx.track("academic_events", event.id);
    if (sources.size > 1) shared = true;
  }
  return shared;
}

async function oversizedPdf() {
  const original = await readFile(
    new URL("./fixtures/acceptance-calendar-text.pdf", import.meta.url),
  );
  // Preserve the original xref offsets and EOF marker. Only add whitespace
  // before the final startxref directive, one byte beyond the decimal MB cap.
  const split = original.lastIndexOf("startxref");
  if (split < 0) throw new Error("Invalid synthetic PDF");
  return Buffer.concat([
    original.subarray(0, split),
    Buffer.alloc(15_000_001 - original.length, 32),
    original.subarray(split),
  ]);
}

export async function checkLimit(ctx, oversized) {
  const id = randomUUID();
  const file = oversized
    ? {
        filename: "oversized.pdf",
        bytes: await oversizedPdf(),
        mime: "application/pdf",
        extension: "pdf",
      }
    : {
        filename: "unsupported.txt",
        bytes: Buffer.from(ctx.prefix + " synthetic text"),
        mime: "text/plain",
        extension: "txt",
      };
  const attempt = reserveUpload(ctx, id, file.extension, true);
  const result = await send(ctx, id, {
    ...file,
    path: "/v1/semesters/" + ctx.scope.semester + "/sources",
  });
  if (result.ok) ctx.security.allowed(attempt);
  const metadata = await ctx.rest("academic_sources", {
    query: { id: "eq." + id, select: "id" },
  });
  if (metadata.ok && Array.isArray(metadata.data) && metadata.data.length)
    ctx.security.allowed(attempt);
  const object = await download(ctx, attempt.resource.path, "A");
  if (object.ok) ctx.security.allowed(attempt);
  const listing = await ctx.request(
    "supabase",
    "/storage/v1/object/list/academic-sources",
    {
      method: "POST",
      body: { prefix: ctx.users.A.id + "/" + id, limit: 1, offset: 0 },
    },
  );
  if (listing.ok && Array.isArray(listing.data) && listing.data.length)
    ctx.security.allowed(attempt);
  ctx.assert(!attempt.allowed, LIMIT_FAILURE);
  ctx.assert(
    metadata.ok &&
      Array.isArray(metadata.data) &&
      metadata.data.length === 0 &&
      denied(object) &&
      listing.ok &&
      Array.isArray(listing.data) &&
      listing.data.length === 0,
    "Could not verify absence of upload metadata and visible objects.",
  );
  ctx.assert(
    oversized
      ? result.status === 413 && result.data?.error === "file_too_large"
      : result.status === 422 && result.data?.error === "invalid_document",
    "API did not return the expected file validation error.",
  );
  releaseUnused(ctx, id, attempt);
}
