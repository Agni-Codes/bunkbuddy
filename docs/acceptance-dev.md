# Stage 3 dev acceptance

This is an owner-run, dev-only check of the existing hosted schema and the local
academic API. Preparing this PR does not establish hosted acceptance. It changes no
application code, migrations, CI configuration, budgets or dependencies.

## Before running

Complete the environment/Auth gates and owner review before a hosted run. The
default mode creates two throwaway Auth accounts with unique run-prefixed
addresses and independent crypto-generated
47-character passwords. Passwords stay only in process memory: they never enter
an environment variable, file, log or command argument. No existing browser
account or magic-link session is reused.

In the dev project's Auth settings, **Allow new users to sign up must be on**,
the **Email provider must be enabled**, and **Confirm email must be off**. Reserved
addresses cannot complete email confirmation. A rejected address, CAPTCHA,
disabled signup or rate limit stops the run; the script never retries or changes
settings, bypasses a challenge, or substitutes another domain.

The owner chooses the mail domain for hosted provisioning. Set
`ACCEPTANCE_EMAIL_DOMAIN` in the process to a bare domain you control with a
real mail server. The script keeps the unique `acceptance-<UUID>-a` and
`acceptance-<UUID>-b` local parts. It checks domain syntax before signup without
performing a DNS lookup or sending test mail. If unset, the domain remains
`example.com`. A provider that checks mail delivery may reject this reserved
default. The script never chooses a replacement or prints the address.

The optional existing-account mode still requires two dedicated password-enabled
accounts. Test A must have **no saved academic settings**; the script refuses to
overwrite existing settings and deletes only settings created by that run.
Existing profiles are read controls. Use no personal academic data in test accounts.

Review the draft diff before the first run. Confirm the API uses the same dev
project and is listening locally; start it with the commands already recorded in
the Stage 3 evidence branch. The API starts its own extraction workers. No browser
automation, portal integration, SQL seeding or privileged credential is used.

## Environment variables

The owner provides public dev configuration through process variables or an
explicitly selected public web environment file. Codex must not open or print its
values. The script itself reads that file only during owner execution with
`--web-env PATH`; imports and mocked tests never read real env files. There is no
automatic file discovery, process-environment mutation, variable interpolation
or configuration logging.

| Name                             | Meaning / owner source                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `ACCEPTANCE_ENV`                 | Explicitly select `dev` or `development`.                                                                    |
| `NODE_ENV`                       | Optional; `production` and `prod` are refused independently.                                                 |
| `ACCEPTANCE_ALLOWED_PROJECT_REF` | Exact dev project reference from Supabase project settings.                                                  |
| `ACCEPTANCE_SUPABASE_URL`        | Same dev project's HTTPS root URL from project settings.                                                     |
| `ACCEPTANCE_SUPABASE_ANON_KEY`   | Dev anon/publishable API key from project settings.                                                          |
| `ACCEPTANCE_API_URL`             | Local academic API root listener for full acceptance; default listener port 3001. Not required by auth-only. |
| `ACCEPTANCE_EMAIL_DOMAIN`        | Optional owner-selected mail domain for provisioning only. Process only, defaults to `example.com`.          |

`--web-env` accepts `.env`, `.env.local`, `.env.development` or
`.env.development.local` directly inside a `web` directory. Only these public
fields are consumed: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and an explicit
expected reference in `VITE_SUPABASE_PROJECT_REF` or
`ACCEPTANCE_ALLOWED_PROJECT_REF`. Process variables take precedence. API env files
are refused, and no other file fields become acceptance configuration. Dev mode
and production refusal remain process-controlled.

The expected project reference must be independently supplied; it is never
inferred from the URL being checked. The matching-ref and production guards run
before all network requests, and production refusal also precedes any file read.
Default provisioning does **not** require any `TEST_USER_*` variables. Only
`--existing-accounts` consumes `TEST_USER_A_EMAIL`, `TEST_USER_A_PASSWORD`,
`TEST_USER_B_EMAIL` and `TEST_USER_B_PASSWORD` from the process environment. Do not
put these optional credentials in command history, transcripts or env files.

