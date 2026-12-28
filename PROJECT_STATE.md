# BunkBuddy project state

Stage 3 status — December 23, 2026 (Asia/Calcutta). The owner reported M6 PASS (218/218) on hosted dev. M5 remains partial and M7 is planned. The [latest Stage 3 evidence](#stage-3-acceptance-evidence--december-23-2026) records the scope and limits of that result.

Stage 3 baseline — December 16, 2026 (Asia/Calcutta). The worktree was clean apart from the A1/A2 evidence, committed on `stage3/evidence` (`6224d19`), based on `origin/main` `6e1ff81`. Hosted acceptance was pending at that point. The milestone, Lighthouse and browser smoke notes below preserve the earlier record.

## Verified integration baseline

| Item                                                      | Verified state                                                                                                                                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Latest main                                               | `4a9761304a1cf583fec3ea3a29ca8a72994d8ce0`                                                                                                                                     |
| PRs #13–#19, #24 and #26                                  | Squash-merged; the canonical specification, M3 shell, M4b P1–P6 and startup optimizations are in main.                                                                         |
| [PR #25](https://github.com/Agni-Codes/bunkbuddy/pull/25) | Squash-merged as `4a9761304a1cf583fec3ea3a29ca8a72994d8ce0`; integration hardening, dependency patches and refreshed release documentation are in main.                        |
| Hosted acceptance                                         | Not established by these merges. Follow the existing [release-readiness audit](docs/m4b-release-readiness-audit.md) and [runbook](docs/runbook.md) for owner-approved rollout. |

## Current task: Lighthouse aggregation only

The new branch starts from the main SHA above and changes only `lighthouserc.json`, this record and `CHANGELOG.md`. It contains no application, workflow, dependency or migration changes.

| Assertion                | Existing numeric budget | Requested aggregation |
| ------------------------ | ----------------------- | --------------------- |
| Performance              | Minimum score 0.9       | median-run            |
| Accessibility            | Minimum score 0.9       | median-run            |
| Largest contentful paint | Maximum 2,000 ms        | median                |
| Cumulative layout shift  | Maximum 0.1             | pessimistic           |
| Max potential FID        | Maximum 100 ms          | median                |

Collection increases from three to five measurements. The FID gate moves from worst-of-3 to median-of-5; up to two measurements above 100 ms can therefore pass the aggregate gate. This changes the sampling policy without changing the numeric threshold or establishing real-device input latency. No warm-up step or total-blocking-time assertion is added.

## Evidence and verification gate

- PR #19 [first attempt](https://github.com/Agni-Codes/bunkbuddy/actions/runs/48943164742/attempts/1): FID 16 / 150 / 16 ms, failed. The same-head [rerun](https://github.com/Agni-Codes/bunkbuddy/actions/runs/48943164742/attempts/2): 16 / 16 / 16 ms, passed.
- PR #25 [first attempt](https://github.com/Agni-Codes/bunkbuddy/actions/runs/48950285785/attempts/1): FID 16 / 16 / 153 ms, failed. Its single [Lighthouse-job rerun](https://github.com/Agni-Codes/bunkbuddy/actions/runs/48950285785/attempts/2): 16 / 16 / 16 ms, passed; the other CI jobs had already passed.
- Run the complete CI workflow three times on the new PR's same head. Preserve all five raw FID values and the overall result for each attempt before rerunning. The linked PR checks and retained reports, rather than this pre-run record, establish the results.
- Before any owner-approved squash merge, require verify, e2e, lighthouse and secrets-scan to pass and inspect the three-file diff. Do not merge as part of this task.

The root specification's input-latency target remains unchanged. This explicitly requested sampling-policy change supersedes the earlier worst-run FID gate; the older audit and changelog describe their historical settings.

## Remaining release work

Hosted Supabase migrations, Auth/Storage acceptance, academic API/container deployment, source cleanup and production manual acceptance remain separate owner work. The inherited development-only glob finding remains documented in the merged audit; this task does not change dependencies.

TCS integration, portal automation and external calendar sync remain deferred. University rules remain editable and provisional; academic sources remain unverified until reviewed. No university dates or academic rules change.

## Stage 3 preparation evidence — December 16, 2026

- **A1: PASS.** Both API and web environment files are Git-ignored; the working tree was clean before this evidence append.
- **A2: PASS.** Five hosted migration version/name records match the five migration files in `origin/main`. No sixth migration file. Local `main` was outdated; the Stage 3 worktree uses `origin/main` commit `4a97613`.
- **Note:** Historical SQL-content equality cannot be independently verified from hosted migration metadata alone.

## Stage 3 execution evidence — December 16, 2026

- 2026-12-16 | S0 | PASS | Preserved the six-line A1/A2 append, committed it on stage3/evidence and rebased onto freshly fetched origin/main 6e1ff81 after PR #27 merged. Resolved only PROJECT_STATE.md by retaining main text plus the unchanged evidence. Five migration files and PROJECT_STATE.md exist; tree clean. | [evidence commit](https://github.com/Agni-Codes/bunkbuddy/commit/6224d19166eafe038a80525fd215b7b1f5bedc0b)
- 2026-12-16 | S1 | PASS | Static environment/key-handling audit: three public web settings, four API settings, shared root example and no real hard-coded Supabase URL/project/key signatures found in 180 tracked text files. No credential logging found. Private env values were not inspected; both env files were absent at audit time. The public anon-key input has no wrong-key guard; correct placement remains an owner check. | [web readers](apps/web/src/lib/supabase.ts#L2), [API readers](apps/academic-api/src/server.ts#L7), [shared example](.env.example#L2)
- 2026-12-16 | S2 initial attempt | FAIL | A command-location probe triggered pnpm automatic dependency installation and failed with sandbox EPERM. No dependency directories or tracked changes resulted; the attempt stopped. This was not a successful install or API startup. | [package scripts](apps/academic-api/package.json#L5)
- 2026-12-16 | S2 final report | PASS | Source-checked PowerShell run instructions: Node 24, pnpm 11.25.0, API default 3001, web default 5173, GET /healthz, explicit API env-file loading and automatic local PDF/OCR worker startup. Final check ran no install/server and inspected no env values. | [API startup](apps/academic-api/src/server.ts#L19), [health handler](apps/academic-api/src/app.ts#L225), [worker startup](apps/academic-api/src/extraction/isolated.ts#L28)
- 2026-12-16 | S3 | FAIL | No standalone CSV, text PDF or text-bearing image exists in the Stage 3 worktree, including ignored output outside dependencies/builds. Existing test payloads/generators are synthetic in-memory examples with no personal data. Three standalone fixtures are missing and will be created in S4: acceptance-timetable.csv, acceptance-calendar-text.pdf and acceptance-calendar-ocr.png. Nothing was generated or uploaded. | [CSV payload](e2e/sources-csv.spec.ts#L125), [text PDF generator](e2e/support/calendar-fixture.ts#L98), [OCR image generator](apps/academic-api/src/extraction/provider.test.ts#L44)

### S2 commands retained for manual gates

Run these later in owner-controlled PowerShell terminals after the dev env files have been configured. These are instructions, not evidence that the services started. The API reads process.env and needs explicit env-file loading; it does not automatically load its .env through the package start script.

- In each terminal, first run: `Set-Location -LiteralPath 'D:\BunkBuddy\stage3-acceptance'`.
- Install once: `pnpm install --frozen-lockfile`.
- API, terminal 1: `pnpm --filter @bunkbuddy/academic-api exec node --env-file=.env --import=tsx src/server.ts`.
- Web, terminal 2: `pnpm --filter @bunkbuddy/web dev --host localhost --port 5173 --strictPort`.
- Health, another terminal: `Invoke-RestMethod -Method Get -Uri 'http://localhost:3001/healthz'`.
- Set the public web VITE_ACADEMIC_API_URL to the API listener, http://localhost:3001; set API ACADEMIC_ALLOWED_ORIGINS to the exact browser origin, http://localhost:5173. ACADEMIC_API_PORT is optional with default 3001; omit it rather than leave an empty value when using the default. Changing a port requires matching the corresponding local URL/origin. Restart the relevant process after env-file changes.
- Web apps/web/.env.local uses VITE_SUPABASE_URL (dev Project URL), VITE_SUPABASE_ANON_KEY (dev anon/publishable key) and VITE_ACADEMIC_API_URL (local API URL). API apps/academic-api/.env uses SUPABASE_URL (same dev Project URL), SUPABASE_SERVICE_ROLE_KEY (dev server-only credential), ACADEMIC_ALLOWED_ORIGINS and optional ACADEMIC_API_PORT. Project values come from dev Settings/API Keys or the owner password manager; no values are recorded here. The API reads no anon-key variable.
- The API forks worker.mjs on extraction/page-render requests; that child loads local PDF.js/Tesseract assets and receives no service credentials. No separate worker command is needed.

### Browser smoke notes and outstanding acceptance

- Minor UX defect, deferred to a later small PR: the signed-out Calendar and Settings account gates reuse timetable-specific account wording. No wording or application code was changed during this phase.
- Resolved: cached callback-code metadata appeared during a browser check, so that check paused. A clean reload cleared the callback parameter from URL/link metadata; subsequent browser text was masked and the read-only recheck continued. No callback value is included in this record.
- The owner reported correcting the env files and signing in; their values were not opened or independently audited. The recheck observed a signed-in account, academic rules loading with a Save control, and authenticated Timetable/Calendar empty states with no available semester. The session survived a Calendar refresh and navigation back to Settings. No Save, create, upload, delete or sign-out action was taken.
- Still open: the read-only GET to http://localhost:3001/healthz returned ERR_CONNECTION_REFUSED. A different configured API port remains possible and was not verified. API process/port/health must be confirmed before acceptance; S2 is an instructions-only PASS, not a runtime-health PASS.
- Hosted writes, two-account isolation, CRUD, CSV/PDF/image/re-import acceptance and populated Today/Week/Month views remain unverified. Cleanup scheduling and object-level hosted migration verification also remain pending. Historical SQL-content equality cannot be established from hosted version/name metadata alone.

## Stage 3 acceptance evidence — December 23, 2026

- **M3 | APPROVED.** The owner approved the acceptance harness at [`d0c30cb`](https://github.com/Agni-Codes/bunkbuddy/commit/d0c30cb0804f232c48f4ea658f2acaaf12c097a2).
- **PR #31 | MERGED.** GitHub confirms that [PR #31](https://github.com/Agni-Codes/bunkbuddy/pull/31) was squash-merged into `main` at [`358dbe6aaebe2643442b547abadcb228fb63d19e`](https://github.com/Agni-Codes/bunkbuddy/commit/358dbe6aaebe2643442b547abadcb228fb63d19e).
- **M5 | PARTIAL.** The two-account isolation evidence comes from M6. The dashboard uses static demo data for subjects and attendance, so those screens cannot establish hosted persistence or isolation.
- **M6 | PASS (owner-reported).** 218/218 hosted dev checks passed with zero failures. The original accounts used magic links and had no passwords. The owner ran the password-based checks with two dedicated test accounts using `--existing-accounts`.
- **M7 | PLANNED.** The owner will run automated API acceptance and perform manual visual checks in the UI. Physical Storage verification remains open.

### Known M6 coverage limits

- `sync_runs` and `sync_snapshots` were unseeded. Each covered read isolation and write denial only. Account B saw zero rows and could not insert or update. Neither check established whether B could read a seeded row belonging to A.
- Source deletion checks covered the API result, the tombstone and denied downloads. Storage policies can hide a retired object even if its bytes remain. During M7, the owner must verify that the deleted object is absent from the private `academic-sources` bucket in the Supabase dashboard. See the [acceptance guide](https://github.com/Agni-Codes/bunkbuddy/blob/358dbe6aaebe2643442b547abadcb228fb63d19e/docs/acceptance-dev.md#known-coverage-limits).

## Stage 3 acceptance evidence — M7 owner run

- **[PR #32](https://github.com/Agni-Codes/bunkbuddy/pull/32) | MERGE PENDING.** At evidence capture, GitHub showed an open draft at [`6b75bcf`](https://github.com/Agni-Codes/bunkbuddy/commit/6b75bcfb923b9401b28b39e269c2b98188f78358). `origin/main` still ended at PR #31. No squash commit was available to record.
- **M7 | PASS (owner-run).** All 229 hosted dev checks passed with zero failures. Storage isolation held. Account B was denied at every tested access point. OCR matched 100% of expected events on synthetic fixtures only.
- **Owner-only read window.** Account A could still read a deleted PDF for approximately 50–61 seconds. The owner accepted this as consistent with Storage CDN propagation. [Supabase documents up to 60 seconds for Smart CDN invalidation](https://supabase.com/docs/guides/storage/cdn/smart-cdn). The [M7 acceptance guide](https://github.com/Agni-Codes/bunkbuddy/blob/6b75bcfb923b9401b28b39e269c2b98188f78358/docs/acceptance-dev.md#reading-m7-deletion-results) documents the warning above 60 seconds and the 90-second failure threshold. Denied downloads alone cannot prove physical deletion.
- **Coverage limits.** `sync_runs` and `sync_snapshots` covered read isolation and write denial only. Neither table had seeded cross-user rows.
- **M5 | PARTIAL.** M6 and M7 provide the two-account isolation evidence. Subjects and attendance still use static demo data, so their hosted persistence and isolation remain untested.
- **Production readiness.** Configure and verify the cleanup scheduler, review the owner-only CDN read window, confirm the Supabase plan and evaluate OCR on real documents.
