import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import process from "node:process";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL, URL, URLSearchParams } from "node:url";
import { createRequest } from "./client.mjs";
import { Inconclusive, redact, SafeError } from "./safety.mjs";
import { comparisonName, runM7 } from "./m7.mjs";
import {
  DeletedObjectFailure,
  checkDeletedObject,
  checkLiveObject,
  checkRetiredCsvApi,
  confirmEventScope,
  denied,
  uploadFile,
} from "./m7-files.mjs";
import { loadConfig, parseArgs } from "./config.mjs";
import { authenticateAccounts } from "./auth.mjs";
import { createWriteAudit } from "./security.mjs";
import {
  prepareCoverage,
  runCoverage,
  cleanupCoverage,
  retainedCoverage,
  inspectCoverage,
} from "./coverage.mjs";

const fixture = new URL("./fixtures/acceptance-timetable.csv", import.meta.url);
const pause = () => setTimeout(250);

export async function runAcceptance(
  env,
  {
    fetchImpl = globalThis.fetch,
    write = (line) => process.stdout.write(line + "\n"),
    coverageSteps = {},
    deletionClock,
    m7 = false,
    authOnly = false,
    accountAOnly = false,
    existingAccounts = false,
    webEnvPath,
    readText,
  } = {},
) {
  // Configuration and fixture validation happen before the first network request.
  if (m7 && authOnly)
    throw new SafeError("--m7 requires full acceptance. Remove --auth-only.");
  const config = await loadConfig(
    env,
    { authOnly, accountAOnly, existingAccounts, webEnvPath },
    { readText },
  );
  const steps = {
    prepareCoverage,
    runCoverage,
    cleanupCoverage,
    retainedCoverage,
    inspectCoverage,
    runM7,
    ...coverageSteps,
  };
  let csv = "";
  if (!config.authOnly) {
    csv = await readFile(fixture, "utf8");
    if (!csv.length || Buffer.byteLength(csv) >= 100_000)
      throw new SafeError(
        "Acceptance CSV fixture is empty or exceeds its limit.",
      );
  }
  const sensitive = [
    config.anonKey,
    config.passwordA,
    config.passwordB,
    config.emailA,
    config.emailB,
  ];
  const emit = (line) => write(redact(line, sensitive));
  const users = {};
  const results = [];
  const checkedDeletions = new Set();
  const ctx = {
    config,
    users,
    write: emit,
    addSensitive(...values) {
      sensitive.push(
        ...values.filter((value) => typeof value === "string" && value.length),
      );
    },
    recordAuthResult(label) {
      results.push({ name: "Auth account " + label, pass: true });
    },
    authSessions: [],
    provisionedAccounts: [],
    provisioningUncertain: false,
    prefix: "acceptance-" + randomUUID(),
    created: new Map(),
    sources: new Map(),
    scope: null,
    assert(condition, reason) {
      if (!condition) throw new SafeError(reason);
    },
    track(table, id) {
      if (!ctx.created.has(table)) ctx.created.set(table, new Set());
      ctx.created.get(table).add(id);
      return id;
    },
    async check(name, work) {
      try {
        const reason = await work();
        results.push({ name, pass: true });
        emit(
          "PASS | " +
            name +
            " | " +
            (typeof reason === "string" ? reason : "Verified."),
        );
        return true;
      } catch (error) {
        if (error instanceof DeletedObjectFailure) {
          for (const reason of error.failures) {
            results.push({ name, pass: false, reason });
            emit("FAIL | " + name + " | " + reason);
          }
          return false;
        }
        if (error instanceof Inconclusive) {
          results.push({ name, pass: false, inconclusive: true });
          emit("INCONCLUSIVE | " + name + " | " + error.message);
          return false;
        }
        results.push({ name, pass: false });
        emit(
          "FAIL | " +
            name +
            " | " +
            (error instanceof SafeError
              ? error.message
              : "Unexpected failure; sensitive details omitted."),
        );
        return false;
      }
    },
  };
  ctx.security = createWriteAudit({
    prefix: ctx.prefix,
    verifyFailures: m7,
    write: emit,
    recordFailure(name) {
      results.push({ name, pass: false });
    },
  });
  if (m7)
    ctx.unexpectedRead = (resource) => {
      ctx.security.allowed(ctx.security.reserve(resource));
    };
  ctx.request = createRequest(config, users, fetchImpl);
  ctx.api = (path, options) => ctx.request("api", path, options);
  ctx.rest = (table, options = {}) => {
    const { query, ...rest } = options;
    const suffix = query
      ? "?" + (typeof query === "string" ? query : new URLSearchParams(query))
      : "";
    return ctx.request("supabase", "/rest/v1/" + table + suffix, rest);
  };
  ctx.rpc = (name, body, user = "A") =>
    ctx.rest("rpc/" + name, { user, method: "POST", body });

  async function sourceRow(id) {
    const result = await ctx.rest("academic_sources", {
      query: { id: "eq." + id, select: "*" },
    });
    ctx.assert(
      result.ok && Array.isArray(result.data) && result.data.length === 1,
      "Created source could not be inspected.",
    );
    ctx.sources.set(id, result.data[0]);
    return result.data[0];
  }
  ctx.cleanupSource = async (
    id,
    { action = "delete", expectedEvents, both = false } = {},
  ) => {
    try {
      // Only exact IDs reserved in this run are eligible, including a lost upload response.
      ctx.assert(
        ctx.sources.has(id),
        "Refused cleanup of an untracked source.",
      );
      const lookup = await ctx.rest("academic_sources", {
        query: { id: "eq." + id, select: "*" },
      });
      ctx.assert(
        lookup.ok && Array.isArray(lookup.data) && lookup.data.length <= 1,
        "Source cleanup lookup failed.",
      );
      if (!lookup.data.length) {
        for (const attempt of ctx.security.attempts.filter(
          (record) => record.resource.sourceId === id,
        ))
          ctx.security.manual(
            attempt,
            "Source metadata is missing; an orphaned private object cannot be excluded.",
          );
        throw new SafeError(
          "Tracked source metadata is missing; owner reconciliation is required.",
        );
      }
      let source = lookup.data[0];
      ctx.assert(
        source.id === id &&
          source.user_id === users.A.id &&
          source.semester_id === ctx.scope.semester,
        "Source cleanup ownership or run scope did not match.",
      );
      ctx.assert(
        typeof source.object_key === "string" &&
          source.object_key.startsWith(users.A.id + "/" + id + "/original."),
        "Source cleanup object does not belong to its reserved identity.",
      );
      ctx.assert(
        source.original_filename === null ||
          source.original_filename.startsWith(ctx.prefix + "-"),
        "Source cleanup filename lacks this run prefix.",
      );
      // Preserve a cleanup identity even for a partial legacy fixture setup that
      // registered the source before write auditing was attached.
      if (
        !ctx.security.attempts.some(
          (attempt) => attempt.resource.sourceId === id,
        )
      )
        ctx.security.reserve({
          kind: "source",
          bucket: "academic-sources",
          path: source.object_key,
          sourceId: id,
          operation: "INSERT",
          expected: true,
        });
      const originalKey = source.object_key;
      if (expectedEvents) await checkLiveObject(ctx, source);
      const cleanupDeadline = Date.now() + 150_000;
      let firstPlan = true;
      while (source.status !== "deleted") {
        const plan = await ctx.api("/v1/sources/" + id + "/deletion-plan");
        ctx.assert(
          plan.ok && Array.isArray(plan.data?.events),
          "Source deletion plan unavailable.",
        );
        if (expectedEvents && firstPlan) {
          ctx.assert(
            plan.data.events.length === expectedEvents.length &&
              expectedEvents.every((eventId) =>
                plan.data.events.some((event) => event.id === eventId),
              ),
            "Deletion plan did not contain exactly the expected synthetic events.",
          );
        }
        firstPlan = false;
        const shared =
          m7 &&
          plan.data.events.length > 0 &&
          (await confirmEventScope(ctx, id, plan.data));
        ctx.assert(
          plan.data.events.every((event) =>
            ctx.created.get("academic_events")?.has(event.id),
          ),
          "Source now supports events outside this run; refused to delete accepted data.",
        );
        const deletion = await ctx.api("/v1/sources/" + id, {
          method: "DELETE",
          body: {
            revision: plan.data.source_revision,
            keep_imported_classes: true,
            event_action: action,
            event_revisions: plan.data.events.map((event) => ({
              id: event.id,
              revision: event.revision,
            })),
            delete_shared_confirmed: action === "delete" && shared,
          },
        });
        ctx.assert(deletion.ok, "API did not complete source removal.");
        source = await sourceRow(id);
        ctx.assert(
          source.id === id &&
            source.user_id === users.A.id &&
            source.semester_id === ctx.scope.semester &&
            source.object_key === originalKey,
          "Source identity changed during retirement.",
        );
        if (source.status === "deleted") break;
        // A lost upload response can leave the existing two-minute upload lease.
        // Retirement may legitimately return 202 until that lease expires. Wait
        // in bounded intervals, then repeat the idempotent revision-aware delete.
        const leaseUntil = Date.parse(source.upload_lease_until ?? "");
        ctx.assert(
          Date.now() < cleanupDeadline &&
            (!Number.isFinite(leaseUntil) || leaseUntil < cleanupDeadline),
          "Source cleanup lease exceeds its bounded wait; owner review is required.",
        );
        while (Number.isFinite(leaseUntil) && Date.now() < leaseUntil) {
          await setTimeout(Math.min(2000, leaseUntil - Date.now()));
        }
        if (!Number.isFinite(leaseUntil)) await pause();
      }
      ctx.assert(
        source.status === "deleted",
        "Source cleanup remains pending; retry by its run prefix.",
      );
      // Only skip the final repeat once the API tombstone is confirmed.
      // Failed retirement requests still need their permitted cleanup attempt.
      if (m7) checkedDeletions.add(id);
      await checkDeletedObject(ctx, source, m7 || both, deletionClock);
      // Only the supported API tombstone plus the completed access check can
      // resolve this source's cleanup ledger. Any failed check leaves it manual.
      ctx.security.sourceCleaned(id);
    } catch (error) {
      let attempts = ctx.security.attempts.filter(
        (attempt) => attempt.resource.sourceId === id,
      );
      if (!attempts.length && ctx.sources.has(id)) {
        const known = ctx.sources.get(id);
        const resource =
          typeof known?.object_key === "string" &&
          known.object_key.startsWith(users.A.id + "/" + id + "/original.")
            ? {
                kind: "source",
                bucket: "academic-sources",
                path: known.object_key,
              }
            : {
                kind: "row",
                table: "academic_sources",
                identity: { id },
              };
        attempts = [
          ctx.security.reserve({
            ...resource,
            sourceId: id,
            operation: "INSERT",
            expected: true,
          }),
        ];
      }
      // The upload reservation already identifies the object. Keep one manual
      // entry for it, without reopening unrelated, previously denied probes.
      if (error instanceof DeletedObjectFailure && attempts.length)
        attempts = [
          attempts.find((attempt) => attempt.resource.expected) ?? attempts[0],
        ];
      for (const attempt of attempts)
        ctx.security.manual(
          attempt,
          "Source cleanup or its final verification failed; reconcile this exact source and object.",
        );
      throw error;
    }
  };

  async function storageChecks() {
    let source;
    let bytes;
    await ctx.check(
      "Storage: A uploads fixture CSV through API and reaches ready",
      async () => {
        ctx.assert(
          ctx.scope?.version && ctx.scope.sectionLabel,
          "Timetable fixture scope was not created.",
        );
        bytes = Buffer.from(
          csv
            .replaceAll("Acceptance Section", ctx.scope.sectionLabel)
            .replaceAll("Synthetic ", ctx.prefix + " Synthetic "),
        );
        const preview = await uploadFile(ctx, {
          path: "/v1/timetables/" + ctx.scope.version + "/imports",
          filename: "acceptance-timetable.csv",
          bytes,
          mime: "text/csv",
          extension: "csv",
        });
        const id = preview.batch.id;
        for (let i = 0; i < 12; i++) {
          source = await sourceRow(id);
          if (source.status === "ready") break;
          await pause();
        }
        ctx.assert(
          source.status === "ready",
          "CSV source did not become ready.",
        );
        ctx.csvImport = preview;
        ctx.csvSource = source;
      },
    );
    const requireSource = () =>
      ctx.assert(
        source?.status === "ready",
        "Ready CSV source is unavailable; prerequisite failed.",
      );
    const download = () => ctx.api("/v1/sources/" + source.id + "/file");
    const requireLiveSource = async () => {
      requireSource();
      const current = await sourceRow(source.id);
      ctx.assert(
        current.status === "ready",
        "Owner source is no longer ready; refused to probe a retired object.",
      );
      const original = await download();
      ctx.assert(
        original.ok &&
          !original.bodyError &&
          Buffer.from(original.bytes).equals(bytes),
        "Owner original is absent or changed; refused to probe its object path.",
      );
      source = current;
      ctx.csvSource = current;
    };
    const reserve = (operation, kind = "storage") =>
      ctx.security.reserve({
        kind,
        bucket: "academic-sources",
        path: source.object_key,
        sourceId: source.id,
        operation,
      });
    const exposed = () =>
      ctx.unexpectedRead?.({
        kind: "storage",
        bucket: "academic-sources",
        path: source.object_key,
        sourceId: source.id,
        operation: "DOWNLOAD",
      });
    const unchanged = async (attempt, before) => {
      const owner = await ctx.rest("academic_sources", {
        query: { id: "eq." + source.id, select: "*" },
      });
      const rowsKnown =
        owner.ok && !owner.bodyError && Array.isArray(owner.data);
      const metadataSame =
        rowsKnown &&
        owner.data.length === 1 &&
        JSON.stringify(owner.data[0]) === before;
      // Record a proven metadata mutation before a later transport/body error
      // can interrupt the independent original-file check.
      if (rowsKnown && !metadataSame) ctx.security.allowed(attempt);
      const original = await download();
      const bytesKnown = original.ok && !original.bodyError;
      const bytesSame = bytesKnown && Buffer.from(original.bytes).equals(bytes);
      if ((bytesKnown && !bytesSame) || [404, 409].includes(original.status))
        ctx.security.allowed(attempt);
      if (!metadataSame || !bytesSame)
        ctx.security.manual(
          attempt,
          "The owner source or original changed; reconcile this exact synthetic source and object.",
        );
      ctx.assert(
        metadataSame && bytesSame,
        "Owner source or original changed after a cross-user write attempt.",
      );
    };
    await ctx.check("Storage: A reads original CSV through API", async () => {
      requireSource();
      const result = await download();
      ctx.assert(
        result.ok && Buffer.from(result.bytes).equals(bytes),
        "Owner CSV read differed from its uploaded fixture.",
      );
    });
    await ctx.check("Storage: B cannot read A source through API", async () => {
      requireSource();
      const result = await ctx.api("/v1/sources/" + source.id + "/file", {
        user: "B",
      });
      if (result.ok) exposed();
      ctx.assert(denied(result), "Cross-user source download was not denied.");
    });
    await ctx.check(
      "Storage: B cannot delete A source through API",
      async () => {
        await requireLiveSource();
        const attempt = reserve("DELETE", "source");
        const before = JSON.stringify(source);
        const result = await ctx.api("/v1/sources/" + source.id, {
          user: "B",
          method: "DELETE",
          body: {
            revision: source.revision,
            keep_imported_classes: true,
            event_action: "delete",
            event_revisions: [],
            delete_shared_confirmed: false,
          },
        });
        if (result.ok) ctx.security.allowed(attempt);
        await unchanged(attempt, before);
        ctx.assert(denied(result), "Cross-user source delete was not denied.");
        ctx.security.denied(attempt);
      },
    );
    await ctx.check(
      "Storage: B JWT cannot download A object directly",
      async () => {
        await requireLiveSource();
        const path = source.object_key
          .split("/")
          .map(encodeURIComponent)
          .join("/");
        const result = await ctx.request(
          "supabase",
          "/storage/v1/object/authenticated/academic-sources/" + path,
          { user: "B" },
        );
        if (result.ok) exposed();
        ctx.assert(
          denied(result),
          "Direct cross-user object download was not denied.",
        );
      },
    );
    await ctx.check("Storage: B JWT cannot list A object", async () => {
      await requireLiveSource();
      const result = await ctx.request(
        "supabase",
        "/storage/v1/object/list/academic-sources",
        {
          user: "B",
          method: "POST",
          body: {
            prefix: source.object_key.slice(
              0,
              source.object_key.lastIndexOf("/"),
            ),
            limit: 100,
            offset: 0,
          },
        },
      );
      if (result.ok && Array.isArray(result.data) && result.data.length > 0)
        exposed();
      ctx.assert(
        denied(result) ||
          (result.ok && Array.isArray(result.data) && result.data.length === 0),
        "Cross-user listing exposed the private object.",
      );
    });
    await ctx.check(
      "Storage: B JWT cannot upload directly, even in B namespace",
      async () => {
        ctx.assert(bytes?.length, "Synthetic fixture bytes are unavailable.");
        const path =
          users.B.id + "/" + randomUUID() + "/" + ctx.prefix + ".csv";
        // No API source metadata exists for this direct upload. If it succeeds
        // or the response is lost, a filtered client read cannot prove absence.
        const attempt = ctx.security.reserve({
          kind: "storage",
          bucket: "academic-sources",
          path,
          operation: "INSERT",
        });
        const result = await ctx.request(
          "supabase",
          "/storage/v1/object/academic-sources/" + path,
          {
            user: "B",
            method: "POST",
            headers: { "Content-Type": "text/csv", "x-upsert": "false" },
            body: bytes,
          },
        );
        if (result.ok) ctx.security.allowed(attempt);
        if (!denied(result))
          ctx.security.manual(
            attempt,
            "Direct upload has no matching API source; an owner must inspect and remove this exact object if present.",
          );
        ctx.assert(
          denied(result),
          "Direct bucket upload was not denied; exact-path owner cleanup is required.",
        );
        ctx.security.denied(attempt);
      },
    );
    await ctx.check(
      "Storage: B JWT cannot update A object directly",
      async () => {
        await requireLiveSource();
        const attempt = reserve("UPDATE");
        const before = JSON.stringify(source);
        const path = source.object_key
          .split("/")
          .map(encodeURIComponent)
          .join("/");
        // Reuse identical, already synthetic bytes: a broken UPDATE policy is
        // still a hard security failure without intentionally corrupting data.
        const result = await ctx.request(
          "supabase",
          "/storage/v1/object/academic-sources/" + path,
          {
            user: "B",
            method: "PUT",
            headers: { "Content-Type": "text/csv" },
            body: bytes,
          },
        );
        if (result.ok) ctx.security.allowed(attempt);
        await unchanged(attempt, before);
        ctx.assert(denied(result), "Direct bucket update was not denied.");
        ctx.security.denied(attempt);
      },
    );
    await ctx.check(
      "Storage: B JWT cannot delete A object directly",
      async () => {
        await requireLiveSource();
        const attempt = reserve("DELETE");
        const before = JSON.stringify(source);
        const result = await ctx.request(
          "supabase",
          "/storage/v1/object/academic-sources",
          {
            user: "B",
            method: "DELETE",
            body: { prefixes: [source.object_key] },
          },
        );
        const filteredNoop =
          result.ok && Array.isArray(result.data) && result.data.length === 0;
        if (result.ok && !filteredNoop) ctx.security.allowed(attempt);
        await unchanged(attempt, before);
        ctx.assert(
          denied(result) || filteredNoop,
          "Storage reported deletion of a foreign object.",
        );
        ctx.security.denied(attempt);
      },
    );
  }

  emit(
    "Run | " +
      ctx.prefix +
      " | " +
      config.authMode +
      (m7 ? " | M7" : "") +
      (config.authOnly ? " | auth-only" : "") +
      (config.accountAOnly ? " | account A only" : ""),
  );
  let comparisonBlocker = "Acceptance setup or isolation prerequisites failed.";
  try {
    await authenticateAccounts(ctx);
    if (!config.authOnly) {
      ctx.assert(
        users.A.id !== users.B.id,
        "Acceptance accounts must be different users.",
      );
      ctx.uidA = users.A.id;
      ctx.uidB = users.B.id;
      for (const [name, options] of [
        ["no token", { user: null }],
        [
          "malformed token",
          { user: null, rawToken: "acceptance-malformed-token" },
        ],
      ])
        await ctx.check("Auth: API rejects " + name, async () => {
          const semesterId = randomUUID();
          const result = await ctx.api(
            "/v1/semesters/" + semesterId + "/sources",
            options,
          );
          if (result.ok)
            ctx.unexpectedRead?.({
              kind: "row",
              table: "academic_sources",
              identity: { semester_id: semesterId },
              operation: "SELECT",
            });
          ctx.assert(
            result.status === 401,
            "Unauthenticated API request did not return 401.",
          );
        });
      await steps.prepareCoverage(ctx);
      await storageChecks();
      await steps.runCoverage(ctx);
      await ctx.check(
        "Observe denial-write outcomes before source retirement",
        () => steps.inspectCoverage(ctx),
      );
      if (m7) {
        if (results.every((result) => result.pass)) {
          comparisonBlocker = "M7 stopped before the comparison.";
          await steps.runM7(ctx);
        } else {
          comparisonBlocker = "Isolation prerequisites failed.";
          emit(
            "M7 skipped | Isolation prerequisites failed. Continuing cleanup.",
          );
        }
      }
      await ctx.check(
        "Storage: A deletes original CSV and access is removed",
        async () => {
          ctx.assert(ctx.csvSource, "CSV upload prerequisite failed.");
          await ctx.cleanupSource(ctx.csvSource.id);
          if (m7) {
            const source = ctx.csvSource;
            const receipt = ctx.security.reserve({
              kind: "storage",
              bucket: "academic-sources",
              path: source.object_key,
              sourceId: source.id,
              operation: "DOWNLOAD",
            });
            ctx.security.manual(
              receipt,
              "Check the retired CSV after the API download verification failed.",
            );
            await checkRetiredCsvApi(ctx, source, deletionClock);
            ctx.security.denied(receipt);
            return;
          }
          const result = await ctx.api(
            "/v1/sources/" + ctx.csvSource.id + "/file",
          );
          ctx.assert(
            [404, 409].includes(result.status),
            "Retired CSV remains readable through the API.",
          );
        },
      );
    }
  } catch (error) {
    await ctx.check("Acceptance setup or fixture preparation", () => {
      throw error;
    });
  } finally {
    if (m7 && !results.some((result) => result.name === comparisonName))
      await ctx.check(comparisonName, () => {
        throw new Inconclusive(comparisonBlocker);
      });
    if (users.A && ctx.scope && !config.authOnly) {
      await ctx.check("Observe denial-write outcomes before cleanup", () =>
        steps.inspectCoverage(ctx),
      );
      for (const id of ctx.sources.keys()) {
        if (checkedDeletions.has(id)) continue;
        await ctx.check("Cleanup: created source", () => ctx.cleanupSource(id));
      }
      await ctx.check("Cleanup: fixture database records", () =>
        steps.cleanupCoverage(ctx),
      );
      const inventoried = await ctx.check(
        "Cleanup: retained metadata inventory",
        async () => {
          const retention = await steps.retainedCoverage(ctx);
          emit(
            "retained by design: " +
              retention.total +
              " (" +
              Object.entries(retention.counts)
                .map(([table, count]) => table + "=" + count)
                .join(", ") +
              ")",
          );
        },
      );
      if (!inventoried)
        emit(
          "retained by design: unknown (inventory failed; inspect only this run prefix)",
        );
    } else emit("retained by design: 0 (no fixture data created)");
    // Unresolved direct objects are never folded into approved audit/tombstone
    // retention and never cleared merely because an RLS-filtered read failed.
    ctx.security.report();
    for (const session of ctx.authSessions)
      await ctx.check(
        "Cleanup: acceptance session " + session.label,
        async () => {
          const result = await ctx.request(
            "supabase",
            "/auth/v1/logout?scope=local",
            { user: null, rawToken: session.token, method: "POST" },
          );
          ctx.assert(
            result.ok,
            "Acceptance session logout failed; test account was retained.",
          );
        },
      );
    if (config.authMode === "provision")
      emit(
        "throwaway accounts retained by design: " +
          ctx.provisionedAccounts.length +
          ", run prefix " +
          ctx.prefix +
          (ctx.provisioningUncertain
            ? "; additional account creation is unknown; inspect Auth users by run prefix."
            : ""),
      );
  }
  const inconclusiveChecks = results
    .filter((result) => result.inconclusive)
    .map((result) => result.name);
  const inconclusive = inconclusiveChecks.length;
  const failed = results.filter(
    (result) => !result.pass && !result.inconclusive,
  ).length;
  const manualRequired = ctx.security.attempts.some(
    (attempt) => attempt.needsManual,
  );
  const status =
    failed || manualRequired ? "FAIL" : inconclusive ? "INCONCLUSIVE" : "PASS";
  const pass = status === "PASS";
  emit(
    "Summary | " +
      status +
      " | " +
      results.length +
      " checks, " +
      failed +
      (failed === 1 ? " failure; " : " failures; ") +
      (inconclusive
        ? inconclusive +
          " inconclusive (" +
          inconclusiveChecks.join(", ") +
          "); "
        : "") +
      (manualRequired ? "manual reconciliation required; " : "") +
      "test accounts retained.",
  );
  return {
    pass,
    status,
    results,
    prefix: ctx.prefix,
    manualRequired,
    authOnly: config.authOnly,
    retainedAccounts: ctx.provisionedAccounts.length,
    provisioningUncertain: ctx.provisioningUncertain,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const result = await runAcceptance(
      process.env,
      parseArgs(process.argv.slice(2)),
    );
    if (!result.pass) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(
      "FAIL | Acceptance guard | " +
        (error instanceof SafeError
          ? redact(error.message)
          : "Startup failed; sensitive details omitted.") +
        "\n",
    );
    process.exitCode = 1;
  }
}
