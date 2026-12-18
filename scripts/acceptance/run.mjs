import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import process from "node:process";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL, URL, URLSearchParams } from "node:url";
import { createRequest } from "./client.mjs";
import { readConfig, redact, maskEmail, SafeError } from "./safety.mjs";
import {
  prepareCoverage,
  runCoverage,
  cleanupCoverage,
  retainedCoverage,
} from "./coverage.mjs";

const fixture = new URL("./fixtures/acceptance-timetable.csv", import.meta.url);
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const denied = (response) =>
  [401, 403, 404].includes(response.status) ||
  (response.status === 400 &&
    ["401", "403", "404"].includes(String(response.data?.statusCode)));
const pause = () => setTimeout(250);

export async function runAcceptance(
  env,
  {
    fetchImpl = globalThis.fetch,
    write = (line) => process.stdout.write(line + "\n"),
    coverageSteps = {},
  } = {},
) {
  // Configuration and fixture validation happen before the first network request.
  const config = readConfig(env);
  const steps = {
    prepareCoverage,
    runCoverage,
    cleanupCoverage,
    retainedCoverage,
    ...coverageSteps,
  };
  const csv = await readFile(fixture, "utf8");
  if (!csv.length || Buffer.byteLength(csv) >= 100_000)
    throw new SafeError(
      "Acceptance CSV fixture is empty or exceeds its limit.",
    );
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
  const ctx = {
    config,
    users,
    write: emit,
    prefix: "acceptance-" + randomUUID(),
    created: new Map(),
    sources: new Map(),
    rogueObjects: new Set(),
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
  ctx.cleanupSource = async (id) => {
    // Only exact IDs reserved in this run are eligible, including a lost upload response.
    ctx.assert(ctx.sources.has(id), "Refused cleanup of an untracked source.");
    const lookup = await ctx.rest("academic_sources", {
      query: { id: "eq." + id, select: "*" },
    });
    ctx.assert(
      lookup.ok && Array.isArray(lookup.data),
      "Source cleanup lookup failed.",
    );
    if (!lookup.data.length) return;
    let source = lookup.data[0];
    ctx.assert(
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
    const cleanupDeadline = Date.now() + 150_000;
    while (source.status !== "deleted") {
      const plan = await ctx.api("/v1/sources/" + id + "/deletion-plan");
      ctx.assert(
        plan.ok && Array.isArray(plan.data?.events),
        "Source deletion plan unavailable.",
      );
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
          event_action: "delete",
          event_revisions: plan.data.events.map((event) => ({
            id: event.id,
            revision: event.revision,
          })),
          delete_shared_confirmed: false,
        },
      });
      ctx.assert(deletion.ok, "API did not complete source removal.");
      source = await sourceRow(id);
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
    const path = source.object_key.split("/").map(encodeURIComponent).join("/");
    const object = await ctx.request(
      "supabase",
      "/storage/v1/object/authenticated/academic-sources/" + path,
    );
    ctx.assert(denied(object), "Deleted source remains directly downloadable.");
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
        const id = randomUUID();
        ctx.sources.set(id, null);
        ctx.track("academic_sources", id);
        const form = new globalThis.FormData();
        form.append(
          "file",
          new globalThis.Blob([bytes], { type: "text/csv" }),
          ctx.prefix + "-acceptance-timetable.csv",
        );
        const result = await ctx.api(
          "/v1/timetables/" + ctx.scope.version + "/imports",
          { method: "POST", headers: { "Idempotency-Key": id }, body: form },
        );
        ctx.assert(
          result.ok && result.data?.batch?.id === id,
          "CSV preview upload failed.",
        );
        ctx.track("timetable_import_batches", id);
        for (let i = 0; i < 12; i++) {
          source = await sourceRow(id);
          if (source.status === "ready") break;
          await pause();
        }
        ctx.assert(
          source.status === "ready",
          "CSV source did not become ready.",
        );
        ctx.csvImport = result.data;
        ctx.csvSource = source;
      },
    );
    const requireSource = () =>
      ctx.assert(
        source?.status === "ready",
        "Ready CSV source is unavailable; prerequisite failed.",
      );
    const download = () => ctx.api("/v1/sources/" + source.id + "/file");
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
      ctx.assert(
        denied(
          await ctx.api("/v1/sources/" + source.id + "/file", { user: "B" }),
        ),
        "Cross-user source download was not denied.",
      );
    });
    await ctx.check(
      "Storage: B cannot delete A source through API",
      async () => {
        requireSource();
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
        ctx.assert(denied(result), "Cross-user source delete was not denied.");
        ctx.assert(
          (await download()).ok,
          "Owner lost its original after the cross-user delete attempt.",
        );
      },
    );
    await ctx.check(
      "Storage: B JWT cannot download A object directly",
      async () => {
        requireSource();
        const path = source.object_key
          .split("/")
          .map(encodeURIComponent)
          .join("/");
        ctx.assert(
          denied(
            await ctx.request(
              "supabase",
              "/storage/v1/object/authenticated/academic-sources/" + path,
              { user: "B" },
            ),
          ),
          "Direct cross-user object download was not denied.",
        );
      },
    );
    await ctx.check("Storage: B JWT cannot list A object", async () => {
      requireSource();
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
      ctx.assert(
        denied(result) ||
          (result.ok && Array.isArray(result.data) && result.data.length === 0),
        "Cross-user listing exposed the private object.",
      );
    });
    await ctx.check(
      "Storage: B JWT cannot upload directly, even in B namespace",
      async () => {
        requireSource();
        const path =
          users.B.id + "/" + randomUUID() + "/" + ctx.prefix + ".csv";
        // Reserve the path before sending so even a lost response reaches finally cleanup.
        ctx.rogueObjects.add(path);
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
        ctx.assert(
          denied(result),
          "Direct bucket upload was not denied; cleanup will attempt the reserved path.",
        );
        ctx.rogueObjects.delete(path);
      },
    );
    await ctx.check(
      "Storage: B JWT cannot delete A object directly",
      async () => {
        requireSource();
        const result = await ctx.request(
          "supabase",
          "/storage/v1/object/academic-sources",
          {
            user: "B",
            method: "DELETE",
            body: { prefixes: [source.object_key] },
          },
        );
        ctx.assert(
          denied(result) ||
            (result.ok &&
              Array.isArray(result.data) &&
              result.data.length === 0),
          "Storage reported deletion of a foreign object.",
        );
        const remains = await download();
        ctx.assert(
          remains.ok && Buffer.from(remains.bytes).equals(bytes),
          "Owner object changed after the direct delete attempt.",
        );
      },
    );
  }

  emit(
    "Run | " +
      ctx.prefix +
      " | accounts " +
      maskEmail(config.emailA) +
      " / " +
      maskEmail(config.emailB),
  );
  try {
    for (const [name, email, password] of [
      ["A", config.emailA, config.passwordA],
      ["B", config.emailB, config.passwordB],
    ]) {
      const result = await ctx.request(
        "supabase",
        "/auth/v1/token?grant_type=password",
        { user: null, method: "POST", body: { email, password } },
      );
      ctx.assert(
        result.ok &&
          typeof result.data?.access_token === "string" &&
          uuidPattern.test(result.data?.user?.id ?? ""),
        "Acceptance account authentication failed; credentials were not printed.",
      );
      users[name] = {
        id: result.data.user.id,
        token: result.data.access_token,
      };
      sensitive.push(result.data.access_token, result.data.refresh_token);
    }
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
        const result = await ctx.api(
          "/v1/semesters/" + randomUUID() + "/sources",
          options,
        );
        ctx.assert(
          result.status === 401,
          "Unauthenticated API request did not return 401.",
        );
      });
    await steps.prepareCoverage(ctx);
    await storageChecks();
    await steps.runCoverage(ctx);
    await ctx.check(
      "Storage: A deletes original CSV and access is removed",
      async () => {
        ctx.assert(ctx.csvSource, "CSV upload prerequisite failed.");
        await ctx.cleanupSource(ctx.csvSource.id);
        const result = await ctx.api(
          "/v1/sources/" + ctx.csvSource.id + "/file",
        );
        ctx.assert(
          [404, 409].includes(result.status),
          "Retired CSV remains readable through the API.",
        );
      },
    );
  } catch (error) {
    await ctx.check("Acceptance setup or fixture preparation", () => {
      throw error;
    });
  } finally {
    if (users.A) {
      for (const id of ctx.sources.keys())
        await ctx.check("Cleanup: created source", () => ctx.cleanupSource(id));
      for (const path of ctx.rogueObjects)
        await ctx.check(
          "Cleanup: unexpected direct Storage object",
          async () => {
            const result = await ctx.request(
              "supabase",
              "/storage/v1/object/academic-sources",
              { user: "B", method: "DELETE", body: { prefixes: [path] } },
            );
            ctx.assert(
              result.ok &&
                Array.isArray(result.data) &&
                result.data.some((row) => row.name === path),
              "Unexpected upload removal could not be confirmed; owner review is required.",
            );
            const check = await ctx.request(
              "supabase",
              "/storage/v1/object/authenticated/academic-sources/" + path,
              { user: "B" },
            );
            ctx.assert(
              denied(check),
              "Unexpected upload still exists; owner cleanup is required.",
            );
          },
        );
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
    for (const name of Object.keys(users))
      await ctx.check("Cleanup: acceptance session " + name, async () => {
        const result = await ctx.request(
          "supabase",
          "/auth/v1/logout?scope=local",
          { user: name, method: "POST" },
        );
        ctx.assert(
          result.ok,
          "Acceptance session logout failed; test account was retained.",
        );
      });
  }
  const failed = results.filter((result) => !result.pass).length;
  emit(
    "Summary | " +
      (failed ? "FAIL" : "PASS") +
      " | " +
      results.length +
      " checks, " +
      failed +
      " failures; test accounts retained.",
  );
  return { pass: failed === 0, results, prefix: ctx.prefix };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const result = await runAcceptance(process.env);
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
