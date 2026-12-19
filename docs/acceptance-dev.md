# Stage 3 dev acceptance

This is an owner-run, dev-only check of the existing hosted schema and the local
academic API. Preparing this PR does not establish hosted acceptance. It changes no
application code, migrations, CI configuration, budgets or dependencies.

## Before running

Complete the playbook's environment/Auth gates and owner review (M1–M4). Use two
dedicated, disposable test accounts that you control. The script does not create
or delete accounts. Test A must have **no saved academic settings**: the script
checks this before fixture writes, creates synthetic settings, then removes only
that exact run's settings. It refuses to overwrite pre-existing settings. Existing
profiles are read controls; attempted cross-user profile updates preserve the
existing ID. Use no personal academic data in either test account.

Review the draft diff before the first run. Confirm the API uses the same dev
project and is listening locally; start it with the commands already recorded in
the Stage 3 evidence branch. The API starts its own extraction workers. No browser
automation, portal integration, SQL seeding or privileged credential is used.

## Environment variables

Set these in the owner's PowerShell **process environment**, using the password
manager or interactive prompts. Do not put values in this document, command
history, a transcript, Git, or repository environment files. The acceptance script
does not load environment files or read application configuration files.

| Name                             | Meaning / owner source                                                      |
| -------------------------------- | --------------------------------------------------------------------------- |
| `ACCEPTANCE_ENV`                 | Explicitly select `dev` or `development`.                                   |
| `NODE_ENV`                       | Optional; `production` and `prod` are refused independently.                |
| `ACCEPTANCE_ALLOWED_PROJECT_REF` | Exact dev project reference from Supabase project settings.                 |
| `ACCEPTANCE_SUPABASE_URL`        | Same dev project's HTTPS root URL from project settings.                    |
| `ACCEPTANCE_SUPABASE_ANON_KEY`   | Dev anon/publishable API key from project settings.                         |
| `ACCEPTANCE_API_URL`             | Local academic API root listener; default port 3001.                        |
| `TEST_USER_A_EMAIL`              | Owner-controlled dedicated test account A, from the owner password manager. |
| `TEST_USER_A_PASSWORD`           | Account A password, from the owner password manager.                        |
| `TEST_USER_B_EMAIL`              | Different owner-controlled dedicated test account B.                        |
| `TEST_USER_B_PASSWORD`           | Account B password, from the owner password manager.                        |

The guard requires an exact 20-character project-reference hostname match, HTTPS
and no Supabase path/query/embedded credentials. The API must be a loopback root
URL. An elevated API key is rejected; only publishable or legacy anon-role keys
are accepted. An explicit dev selection and distinct account identities are
required. These checks run before any authentication or request. HTTP requests
have timeouts, refuse redirects and do not automatically retry writes. Passwords
and session tokens stay in process memory; output masks complete emails and never
prints response bodies, credentials, project URLs or stack traces.

From the Stage 3 checkout root, after the owner has set the variables:

```powershell
node scripts/acceptance/run.mjs
```

Close that PowerShell session afterwards. The script signs out only the sessions
it creates; the two accounts remain. Do not run this command in CI or during PR
preparation. It makes synthetic hosted writes and belongs to manual gate M6.

## Checks and output

Each check prints `PASS` or `FAIL` with a short reason. Any failure gives a nonzero
exit status; cleanup runs in `finally` even after setup, upload or extraction
failure. A successful mocked test run is not a hosted acceptance result.

- Authentication: the API rejects absent and malformed bearer tokens.
- Storage: A uploads the checked-in CSV through the real import API and reaches
  Ready; A reads byte-identical contents. B cannot read/delete that source through
  the API, download/list its object directly, or upload directly even into B's
  namespace, or overwrite A's object directly. B's direct delete must leave A's bytes intact; a successful empty
  deletion response alone is not proof of removal. A retires the source through
  the API and loses API/direct download access.
- Database: an explicit inventory covers all 31 migration-created application
  tables. Except for the two sync tables below, A must have a positive control
  row before B's zero-row read can pass. Every table receives forged-owner INSERT
  and cross-user UPDATE probes. Constraint errors do not count as authorization
  denials. A successful, empty RLS-filtered UPDATE counts only with an unchanged
  owner snapshot; unseeded sync writes require an authorization denial.
- Synthetic fixtures exercise the existing timetable RPC, CSV staging, PDF/OCR
  extraction, review of a synthetic **non-exam** holiday and revised-source
  comparison. Other extracted candidates remain unreviewed; exam dates are never
  confirmed. Synthetic dates do not represent university dates.

### Cleanup and retention

Every run has a unique `acceptance-<UUID>` prefix in created labels, filenames,
titles and settings. Tables without a label field inherit the prefix through
their exact recorded parent identities. Cleanup uses an in-memory exact-ID
ledger and the run's synthetic semester; it never uses owner-wide deletion.
Reserved IDs are recorded before writes so a lost response can be reconciled.
An interrupted upload's existing lease is respected with a bounded 150-second
cleanup wait and revision-aware retirement retry; an unresolved lease fails.
Source deletion refuses untracked identities or newly associated events outside
the run. It uses the existing deletion-plan/revision checks and never confirms
deletion of shared external events.

