import { SafeError } from "./safety.mjs";

export const WRITE_ALLOWED = "SECURITY: write was allowed";

function validate(resource) {
  if (!["INSERT", "UPDATE", "DELETE"].includes(resource.operation))
    throw new SafeError("Invalid write-audit operation.");
  if (resource.kind === "row") {
    if (
      !/^[a-z_]+$/.test(resource.table ?? "") ||
      !resource.identity ||
      !Object.keys(resource.identity).length ||
      Object.entries(resource.identity).some(
        ([key, value]) =>
          !/^[a-z_]+$/.test(key) ||
          !["string", "number"].includes(typeof value) ||
          (typeof value === "number" && !Number.isSafeInteger(value)) ||
          !/^[a-zA-Z0-9_-]+$/.test(String(value)),
      )
    )
      throw new SafeError("Invalid database cleanup identity.");
  } else if (["source", "storage"].includes(resource.kind)) {
    if (
      resource.bucket !== "academic-sources" ||
      typeof resource.path !== "string" ||
      !/^[a-zA-Z0-9/_.-]+$/.test(resource.path) ||
      resource.path.length > 512 ||
      resource.path
        .split("/")
        .some((part) => !part || part === "." || part === "..")
    )
      throw new SafeError("Invalid Storage cleanup identity.");
  } else throw new SafeError("Invalid cleanup resource type.");
}

function identityText(resource) {
  if (resource.kind === "row")
    return (
      "Table: " +
      resource.table +
      " | Row id: " +
      Object.entries(resource.identity)
        .map(([key, value]) => key + "=" + value)
        .join(", ")
    );
  return (
    "Bucket: " +
    resource.bucket +
    " | Object path: " +
    resource.path +
    (resource.sourceId ? " | Source id: " + resource.sourceId : "")
  );
}

/** Separate unauthorized writes from ordinary fixture/retention provenance. */
export function createWriteAudit({ prefix, write, recordFailure }) {
  if (typeof prefix !== "string" || !/^acceptance-[a-zA-Z0-9_-]+$/.test(prefix))
    throw new SafeError("Invalid acceptance run prefix.");
  const attempts = [];
  return {
    attempts,
    reserve(resource) {
      validate(resource);
      const attempt = {
        resource: Object.freeze({
          ...resource,
          ...(resource.identity
            ? { identity: Object.freeze({ ...resource.identity }) }
            : {}),
        }),
        state: "pending",
        needsManual: true,
        allowed: false,
        reason:
          "Write outcome or cleanup could not be independently confirmed.",
      };
      attempts.push(attempt);
      return attempt;
    },
    denied(attempt) {
      // An already-proven write must never be reclassified by a later error.
      if (attempt.allowed) return;
      attempt.state = "denied";
      attempt.needsManual = false;
    },
    allowed(attempt) {
      if (!attempt.allowed) {
        attempt.allowed = true;
        attempt.state = "allowed";
        attempt.needsManual = true;
        // Record before any read, assertion or cleanup can fail. Cleanup cannot
        // remove this result even when all of the affected data is removed.
        recordFailure(WRITE_ALLOWED, attempt.resource);
        write(
          "FAIL | " +
            WRITE_ALLOWED +
            " | " +
            attempt.resource.operation +
            " | " +
            identityText(attempt.resource),
        );
      }
    },
    resolved(attempt) {
      attempt.state = "resolved";
      attempt.needsManual = false;
    },
    manual(attempt, reason) {
      attempt.needsManual = true;
      attempt.reason = reason;
    },
    sourceCleaned(sourceId) {
      for (const attempt of attempts)
        if (
          ["source", "storage"].includes(attempt.resource.kind) &&
          attempt.resource.sourceId === sourceId
        ) {
          attempt.state = "resolved";
          attempt.needsManual = false;
        }
    },
    isProbeRow(table, row) {
      return attempts.some(
        (attempt) =>
          attempt.resource.kind === "row" &&
          attempt.resource.table === table &&
          attempt.resource.operation === "INSERT" &&
          attempt.resource.newRow &&
          attempt.state !== "denied" &&
          Object.entries(attempt.resource.identity).every(
            ([key, value]) => String(row[key]) === String(value),
          ),
      );
    },
    report() {
      const pending = attempts.filter((attempt) => attempt.needsManual);
      if (!pending.length) return pending;
      write("MANUAL CLEANUP REQUIRED");
      write("Run prefix: " + prefix);
      for (const attempt of pending) {
        const { resource } = attempt;
        write(identityText(resource));
        write("Reason: " + attempt.reason);
        if (resource.kind === "row")
          write(
            resource.existingProfile
              ? "Steps: Supabase dashboard > Table Editor > " +
                  resource.table +
                  " > filter by the exact row id above > inspect the affected existing row. Do not delete a pre-existing profile or test account."
              : "Steps: Supabase dashboard > Table Editor > " +
                  resource.table +
                  " > filter by ALL row-id fields above > verify this run's synthetic provenance > delete only the probe row if permitted. If references or immutable history block deletion, stop and record it; do not broaden deletion or run unreviewed SQL.",
          );
        else
          write(
            "Steps: Supabase dashboard > Storage > academic-sources > locate the exact object path above > delete the object if present > verify absence. Do not edit storage.objects or use direct SQL. Do not delete other run objects or accounts.",
          );
      }
      return pending;
    },
  };
}
