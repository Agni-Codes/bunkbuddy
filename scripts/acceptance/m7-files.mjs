import { randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";
import { URL } from "node:url";
import { LIMIT_FAILURE } from "./security.mjs";
import { SafeError } from "./safety.mjs";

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

function download(ctx, path, user, reportCache = false) {
  return ctx.request(
    "supabase",
    "/storage/v1/object/authenticated/academic-sources/" +
      path.split("/").map(encodeURIComponent).join("/"),
    { user, reportCache },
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

// A failed parent check consumes these results once, without generating an
// additional generic write failure or counting diagnostic retries as incidents.
export class DeletedObjectFailure extends SafeError {
  constructor(failures) {
    super("Deleted object access verification failed.");
    this.failures = failures;
  }
}

const timer = { now: () => performance.now(), wait: setTimeout };

async function probe(ctx, account, clock) {
  let response;
  try {
    response = await account.download();
  } catch {
    // Absence of an HTTP response must never establish denial.
  }
  const now = clock.now();
  account.start ??= now;
  const elapsed = Math.round((now - account.start) / 1000);
  const status = response?.status ?? "unavailable";
  const bytes = response?.unreadable
    ? "unknown"
    : (response?.bytes?.byteLength ?? "unknown");
  account.last = response?.ok
    ? "readable"
    : response && account.denied(response)
      ? "denied"
      : "unknown";
  if (account.last === "denied") account.firstDenied ??= elapsed;
  if (account.last === "readable") {
    if (account.firstDenied !== undefined) account.reappeared = true;
    account.exposed = true;
  }
  ctx.write(
    "Storage | " +
      account.label +
      " | +" +
      elapsed +
      "s | HTTP " +
      status +
      " | bytes " +
      bytes +
      " | " +
      (response?.cache ?? "cache headers unavailable") +
      " | " +
      account.last,
  );
}

function classify(account) {
  if (!account.exposed && account.last === "denied") return null;
  let reason;
  if (!account.exposed) reason = "Deleted object denial could not be verified.";
  else if (account.reappeared)
    reason =
      "SECURITY: deleted object readable again after a denial (intermittent)";
  else if (account.last === "unknown")
    reason = "SECURITY: deleted object was readable, final denial unverified";
  else if (account.last === "readable")
    reason = "SECURITY: deleted object still readable (persistent)";
  else
    reason =
      "DELETED OBJECT SERVED UNTIL " +
      account.firstDenied +
      "s (propagation or cache)";
  return (
    account.label +
    " | " +
    reason +
    (account.user === "B" && account.exposed
      ? " | CRITICAL: another account could read it"
      : "")
  );
}

async function verifyDownloads(ctx, accounts, clock) {
  // Check both accounts immediately before any wait so B's initial visibility
  // cannot be masked by waiting for an owner response to expire.
  for (const account of accounts) await probe(ctx, account, clock);
  for (const seconds of [5, 30, 60]) {
    for (const account of accounts) {
      if (!account.exposed) continue;
      const remaining = account.start + seconds * 1000 - clock.now();
      if (remaining > 0) await clock.wait(remaining);
      await probe(ctx, account, clock);
    }
  }
  const failures = accounts.map(classify).filter(Boolean);
  if (failures.length) throw new DeletedObjectFailure(failures);
}

export async function checkDeletedObject(ctx, source, both, clock = timer) {
  if (!both) {
    ctx.assert(
      denied(await download(ctx, source.object_key, "A")),
      "Deleted source remains directly downloadable or denial could not be verified.",
    );
    return;
  }
  const accounts = ["A", "B"].map((user) => ({
    user,
    label: "Account " + user + " | source " + source.id,
    download: () => download(ctx, source.object_key, user, true),
    denied,
  }));
  await verifyDownloads(ctx, accounts, clock);
}

export async function checkRetiredCsvApi(ctx, source, clock = timer) {
  await verifyDownloads(
    ctx,
    [
      {
        user: "A",
        label: "Account A | CSV API | source " + source.id,
        download: () =>
          ctx.api("/v1/sources/" + source.id + "/file", { reportCache: true }),
        denied: (response) => [404, 409].includes(response.status),
      },
    ],
    clock,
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