The guard requires an exact 20-character project-reference hostname match, HTTPS
and no Supabase path/query/embedded credentials. The API must be a loopback root
URL. An elevated API key is rejected; only publishable or legacy anon-role keys
are accepted. An explicit dev selection and distinct account identities are
required. These checks run before any authentication or request. HTTP requests
have timeouts, refuse redirects and do not automatically retry writes. Passwords
and session tokens stay in process memory; output masks complete emails and never
prints response bodies, credentials, project URLs or stack traces.

From the Stage 3 checkout root, after owner approval and public dev configuration:

```powershell
# Auth only: provisions accounts, proves password sign-in and own-profile reads.
node scripts/acceptance/run.mjs --auth-only --web-env apps/web/.env.local
# Diagnostic only: at most one signup, even if A succeeds.
node scripts/acceptance/run.mjs --auth-only --account-a-only --web-env apps/web/.env.local
# Full acceptance creates a fresh pair and also uses the local academic API.
node scripts/acceptance/run.mjs --web-env apps/web/.env.local
# Optional path for existing password-enabled dedicated accounts:
node scripts/acceptance/run.mjs --auth-only --existing-accounts
# Owner-only M6 isolation followed by M7 with the same two password accounts
node scripts/acceptance/run.mjs --m7 --existing-accounts --web-env apps/web/.env.local
```

Omit `--web-env` when all public configuration comes from process variables.
Auth-only needs no local API listener; full mode still requires the API and its
process `ACCEPTANCE_API_URL`. Fixing authentication lets full mode proceed into
hosted fixture writes; auth-only deliberately stops before that. Both commands
are hosted operations: do not run them in CI or during PR preparation. Every
signup/sign-in session is signed out; the public key cannot delete accounts.

`--account-a-only` requires `--auth-only` and cannot be used with
`--existing-accounts`. It checks A's signup, sign-in and profile, closes issued
sessions and retains at most one account. It never attempts B or creates
academic fixtures. A successful diagnostic does not establish two-account
acceptance. Run only the command the owner has authorized.

Successful two-account provisioning ends with exactly:

```text
throwaway accounts retained by design: 2, run prefix <prefix>
```

On partial failure the count is truthfully 0, 1 or 2. A lost or malformed response
marks additional creation as unknown; the owner can inspect Auth users by run
prefix. No generated email, password or token is printed. Signup itself creates
accounts and may trigger profile creation even when confirmation blocks a session.
“No fixtures” means no timetable, settings, calendar, source or attendance test
rows, not zero Auth side effects. Existing-account mode creates no throwaways.

## Checks and output

Each check prints `PASS`, `FAIL` or `INCONCLUSIVE` with a short reason. Failures
and inconclusive checks give a nonzero exit status. Cleanup runs in `finally`
even after setup, upload or extraction failure. A successful mocked test run
does not establish hosted acceptance.

Signup/sign-in/profile failures show only the account label, stage, numeric HTTP
status, an allowlisted error category and one action. The classifier checks
`error_code` first, then `code`, so a numeric HTTP code cannot hide the Auth
category. For an unknown HTTP error it reports `other` and
`parsable error_code: yes` only when the JSON field is a nonempty string after
trimming. A missing, blank, non-string or unreadable field gives `no`. The
unknown value and response body are never printed. An unrecognized HTTP 429
still points to rate limits. Signup
without a session stops immediately before any academic fixture preparation,
including for confirmation-required, disabled signup, rate-limit and address
policy errors. No automatic retry or subsequent account signup follows a blocker.

- Authentication: default mode signs up each account, requires a session, proves
  fresh password sign-in with the same identity and reads its own profile ID.
  Auth-only prints separate A/B results and stops there. Full mode also checks
  API rejection of absent and malformed bearer tokens.
