import { test } from "node:test";
import assert from "node:assert/strict";
import { createWriteAudit, WRITE_ALLOWED } from "./security.mjs";
import { SafeError } from "./safety.mjs";

function audit() {
  const failures = [],
    output = [];
  const security = createWriteAudit({
    prefix: "acceptance-synthetic-run",
    write: (line) => output.push(line),
    recordFailure: (name, resource) => failures.push({ name, resource }),
  });
  return { security, failures, output };
}

test("manual-cleanup identities reject missing keys and log-injection paths", () => {
  const { security } = audit();
  for (const value of [undefined, null, 1.5, Number.NaN, "row\nforged-line"])
    assert.throws(
      () =>
        security.reserve({
          kind: "row",
          operation: "INSERT",
          table: "subjects",
          identity: { id: value },
        }),
      SafeError,
    );
  assert.throws(
    () =>
      security.reserve({
        kind: "storage",
        operation: "INSERT",
        bucket: "academic-sources",
        path: "owner/../object.csv",
      }),
    SafeError,
  );
  assert.throws(
    () =>
      createWriteAudit({
        prefix: "acceptance-run\nforged",
        write() {},
        recordFailure() {},
      }),
    SafeError,
  );
});

test("expected denial clears reservation and prints no cleanup block", () => {
  const { security, failures, output } = audit();
  const attempt = security.reserve({
    kind: "storage",
    operation: "INSERT",
    bucket: "academic-sources",
    path: "synthetic-owner/acceptance-synthetic-run.csv",
  });
  security.denied(attempt);
  assert.deepEqual(security.report(), []);
  assert.deepEqual(failures, []);
  assert.deepEqual(output, []);
});

test("hard security failure survives cleanup success, cleanup failure and later denial", () => {
  const { security, failures } = audit();
  const attempt = security.reserve({
    kind: "row",
    operation: "INSERT",
    table: "sync_runs",
    identity: { id: "synthetic-row" },
    newRow: true,
  });
  security.allowed(attempt);
  security.manual(attempt, "No permitted automatic removal path exists.");
  security.denied(attempt);
  security.allowed(attempt);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].name, WRITE_ALLOWED);
  assert.equal(security.report().length, 1);
  security.resolved(attempt);
  assert.deepEqual(security.report(), []);
  assert.equal(failures.length, 1);
});

test("manual instructions preserve bucket path, composite row id and run prefix", () => {
  const { security, output } = audit();
  security.reserve({
    kind: "storage",
    operation: "INSERT",
    bucket: "academic-sources",
    path: "synthetic-owner/synthetic-id/acceptance-synthetic-run.csv",
  });
  security.reserve({
    kind: "row",
    operation: "INSERT",
    table: "timetable_import_rows",
    identity: { batch_id: "synthetic-batch", row_number: 1001 },
    newRow: true,
  });
  assert.equal(security.report().length, 2);
  const text = output.join("\n");
  for (const item of [
    "MANUAL CLEANUP REQUIRED",
    "acceptance-synthetic-run",
    "academic-sources",
    "synthetic-owner/synthetic-id/acceptance-synthetic-run.csv",
    "batch_id=synthetic-batch, row_number=1001",
    "Storage > academic-sources",
    "Table Editor > timetable_import_rows",
    "Do not edit storage.objects",
  ])
    assert.ok(text.includes(item));
});

test("API source cleanup cannot resolve an unrelated raw Storage object", () => {
  const { security, failures } = audit();
  const linked = security.reserve({
    kind: "source",
    operation: "UPDATE",
    bucket: "academic-sources",
    path: "owner/source/original.csv",
    sourceId: "source",
  });
  const orphan = security.reserve({
    kind: "storage",
    operation: "INSERT",
    bucket: "academic-sources",
    path: "other/source/acceptance-synthetic-run.csv",
  });
  security.allowed(linked);
  security.allowed(orphan);
  security.sourceCleaned("source");
  assert.equal(linked.needsManual, false);
  assert.equal(orphan.needsManual, true);
  assert.equal(failures.length, 2);
});

test("unexpected inserted rows never become planned-retention metadata", () => {
  const { security } = audit();
  const attempt = security.reserve({
    kind: "row",
    operation: "INSERT",
    table: "calendar_event_links",
    identity: { family_id: "family", event_id: "probe-event" },
    newRow: true,
  });
  assert.equal(
    security.isProbeRow("calendar_event_links", {
      family_id: "family",
      event_id: "probe-event",
    }),
    true,
  );
  assert.equal(
    security.isProbeRow("calendar_event_links", {
      family_id: "other-family",
      event_id: "probe-event",
    }),
    false,
  );
  security.denied(attempt);
  assert.equal(
    security.isProbeRow("calendar_event_links", {
      family_id: "family",
      event_id: "probe-event",
    }),
    false,
  );
});
