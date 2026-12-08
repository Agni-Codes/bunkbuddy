# M4b final integration and release-readiness audit

Audit date: 8 December 2026. Scope: PRs #13–#19 and #24 at the recorded heads below. This audit is not a new feature milestone.

**Release assessment: NO-GO for production.** Local remediation and CI can establish code readiness. They cannot establish hosted Auth/Storage acceptance, a validated Linux container, approved resource/retention configuration or a safe merged release. No hosted Supabase access, migration, deployment, PR merge, closure or retarget is authorized or performed.

## 1. Exact dependency graph

Current main: 7c93b2ce89af3e9bbd4132e5a9a553283be5d0ff. M1 (#10) and M2 (#12, including the academic-rule work) are already in main; do not replay them.

| PR                | Current base branch              | Current head branch              | Audited head                             | Finding                                                                                                   |
| ----------------- | -------------------------------- | -------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| #13               | main                             | Agni-Codes-patch-1               | 1ed96c855dda9e8fa12cbfbc10dd5575847c24c1 | Canonical specification/docs; CHANGELOG conflict already exists. Its merge base is 0b865b4, before M1/M2. |
| #14               | main                             | feat/m3-design-shell             | 52fabac581ef74a8bd485968e5cce803d00943f6 | Actual premium M3 shell and explicitly labelled sample academic screens.                                  |
| #15               | main                             | feat/m4b-p1-timetable-foundation | 43d0ec26c66f77b1a5ca937d296881d6101b6528 | D1 foundation; forked from current main.                                                                  |
| #16               | feat/m4b-p1-timetable-foundation | feat/m4b-p2-manual-timetable     | 86c62e99f376219095cdabebf49f97fcbc754504 | P2 UI; creates a separate timetable shell.                                                                |
| #17               | feat/m4b-p2-manual-timetable     | feat/m4b-p3-sources-csv          | cf8c4734a07e238e4e22f2fba6f5d82506be1874 | D2, academic API, private originals and CSV.                                                              |
| #18               | feat/m4b-p3-sources-csv          | feat/m4b-p4-calendar-review      | 515e4691c8391eb6efb26c970e166cb75e80d310 | D3 extraction/review, evidence and accepted events.                                                       |
| #19               | feat/m4b-p4-calendar-review      | feat/m4b-p5-calendar-reimport    | 22d30b560a8ca5112032ab214189d4814885575f | D4 revised-source comparison/history; two commits, including CI timing correction.                        |
| #24               | feat/m4b-p5-calendar-reimport    | feat/m4b-p6-unified-calendar     | b2a0a2e70480ac604749659a2e75470618d84162 | P6 projection/calendar; does not contain #14.                                                             |
| Audit remediation | feat/m4b-p6-unified-calendar     | fix/m4b-release-integration      | See this PR                              | Actual M3 shell integrated with P1–P6; settings/auth race guards and scoped tooling fixes.                |

All eight requested PRs were open/unmerged at audit. Existing branch relationships are unchanged. The repository allows **squash merge only**; merge commits and rebase merging are disabled.

No P1–P6 database milestone is absent from #24: the migrations form one sequence, and P6 reuses P1 recurrence rather than replacing it. The integration gap is M3: P2/P6 use a parallel shell, and their App retains the bootstrap Overview. #13's canonical root specification is also absent from the unmerged M4b stack. M3's sample data is preview functionality, not a database-backed student performance dashboard; that distinction must remain visible.

## 2. Proven visual and integration defects

The reported screenshots are consistent with #24's source, not merely a stale screenshot or a signed-out fallback:

- App's root route renders the plain bootstrap heading, links and button with no M3 stylesheet/layout.
- The Settings route mounts AcademicSettings directly outside either shell.
- The JSON editor itself is intentional M2 functionality. Canonical specification section 6.9 explicitly retains validated personal JSON overrides and defers structured forms. Replacing or removing it would lose functionality.
- P6 WorkspaceShell is the P2 shell, not #14's M3 application shell.

Remediation reuses #14's actual App layout, CSS, icons, preferences, preview screens and tests. It adds Timetable and Calendar to that one navigation, one topbar and one theme/account/query context. M4b WorkspaceShell becomes a content-only adapter. Overview retains labelled sample metrics; real timetable/calendar/settings data never gets replaced by those samples.

Settings now opens in M3 appearance/account chrome, with the existing rules editor revealed explicitly as advanced configuration. Schema validation, editable weights/boundaries/MOOC/SEGC-V, provenance and revision-aware persistence remain. A generation/identity guard prevents delayed loads/saves from repopulating another account or signed-out editor state. A failed saved-rule read keeps saving disabled and offers retry.

Integration tests also caught and fixed short-window sidebar overflow and signed-in narrow/tablet header overflow after adding real routes/account actions, and a lazy-navigation transition that could leave the previous route's controls underneath the new heading. Navigation remains reachable, and keyed route boundaries show loading state during lazy transitions.

## 3. Merge simulation and exact release sequence

These are future owner actions, not actions performed in this audit.

Read-only git merge-tree simulations found:

- Current main + #13: CHANGELOG.md conflict.
- #13 + #14: CHANGELOG.md conflict.
- #14 + #15: CHANGELOG.md conflict.
- #14 + any of #16, #17, #18, #19, #24: conflicts in CHANGELOG.md, apps/web/package.json, apps/web/src/App.test.tsx, apps/web/src/App.tsx and pnpm-lock.yaml.

A clean GitHub mergeability flag for a stacked PR does not prove that it integrates M3: its current base does not contain M3. Fixing only textual conflicts will not detect duplicated chrome or a lost route.

Recommended order: **#13 → #14 → #15 → #16 → #17 → #18 → #19 → #24 → audit remediation**.

1. Update #13 against latest main. Resolve CHANGELOG by preserving the M1/M2/current-main entries and the specification entry. Preserve the exact canonical filename and reviewed provisional-rule wording. Run checks, review and squash merge only when separately authorized.
2. Update #14 against post-#13 main. Preserve the complete canonical specification/docs and M3 implementation; combine CHANGELOG entries. Test all existing M3 screens before an authorized squash merge.
3. **Only after both #13 and #14 have reached main, update #15 against that latest main.** Preserve the D1 migration byte-for-byte. Resolve its CHANGELOG entry; rerun M2/D1 tests and the now-present M3 checks. Then the owner may squash merge #15.
4. Because squash commits have new identities, replay only each child's own commits onto the new main. Record/verify the old cut before every rewrite. Use rebase --onto, not a naive rebase that may replay ancestor migrations.
5. Update each child, resolve its conflicts, run all checks and review it before the next separately authorized squash merge. Do not update all child heads in parallel.
6. Finally replay this remediation onto the updated #24 result. It currently ports M3 assets so its isolated preview can be tested; after #14 is in main, keep a single canonical copy and reconcile add/add or App/style conflicts. Retain the integrated route/context bridge and auth safeguards.

| Child to update after parent squash | Old parent cut to exclude                |
| ----------------------------------- | ---------------------------------------- |
| #16                                 | 43d0ec26c66f77b1a5ca937d296881d6101b6528 |
| #17                                 | 86c62e99f376219095cdabebf49f97fcbc754504 |
| #18                                 | cf8c4734a07e238e4e22f2fba6f5d82506be1874 |
| #19                                 | 515e4691c8391eb6efb26c970e166cb75e80d310 |
| #24                                 | 22d30b560a8ca5112032ab214189d4814885575f |
| Audit remediation                   | b2a0a2e70480ac604749659a2e75470618d84162 |

For example, after #15 is squash-merged, replay #16 with: git rebase --onto origin/main 43d0ec26c66f77b1a5ca937d296881d6101b6528 feat/m4b-p2-manual-timetable. Re-read remote heads first, keep recovery refs and use force-with-lease only for an explicitly approved branch update. Repeat with the recorded cuts. No existing PR is retargeted in this audit.

Conflict-resolution rules:

- App: retain M3 layout/routes and add only the package's available real route; never choose the bootstrap App wholesale. Do not import Calendar before P6 exists.
- package.json: retain M3 Tailwind tools and P2 Query/Zod dependencies. Keep reviewed security pins at final reconciliation.
- pnpm-lock.yaml: regenerate with the pinned pnpm version after resolving manifests; never combine lockfile conflict markers manually.
- App.test/e2e: test the real shared shell, account-backed views and explicit preview labels; do not restore assertions for the old bare root.
- CHANGELOG/runbook/spec: retain every package entry and canonical references. Review automatically merged runbook append sections too.
- AcademicSettings/main.tsx: automatic textual merges still require singleton auth, PKCE, route redirects, private-state clearing and editor persistence tests.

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

Final development audit: **one moderate advisory**, the legacy glob 7 path; no critical/high/low findings. Production audit remains zero. Keep Lighthouse on trusted local build output, no attacker-controlled cwd/ignore rules or exposed Chrome debugging ports. The reviewed chrome-launcher/rimraf cleanup path does not supply the vulnerable absolute-ignore option; this is a narrowed exposure assessment, not a guarantee that glob 7 is generally safe. An upstream LHCI/launcher update or reviewed backport is preferable; a major launcher/glob override needs separate compatibility testing. Owner acceptance or upstream resolution remains explicit.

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

Blockers: outstanding squash/rebase/conflict sequence; unverified hosted migration/Auth/Storage/cleanup acceptance; no Linux container execution here; host resource/egress/retention configuration; explicit scope acceptance for sample Overview; owner decision on the remaining development glob advisory. No new official academic dates/rules, TCS work, live calendar sync or automatic publication is authorized.

See the PR verification results for lint, types, coverage, browser and Lighthouse evidence. Local tests use real migrated SQL with test-only Auth/Storage transport; they are not presented as hosted Supabase acceptance.

## 8. Local verification evidence

### Lint

pnpm lint passes.

### Typecheck

pnpm typecheck passes.

### Unit and database tests

181 tests in 24 files pass, including the four new complete-schema RLS/privilege/replay/recovery checks. Core line coverage remains 100%. The tracked overall line result is approximately 88%; the newly integrated M3 App has extensive browser coverage rather than equivalent Vitest DOM coverage. No coverage exclusions were added to hide that difference.

### Build and JavaScript budget

Production build passes. Initial gzip JavaScript is approximately 100 KB against the existing 180 KB limit; fonts are loaded once by M3.

### Browser

All 26 tests pass, including restored M3 keyboard/responsive tests, P1–P6 real-database workflows and four new integration/auth/rules tests. The last inspected account-card/identity copy changes also pass the affected integration tests.

### Lighthouse

All configured aggregate assertions pass on three public Overview runs, with performance/accessibility scores 100/100. Median LCP is about 755 ms, CLS about 0.00035 and the legacy input-latency proxy 93 ms (one run was 107 ms; the configured aggregate passes). This is not an authenticated-calendar or real-device INP measurement.

### Runtime package and dependencies

Local production-only PDF extraction, rendering, packaged offline OCR, API liveness and test-source exclusion pass. Peer dependency checks are clear. Production audit has zero findings; the full audit retains only the one documented moderate legacy glob advisory. Docker execution and hosted acceptance remain unverified.

Required remote CI status is recorded in this remediation PR; no Vercel preview deployment is authorized for its branch.