- Storage: A uploads the checked-in CSV through the real import API and reaches
  Ready; A reads byte-identical contents. B cannot read/delete that source through
  the API, download/list its object directly, or upload directly even into B's
  namespace, or overwrite A's object directly. B's direct delete must leave A's bytes intact; a successful empty
  deletion response alone is not proof of removal. A retires the source through
  the API and loses API/direct download access.
- Database: the inventory checks all 33 tables across six migrations. The
  Stage 3 runner probes 31 tables. The two D5 tables use a local transaction
  as described below. Except for the two sync tables, A must have a positive control
  row before B's zero-row read can pass. Every table receives forged-owner INSERT
  and cross-user UPDATE probes. Constraint errors do not count as authorization
  denials. A successful, empty RLS-filtered UPDATE counts only with an unchanged
  owner snapshot; unseeded sync writes require an authorization denial.
- M6 fixtures exercise the existing timetable RPC, CSV staging, PDF/OCR
  extraction, review of a synthetic **non-exam** holiday and revised-source
  comparison. M6 leaves the other candidates unreviewed. All fixture dates are synthetic.

### M7 academic workflows

`--m7` runs only after the full isolation checks pass. It reuses their two
accounts, run prefix, semester, section, timetable and cleanup ledger. Use the
dedicated password accounts above for the established owner workflow. Omitting
`--existing-accounts` selects the usual provisioning mode. Combining `--m7`
with `--auth-only` fails before network access. Run the local academic API with
its extraction worker available and allow the run to finish cleanup.

- **CSV** commits the three staged fixture classes, checks all 16 export
  columns against persisted rows and uploads the exact export. It updates
  those three matches using their revisions and skips the original M6 class.
  A final read checks identities, values and revision changes.
- **PDF** retires the M6 comparison first. On a fresh copy it verifies the
  page, quoted lines, exact dates and categories, accepts a holiday, confirms
  the synthetic MSE date and rejects the semester line. It checks both the
  stored decisions and the resulting event set. Official verification stays off.
- **OCR** scores the PNG against three distinct one-day ranges and categories.
  The threshold is **80%** (all three with this fixture). Lower recall prints
  the fraction and **INCONCLUSIVE** and exits nonzero after cleanup. A failed,
  partial, empty or timed-out extraction fails. A hard failure takes precedence.
  The score measures recall, so extra candidates do not raise it or lower it.
- **Re-import** moves the exam from February 9 to 11, 2028, adds a closure
  and withdraws the holiday. D4 compares against accepted events, so the
  previously rejected semester line is proposed again and rejected again.
  The run confirms the revised exam, checks the original IDs and repeats the
  upload to verify that the same batch and events remain without duplicates.
- **Deletion** merges holiday evidence from an additional PDF and deletes that
  copy with `keep`. The event must survive. It retires the revised and original
  PDFs with `delete` and requires an empty event set. A must be able to download
  the originals before retirement. A and B must both lose direct Storage access
  afterwards. Shared deletion requires complete live evidence tied to this
  run's sources, owner, semester and event prefix.
- **Limits** sends a 15,000,001-byte PDF built in memory and an unsupported
  text file. The API must return `413 file_too_large` and `422 invalid_document`
  respectively. Each reserved ID must have no source row, visible Storage
  listing or downloadable object. A rate limit or unrelated failure cannot pass.

### Reading M7 deletion results

After the API confirms deletion, the runner requests the same private object
as A, then B, before any wait. Requests never overlap. Each line identifies
the account, source ID, elapsed seconds, HTTP status and response byte count.
Only safe directives and outcomes from `cache-control`, `age` and
`cache-status` headers (including vendor variants) are shown. An unreadable
body has an unknown byte count. No raw bodies, request URLs or credentials
are printed. The original CSV also has a separate owner API download check.