The permitted API paths remove source originals and derived payloads, soft-delete
timetable records and preserve immutable audit history/tombstones. Initial-model
test rows and run-created settings are hard-deleted where permitted. The synthetic
semester can remain as a required parent of retained references. Retained records
are not a failure when they satisfy the documented deletion states. Live classes,
source payloads, accepted events or ordinary test rows left unexpectedly **are**
failures, not retention exceptions. Accounts are not deleted.

The final inventory prints:

```text
retained by design: <total> (<table>=<count>, ...)
```

Counts include only this run's recorded identities and newly discovered descendants,
never the accounts' pre-existing profiles/settings. If inventory cannot be read,
the script prints `unknown` and fails rather than inventing a count. Preserve the
run prefix and sanitized failure lines for owner review. Do not blindly repeat a
failed run to conceal incomplete cleanup.

### If a denial test fails

An unexpectedly allowed write immediately records **`FAIL | SECURITY: write was allowed`**.
That failure survives cleanup success or error, and the script exits nonzero.
Separate probes and cleanup continue for the remaining resources. Denied reads,
constraint errors and genuine empty, unchanged RLS-filtered updates are not
mistaken for successful writes.

Cleanup uses only the existing permitted user/API paths. An unexpected raw
Storage upload has no registered source that the API can retire: the script
does **not** retry the bucket's forbidden client delete. Hidden downloads or
empty delete responses cannot prove that this orphan is gone. Unexpected
database probe rows are tracked separately from planned retention, including
both fields of composite primary keys.

If removal cannot be confirmed, **MANUAL CLEANUP REQUIRED** lists the run prefix
and exact bucket/object path or table/row identity. Follow its dashboard steps:
Storage > `academic-sources` > locate the exact object > delete it and verify
absence; or Table Editor > named table > filter by **every** listed key > verify
synthetic run provenance > delete only the newly created probe row if permitted.
Never delete a pre-existing profile/account, edit `storage.objects` directly, or
run SQL to remove files. If references or immutable history prevent deletion,
stop and record that blocker. Do not broaden deletion or rerun to hide the failure.

### Known coverage limits

- `sync_runs`: **read-isolation and write-denial only; seeded cross-user read not tested**.
- `sync_snapshots`: **read-isolation and write-denial only; seeded cross-user read not tested**.

Neither sync table is seeded. B reads with A's owner filter, and forged INSERT and
UPDATE attempts must be denied. Empty reads do not establish seeded cross-user
visibility. The script prints the same limitation for each table.

Source deletion's successful API contract reports the server-side removal, and
the script checks the tombstone and denied downloads. Because Storage read RLS
also hides retired objects, these user credentials cannot independently inspect
physical bucket absence after retirement. The owner's Storage verification in M7
remains required. Browser authentication/persistence, UI acceptance and container
checks remain separate manual gates.

## Synthetic standalone fixtures

| File under `scripts/acceptance/fixtures/` | Content                                                                                                |  Bytes |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ | -----: |
| `acceptance-timetable.csv`                | Three synthetic classes, separate lab/theory entries, explicit attendance units, unknown faculty/room. |    245 |
| `acceptance-calendar-text.pdf`            | One text PDF page containing three synthetic academic events.                                          |  1,071 |
| `acceptance-calendar-ocr.png`             | Rendered image of that same synthetic PDF page.                                                        | 73,711 |

All files are under 100 KB and contain no people, real names, email addresses or
personal data. The CSV targets `Acceptance Section`; the script reads this actual
file and adds the current run prefix to subjects and the target section in memory
before upload. Standalone manual import uses that section label.

The generator adapts the `PDFDocument`/standard Helvetica construction from
`e2e/support/calendar-fixture.ts` and the existing extraction tests' local PDF-page
rendering into PNG. Fixed PDF metadata makes regeneration deterministic with the
locked dependencies. No hand-authored binary, font/model download or hosted call
is involved.

```powershell
# Generate only local synthetic fixtures:
node --import=./apps/academic-api/node_modules/tsx/dist/loader.mjs scripts/acceptance/generate-fixtures.ts
# Check committed bytes, CSV validity and the size cap without rewriting:
node --import=./apps/academic-api/node_modules/tsx/dist/loader.mjs scripts/acceptance/generate-fixtures.ts --check
# Focused unit tests use mocks and never read the real environment:
node --test scripts/acceptance/*.test.mjs
```

Existing CI remains unchanged and does not run the hosted acceptance script.
Run the focused mocked tests locally alongside lint, typecheck, coverage and build;
the draft PR's normal CI remains required. Rollback is closing/reverting this
additive scripts/docs PR; it changes no executable application schema or behavior.
