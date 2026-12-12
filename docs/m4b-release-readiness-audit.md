# M4b final integration and release-readiness audit

Original audit: December 8, 2026. Integration status refreshed December 12, 2026 (Asia/Calcutta) against main 862a4eb37c772726c62f5b185fcce8ee83090ad0. This is audit remediation, not a new feature milestone.

**Production assessment: NO-GO until hosted acceptance and deployment gates are completed.** Repository integration through #24 is merged. This PR's remaining hardening requires current-head CI and owner review; it performs no PR merge, hosted Supabase access/change, migration application or deployment.

## 1. Current merged dependency graph

M1 (#10) and M2 (#12, including the academic-rule work) are already merged. Do not replay them. The canonical specification is BunkBuddy_Codex_Build_Spec.md; retain its provisional academic-rule provenance.

| PR                                                     | Scope                        | Current state                               | Squash commit                            |
| ------------------------------------------------------ | ---------------------------- | ------------------------------------------- | ---------------------------------------- |
| [#13](https://github.com/Agni-Codes/bunkbuddy/pull/13) | Canonical specification      | Merged                                      | 4d1aad76e5cdf799a65b3640956970149af80f2d |
| [#14](https://github.com/Agni-Codes/bunkbuddy/pull/14) | M3 premium shell             | Merged                                      | 03777f5a5c38c331dcddf824e9a4085e7857ebcc |
| [#15](https://github.com/Agni-Codes/bunkbuddy/pull/15) | P1 / D1                      | Merged                                      | 5dd9f2145c5f0e3215733297972c75ad7fcc8b32 |
| [#16](https://github.com/Agni-Codes/bunkbuddy/pull/16) | P2 manual timetable          | Merged                                      | 3fce6ff021054f37bb4ac4a8a2a392bd2227af82 |
| [#17](https://github.com/Agni-Codes/bunkbuddy/pull/17) | P3 / D2 sources and CSV      | Merged                                      | c340ad6e0c51a2f58f5297eb2bd2e0d7f7425c3f |
| [#18](https://github.com/Agni-Codes/bunkbuddy/pull/18) | P4 / D3 extraction review    | Merged                                      | 7e7c8ee5189b12d6d59327152f4f45c2cc6f5568 |
| [#19](https://github.com/Agni-Codes/bunkbuddy/pull/19) | P5 / D4 re-import            | Merged                                      | 0bd35c5410f7a551b2e0f564d183d664153dc82c |
| [#24](https://github.com/Agni-Codes/bunkbuddy/pull/24) | P6 unified calendar          | Merged                                      | 862a4eb37c772726c62f5b185fcce8ee83090ad0 |
| [#26](https://github.com/Agni-Codes/bunkbuddy/pull/26) | Startup/Lighthouse hardening | Merged                                      | c34f4080e50fddf5c26c07bef1ace8daa6665c95 |
| [#25](https://github.com/Agni-Codes/bunkbuddy/pull/25) | Remaining audit hardening    | Rebased for review; not merged by this task | See current PR head/checks               |

The original December 8 graph recorded #13–#19/#24 as open and #24 as missing M3. Those were historical findings, superseded by the merged sequence above. Main already contains one professional M3 shell, advanced academic-rule access and the P1–P6 application. Labelled sample Overview/performance data remains distinct from private timetable/calendar/settings records.

## 2. Remaining remediation and preserved behavior

The originally unstyled Overview, standalone Settings page and duplicate timetable/calendar shell have been resolved by the parent merges. PR #25 retains only distinct hardening: shared-account Settings sign-in/summary and redirect, identity/generation guards for in-flight rule saves, abortable/retryable rule loads, scoped dependency patches, production-package boundaries, runtime smoke checks and release regression tests.

Preserve main's single account/query context, root theme, Calendar integration, command-palette focus/StrictMode behavior, lazy screens/account boot, lightweight display formatting and cooperative initial render. Keep all existing numeric budgets and worst-run FID aggregation. The M2 JSON editor, configurable/provisional academic rules and revision-aware persistence remain; structured rule forms are later work.

## 3. Completed parent integration and current rebase provenance

The owner has completed #13 → #14 → #15 → #16 → #17 → #18 → #19 → #24, with #26 startup hardening merged before the later M4b integrations. These merges are prerequisites already satisfied, not instructions to restart that sequence.

For #25, the audited original parent cut is b2a0a2e70480ac604749659a2e75470618d84162. Its own original commits are fe49c60872890d11d026438cc45dc090e6bb3c97 and 66ea3045047eeeaed556d8c35d5de74093c0e11a. Replay only that range onto current main with rebase --onto; exclude all parent commits and migrations.

Conflict resolution preserves current main's specification/docs, App rendering/performance safeguards, provider/context split, theme and existing browser assertions. Redundant M3 asset copies and appearance bridges are not reintroduced. Regenerate any lockfile conflict with pnpm install after resolving manifests; never hand-merge it. Retarget only #25 to main and use exact force-with-lease protection for its branch update. No other PR is changed.

LHCI is pinned to the reviewed 0.16.1 patch; both this patch and main's 0.16.0 resolve Lighthouse 13.6.0. The inherited three-run count, pessimistic aggregation and **100 ms max-potential-FID** assertion remain unchanged. Tool behavior and measured reports must be inspected; a changed behavior requires reporting numbers and stopping, not relaxing a budget.

## 4. Database, migration and rollback readiness

Apply only in a separately approved development environment first, through the migration runner's version history:

| Order  | File                                      | Dependency and purpose                                                                                       |
| ------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 0      | 202612050001_initial.sql                  | Existing M2 baseline, ownership candidate keys, settings and triggers. Do not replay if recorded as applied. |
| 1 / D1 | 202612060001_m4b_timetable_foundation.sql | Sections, versions, entries, recurring exceptions, revision history and authenticated save RPC.              |
| 2 / D2 | 202612060002_m4b_sources_csv.sql          | D1 plus private academic-sources bucket, source lifecycle and atomic CSV staging/commit.                     |
| 3 / D3 | 202612060003_m4b_calendar_review.sql      | D2 plus extraction leases, candidate review, canonical events/evidence and source retirement.                |
| 4 / D4 | 202612070001_m4b_calendar_reimport.sql    | D3 plus source families/versions, comparison decisions, active/withdrawn status and canonical history.       |

P6 and this audit add no migration. D4 changes the active-event identity index and wraps the old P4 acceptance function; do not run an older deletion/review API blindly against D4 data. Check the target PostgreSQL supports the used features, including NULLS NOT DISTINCT and column-specific SET NULL actions.

The files are transactional, ordered migrations, **not idempotent raw SQL scripts**. New tests prove repeated raw execution fails on existing objects and rolls back without losing the existing schema. The migration runner must record versions exactly once. Failed transactional application can be retried after diagnosing/rolling back the failed transaction; an already-recorded migration must not be reissued as raw SQL.

Local real-SQL audit confirms all 20 M4b tables have RLS and no direct authenticated table mutations. Ownership is part of composite foreign keys. Security-definer functions pin an empty search_path; anonymous callers cannot invoke mutation functions. D1's authenticated save RPC derives auth.uid, protects relationship/revision identity and records history. D2–D4 mutation RPCs remain service-only and receive a verified owner from the API.

The bucket is private, limited to 15,000,000 bytes and allowed content types. Restrictive Storage policies block cross-user reads and untrusted writes even alongside the deliberately broad policy in the test fixture. API validation, not browser MIME claims, decides accepted bytes. No public/signed URL is produced by BunkBuddy.

Deletion first retires metadata and revokes read access, then cancels extraction and removes the object through the Storage API. Keep/Delete accepted-event decisions require reviewed revisions; retained events get provenance tombstones with raw evidence removed. Upload leases, cleanup_failed and retained deletion tombstones support retries after crashes or late uploads. SQL and object storage are not one transaction. Run cleanup on a host scheduler; do not SQL-delete storage.objects or mistake a tombstone for proof that every backup was erased.

Recovery:

- Prefer a forward fix and a D4-compatible API once real records exist. Stop uploads/extraction/reviews while reconciling inconsistent deployment versions.
- Back up Postgres and private originals together, including their identity/checksum manifest. Rehearse restore and define backup expiry.
- Schema down scripts are destructive development tools, not a production application rollback. On an empty disposable database, reverse D4 → D3 → D2 → D1; the new audit test verifies reversal and rebuild while M2 remains.
- D4 refuses existing family/comparison/non-baseline-history/withdrawn-event state (D3 baseline snapshots alone are permitted); D3 refuses extraction/events; D2 refuses source/import/object data and requires Storage API cleanup first. D1 has no data-emptiness guard and must never be run over retained user data. Never add CASCADE to force these scripts.
- UI rollback alone is possible while preserving the D4-aware API and data. Do not deploy an older P3 deletion route that cannot confirm D3/D4 dependencies.

Hosted state, actual migration history, policies, backups and Auth URLs were intentionally not inspected.

## 5. API and container release requirements

The API uses Supabase Auth getUser(token), not trust in a decoded user ID. The verified owner is injected into service RPCs; request bodies cannot choose a reviewer/official-verification actor. Service credentials stay on the Node service. CORS is an exact origin allowlist with credentials disabled; CLI/no-Origin clients still require bearer authentication. API responses and private previews use no-store/private. Logs discard raw document text, request bodies, credentials and child stdout/stderr.

Use a long-running Node 24 container/service. Extraction continues after HTTP 202 and is not a request-scoped Vercel function. Package TS source, worker.mjs, PDF.js assets, English OCR model, native canvas/sharp and the tsx loader. Local packaging also found transitive core/shared unit-test sources shipped because those packages had no file boundary. The remediation excludes tests/fixtures while preserving runtime TS and shared institution templates. The production-only package smoke asserts that boundary alongside actual PDF/render/offline OCR and health. The Dockerfile produces a production-only runtime and runs as node; .dockerignore excludes secrets, Git, dependencies and test/build outputs.

Enforce, then measure, host CPU/RAM/PID limits, native-worker process cleanup, request size/timeouts and outbound restrictions. Node's 256 MB worker heap is not a native memory sandbox. The child has a fresh minimal environment and disabled main-worker fetch; operating-system egress isolation remains a host responsibility.

Current code bounds: 15 MB file; 40 pages; 20 million input pixels; 4 million render pixels; 50,000 text characters/page and 500,000 total; 300 candidates; 120-second extraction and 30-second page-render deadlines. One extraction and one render may coexist per process. Upload validation allows two concurrent jobs. API limits are 120 requests/minute, 10 uploads/minute and 5 extractions/minute at defaults. Confirm aggregate limits when scaling replicas. Restarts abandon in-memory work; database deadlines reject stale completion and retries remain explicit.

The local production-only package passes digital PDF extraction, PNG preview, offline English OCR, HTTP liveness and exclusion of test/fixture sources through scripts/check-academic-runtime.mjs. For reproduction, package to test-results/academic-runtime with the existing pnpm deploy --prod --legacy command, enter that local directory and run node --import ./node_modules/tsx/dist/loader.mjs ../../scripts/check-academic-runtime.mjs . (This is local packaging, not a hosted deployment.)

A Docker engine is unavailable on this workstation. A production-only package smoke is useful evidence but is not a Linux image/cgroup/egress test. That remains a release blocker. Healthz proves process liveness, not successful migrations or private Storage access.

### Configuration worksheet

These approved-origin worksheet values are documentation placeholders, not additional runtime environment variables.

| Setting / placeholder                                | Required action before release                                                                                                                                          |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| APPROVED_WEB_ORIGIN                                  | Confirm the production origin and separately approved development origin. Do not trust every preview domain.                                                            |
| APPROVED_API_ORIGIN                                  | Provision the separate HTTPS API host; match frontend and API release versions.                                                                                         |
| VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY           | Public project settings only. Never place a service key in any VITE variable.                                                                                           |
| VITE_ACADEMIC_API_URL                                | Set the approved HTTPS API base and rebuild the frontend.                                                                                                               |
| SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY             | Server secret store only, for the same approved project. Rotate if ever exposed.                                                                                        |
| ACADEMIC_ALLOWED_ORIGINS                             | Comma-separated exact trusted scheme/host/port origins, no paths or broad wildcards.                                                                                    |
| ACADEMIC_API_PORT                                    | Bind behind the trusted HTTPS ingress; default 3001.                                                                                                                    |
| ACADEMIC_CLEANUP_SCHEDULE                            | Configure the host scheduler to run the existing cleanup command; the env placeholder alone schedules nothing.                                                          |
| APPROVED_RESOURCE_LIMITS / APPROVED_RETENTION_POLICY | Owner signs off measured container limits, document deletion, cleanup retries and backup expiry.                                                                        |
| Supabase Auth Site URL                               | Approved production web origin.                                                                                                                                         |
| Supabase Auth Redirect URLs                          | Approved origin root, /settings, /timetable and /calendar; include only separately approved local/development equivalents.                                              |
| Vercel                                               | pnpm 11.25.0, Node 24, existing root build/output paths and SPA rewrites. Build no SQL and inject no service-role secrets.                                              |
| PORTAL_SYNC_ENABLED                                  | Keep false; TCS, scraping, cookies and sessions remain deferred.                                                                                                        |
| APPROVED_SAMPLE_OVERVIEW_SCOPE                       | Confirm that a limited M4b release may show clearly labelled M3 sample Overview/attendance/performance/planner screens. Real student performance wiring is not claimed. |

The audit branch alone disables automatic Vercel deployment through git.deploymentEnabled, honoring the no-deployments instruction. Other branches keep their existing behavior. See [Vercel's branch deployment configuration](https://vercel.com/docs/project-configuration/git-configuration#git.deploymentenabled).

## 6. Dependency investigation

Baseline lockfile: 11 development advisories (1 critical, 4 high, 6 moderate); production audit zero. The following grouped paths account for every finding.

| Advisory                                                                               | Locked package               | Relevant path and applicability                                                                                                                                                                                                                                                                                                                                                                 | Remediation                                                                               |
| -------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [Critical Windows batch injection](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)  | cross-spawn 7.0.6            | ESLint and its TypeScript plugin paths; Windows tooling can spawn .cmd with attacker-controlled arguments. Not in web/API runtime. Actual ESLint call sites include optional config-inspector/initialization and environment-info subprocesses; ordinary linting does not pass uploaded document names into these spawns. Windows command/config/PATH input remains the relevant tool boundary. | 7.1.1, also closing the two newer related advisories.                                     |
| [High quote/backslash injection](https://github.com/advisories/GHSA-m6qr-m48x-3xhh)    | cross-spawn 7.0.6            | Same ESLint paths and Windows preconditions.                                                                                                                                                                                                                                                                                                                                                    | 7.1.1.                                                                                    |
| [High command-string injection](https://github.com/advisories/GHSA-w3gc-668g-rf8f)     | cross-spawn 7.0.6            | Same paths; non-plain command strings are unsafe.                                                                                                                                                                                                                                                                                                                                               | 7.1.1 rather than stopping at 7.1.0.                                                      |
| [High wildcard compile cost](https://github.com/advisories/GHSA-cf2h-pxjq-68xw)        | minimatch 11.0.1 / 11.0.5    | ESLint, typescript-estree and Lighthouse/Sentry/glob; crafted patterns can exhaust tooling. Product uploads never become glob patterns.                                                                                                                                                                                                                                                         | 11.0.10; same major as already resolved tooling.                                          |
| [Moderate escape mismatch](https://github.com/advisories/GHSA-c859-jr93-m5j4)          | minimatch 11.0.1 / 11.0.5    | Same development paths.                                                                                                                                                                                                                                                                                                                                                                         | 11.0.10.                                                                                  |
| [Moderate cache growth](https://github.com/advisories/GHSA-hqmv-qgp3-jx75)             | minimatch 11.0.5             | Same development paths; untrusted repeated patterns are the precondition.                                                                                                                                                                                                                                                                                                                       | 11.0.10 also closes the later low-severity proto-key issue in intermediate 11.0.8/11.0.9. |
| [High automatic-pong memory growth](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) | ws 8.22.1                    | LHCI → Lighthouse → Puppeteer; hostile WebSocket peers can exhaust a tool process. Debugging ports are not public product endpoints.                                                                                                                                                                                                                                                            | 8.23.0, same major.                                                                       |
| [Moderate FTP parser crash](https://github.com/advisories/GHSA-5pm8-86m8-9m6r)         | basic-ftp 6.2.1              | LHCI/proxy-agent/PAC/get-uri; requires FTP/proxy input. No product FTP path.                                                                                                                                                                                                                                                                                                                    | 6.2.4.                                                                                    |
| [Moderate CR/LF crash](https://github.com/advisories/GHSA-r4jh-29pc-gfqr)              | basic-ftp 6.2.1              | Same tool-only FTP/proxy chain.                                                                                                                                                                                                                                                                                                                                                                 | 6.2.4.                                                                                    |
| [Moderate ignore-expansion bound](https://github.com/advisories/GHSA-qxr8-q827-836c)   | glob 14.0.4                  | Lighthouse → Sentry bundler plugins; hostile glob ignore patterns.                                                                                                                                                                                                                                                                                                                              | 14.0.6, same major.                                                                       |
| [Moderate absolute-ignore bypass](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g)   | glob 14.0.4 and legacy 7.2.3 | 14 through Sentry; 7 through LHCI → chrome-launcher 0.13 → rimraf 3. Advisory's demonstrated reproduction is on 14; the registry also flags 7.                                                                                                                                                                                                                                                  | 14 patched. Legacy 7 remains; do not force 14 into rimraf 3.                              |

The existing broad basic-ftp/minimatch tooling overrides are advanced to fixed patches; no additional major range is forced into the legacy glob path. LHCI moves only from 0.16.0 to the verified 0.16.1 upstream patch, which also resolves the pre-existing proxy-agent peer mismatch. All changes are locked and tested; there is no broad pnpm update.

Dependency audit rechecked on December 12, 2026: **one moderate advisory**, the legacy glob 7 path; no critical/high/low findings. Production audit remains zero. Keep Lighthouse on trusted local build output, no attacker-controlled cwd/ignore rules or exposed Chrome debugging ports. The reviewed chrome-launcher/rimraf cleanup path does not supply the vulnerable absolute-ignore option; this is a narrowed exposure assessment, not a guarantee that glob 7 is generally safe. An upstream LHCI/launcher update or reviewed backport is preferable; a major launcher/glob override needs separate compatibility testing. Owner acceptance or upstream resolution remains explicit.

## 7. Release acceptance and remaining blockers

Before any production release, repeat these in an approved development project and with two real accounts:

1. Apply recorded migrations in order and verify version history; never repeat raw SQL. Rehearse backup/restore and confirm private bucket/roles.
2. Complete real email/PKCE sign-in from root, Settings, Timetable and Calendar on desktop and mobile. Confirm exact redirects, refresh and sign-out. Local synthetic Auth is not proof of hosted email delivery or provider configuration.
3. Create two semesters/sections; verify private timetable CRUD, unknown faculty/room, explicit units, revision conflicts, duplicate/conflict warnings and separation from recorded attendance.
4. Verify recurring closures, cancellations and cross-week replacement classes in Today/Week/Month, timezone/DST/date bounds and filters. Confirm no hidden candidate becomes a confirmed event.
5. Save personal rules, reload/second-device persistence and stale-write protection. Switch accounts and sign out during an in-flight read/save; no prior user's draft or status may reappear.
6. Upload real approved PDF/PNG/JPG/JPEG examples under 15 MB and reject oversized/spoofed files server-side. Confirm other accounts cannot read objects, metadata, evidence or API records.
7. Review extracted uncertain/ambiguous dates beside evidence; require explicit exam-date confirmation. Test rejection/defer/merge, same-byte idempotency, manual correction preservation and P5 accepted revisions.
8. Retire sources during extraction, keep/delete accepted events explicitly, simulate failed physical cleanup, run reconciliation and verify private access is denied immediately. Check backup retention separately.
9. Run the exact production Linux image with packaged OCR/PDF assets and production-only dependencies; test digital and scanned input, page preview, timeout, memory/CPU/PID/egress controls, restart and stale-worker rejection.
10. Verify approved origins can call the API; untrusted browser origins receive no CORS authorization, and missing/invalid/expired tokens cannot read private data. Confirm no service key, request body, file contents or credential reaches bundles/logs.
11. Check all routes, one sidebar/topbar, active navigation, keyboard search/drawer/dialogs, reduced motion, theme persistence, loading/error/empty states and 320/390/768/1440 px layouts.
12. Freeze the reviewed merged main SHA, rerun required CI on that actual integration and record the release tag, image digest, API/frontend versions and recovery owner. Do not infer release readiness from isolated PR CI.

Production blockers: hosted migration/Auth/Storage/cleanup acceptance remains unverified here; Linux container execution is unverified; host resource/egress/retention configuration, sample Overview scope and owner acceptance or upstream resolution of the remaining development glob advisory still require release decisions. The parent squash/rebase chain is complete through #24. No new official academic dates/rules, TCS work, live calendar sync or automatic publication is authorized.

See the PR verification results for lint, types, coverage, browser and Lighthouse evidence. Local tests use real migrated SQL with test-only Auth/Storage transport; they are not presented as hosted Supabase acceptance.

## 8. Current verification evidence

The rebased local integration passes lint, typecheck, 183 unit/API/database tests in 25 files, production build and the unchanged JavaScript budget. Core line coverage remains 100%; tracked overall lines are 86.49%. All 27 browser tests pass, including shared Settings access, rule persistence/stale-save/sign-out isolation, load retry, private-route email redirects and responsive navigation. Initial JavaScript is 90,331 bytes gzip against the unchanged 180,000-byte limit.

Local LHCI 0.16.1 reports max-potential-FID values **16 / 16 / 81 ms**, all within 100 ms. Both CLI versions resolve Lighthouse 13.6.0. A same-report compatibility check confirms identical assertions for the configured no-hash page, including rejection of a synthetic 101 ms FID value by both versions. CLI 0.16.1 distinguishes requested hash routes in URL grouping; the owner explicitly accepted that difference for this task. Do not relax the configured thresholds or worst-run aggregation.

The [PR #25 checks](https://github.com/Agni-Codes/bunkbuddy/pull/25/checks) identify the exact pushed head. Remote CI and every Lighthouse value are recorded in the PR verification report. If a remote FID value exceeds 100 ms, rerun that job once and retain/report both attempts; do not alter budgets or configuration.

Run scripts/check-academic-runtime.mjs against a locally packaged production-only academic API folder using its packaged tsx loader. Its PDF extraction, rendering, offline OCR, API health and exclusion-of-test-sources results are recorded in the PR report. This local packaging/smoke operation is not a service deployment or proof of a production Linux container/hosted Supabase acceptance.

Dependency audit: production zero findings; full workspace one moderate legacy glob finding. It is **pre-existing on main**, not introduced by #25: both locks contain the same glob 7.2.3 integrity and the LHCI → chrome-launcher 0.13.4 → rimraf 3.0.2 → glob path. The LHCI parent advances from 0.16.0 to 0.16.1 while that legacy path remains. No major glob override is forced into rimraf 3.