[Supabase Smart CDN](https://supabase.com/docs/guides/storage/cdn/smart-cdn)
documents up to 60 seconds for deletion invalidation to propagate. Supabase
also describes authenticated responses tied to a still-valid access token.
The observed delay alone cannot establish its cause. M7 allows an additional
30 seconds for the owner's direct Storage check. The retired CSV API must
still deny the owner on its first check.

- The runner checks A and B at zero seconds and then every 10 seconds while
  A can still download the object, through 90 seconds. It always checks B
  on the poll that denies A. Each account can fail only once per object.
- A denial through 60 seconds passes when B was denied throughout. First
  denial after 60 and through 90 seconds still passes with a `WARN`. The
  elapsed time is the first observed denial, rounded to seconds.
- A success at 90 seconds fails with
  `SECURITY: deleted object still readable (persistent)`. Any successful B
  download fails with `CRITICAL: another account could read it`, even if
  later denied. Network errors and unrelated HTTP errors cannot prove denial.
- `PASS | Storage cleanup` records both accounts' denials. In Dashboard →
  Storage → `academic-sources`, check that the original at the exact owner's
  folder and source ID is absent. RLS can also hide an object that remains.

Final cleanup continues for other objects and retries unfinished retirements.
It does not probe a confirmed deletion twice. Check the exact object in
`MANUAL CLEANUP REQUIRED` even if access later stopped. Once deletion and
event retention pass, including a pass with a warning, the runner compares,
applies and repeats the revised PDF. If keeping the accepted events fails,
the runner reports `INCONCLUSIVE` with the reason
and names `M7 compare, apply and repeat revised PDF` in the summary. The
original failure still determines the run status.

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
M7 uses that same label for unexpected reads in the initial isolation probes.
Post-deletion downloads use the account-specific results above.
An accepted prohibited upload or evidence that it
was stored records **`FAIL | LIMIT NOT ENFORCED`**. M7 prints the manual
cleanup block for these failures even when automatic cleanup succeeds. Check
the exact identities for residual data and preserve the audit records.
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

- `attendance_marks` and `attendance_mark_history` are **local only**. An
  application user cannot erase attendance history. The hosted runner prints
  this limit and never creates marks. Run `node --test scripts/acceptance/coverage.test.mjs`
  for the inventory and simulated failures, and
  `pnpm exec vitest run supabase/tests/attendance-marks.test.ts` for the same
  probes against the in-memory SQL fixture. A creates and corrects a mark
  through `m4c_save_attendance`, then reads the mark, totals and both revisions.
  B must see none of A's data and cannot mark or correct A's classes. Both
  identities must receive authorization errors for direct writes. The fixture
  rolls back even on failure and verifies the original state.
- `sync_runs`: **read-isolation and write-denial only; seeded cross-user read not tested**.
- `sync_snapshots`: **read-isolation and write-denial only; seeded cross-user read not tested**.

Neither sync table is seeded. B reads with A's owner filter, and forged INSERT and
UPDATE attempts must be denied. Empty reads do not establish seeded cross-user
visibility. The script prints the same limitation for each table.

Source deletion's successful API contract reports the server-side removal, and
the script checks the tombstone and denied downloads. Because Storage read RLS
also hides retired objects, these user credentials cannot independently inspect
physical bucket absence after retirement or exclude hidden objects left by
rejected uploads. The owner must verify physical absence separately in Storage.
Browser authentication/persistence, visual UI acceptance and container
checks remain separate manual gates.

## Synthetic standalone fixtures

| File under `scripts/acceptance/fixtures/` | Content                                                                                                |  Bytes |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ | -----: |
| `acceptance-timetable.csv`                | Three synthetic classes, separate lab/theory entries, explicit attendance units, unknown faculty/room. |    245 |
| `acceptance-calendar-text.pdf`            | One text PDF page containing three synthetic academic events.                                          |  1,071 |
| `acceptance-calendar-ocr.png`             | Rendered image of that same synthetic PDF page.                                                        | 73,711 |
| `acceptance-calendar-revised.pdf`         | Changed MSE date, added closure, removed holiday and unchanged semester line.                          |  1,072 |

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
