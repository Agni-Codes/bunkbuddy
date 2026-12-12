# BunkBuddy project state

Verified on December 11, 2026 (Asia/Calcutta). This record describes the PR #17 integration preparation; it does not authorize a merge, deployment or hosted migration. No previous PROJECT_STATE.md was present in latest main or the available worktrees.

## Verified integration baseline

| Item                                                      | Verified state                                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Latest main                                               | c34f4080e50fddf5c26c07bef1ace8daa6665c95                                                                                             |
| [PR #16](https://github.com/Agni-Codes/bunkbuddy/pull/16) | Squash-merged as 3fce6ff021054f37bb4ac4a8a2a392bd2227af82; P2 manual timetable is in main.                                           |
| [PR #26](https://github.com/Agni-Codes/bunkbuddy/pull/26) | Squash-merged as c34f4080e50fddf5c26c07bef1ace8daa6665c95; startup optimizations and strict three-run Lighthouse checks are in main. |
| [PR #17](https://github.com/Agni-Codes/bunkbuddy/pull/17) | P3 private academic sources and atomic timetable CSV imports, rebased onto this main; remains open and unmerged.                     |
| PRs #18–#25                                               | Outside this update; branches and PRs must remain untouched.                                                                         |

## Rebase provenance

The release-readiness audit records the original #17 range as parent cut 86c62e99f376219095cdabebf49f97fcbc754504 through own commit cf8c4734a07e238e4e22f2fba6f5d82506be1874. That work had already been rebased after #16's squash merge: the previous #17 head was 8bebd98d6210662281eaab7cc43f5af2033ad506, with exactly one own commit above 3fce6ff021054f37bb4ac4a8a2a392bd2227af82.

This update translates the audited cut to that verified parent and replays only 8bebd98 onto c34f408 using rebase --onto. Its rebased code commit is d29bccfd6c955b3b97a4aa4fd610f904feec3500. No M1/M2 or #13–#16/#26 commits are replayed.

CHANGELOG retains both P3 and main's performance entry. Vercel retains both branch deployment guards. All other P3 file blobs match the previous #17 implementation. M1/M2 calculations, provisional editable academic rules, D1 and #26 application/account/Lighthouse changes remain intact. D2 and its rollback are unchanged; migration history contains M2, D1 and D2 once each.

## E2E investigation

The [historical failing E2E job](https://github.com/Agni-Codes/bunkbuddy/actions/runs/48590832750/attempts/1) failed before any test executed: Playwright's Ubuntu dependency installer could not locate fonts-tlwg-loma-otf and reported no installation candidate for fonts-freefont-ttf (exit 100). The subsequent attempt and the previous #17 head's CI passed. No application assertion failure was established, so tests and installer checks are preserved.

After integration, all 17 browser tests pass locally, including private upload/view/deletion, CSV Add/Update/Skip, export/re-import, stale/conflicting imports, account isolation, timetable recurrence/rescheduling and StrictMode search behavior.

## Verification and merge gate

| Check                                 | Local result                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------ |
| Frozen-lockfile install               | Pass                                                                           |
| Lint and formatting                   | Pass                                                                           |
| Typecheck                             | Pass                                                                           |
| Unit/API/database tests with coverage | 107 passed in 15 files; core line coverage 100%; tracked overall lines 81.87%. |
| Production build                      | Pass                                                                           |
| Initial JavaScript                    | 89,448 bytes gzip; unchanged 180,000-byte limit.                               |
| Browser tests                         | 17 passed.                                                                     |

The [current PR #17 checks](https://github.com/Agni-Codes/bunkbuddy/pull/17/checks) are the live gate for its exact current head. Owner-approved squash merge requires verify, e2e, lighthouse and secrets-scan to pass, plus a conflict-free comparison with latest main. No budget or assertion is relaxed by this update.

## Deployment boundary and remaining work

No hosted Supabase access, migration, Storage change, deployment or PR merge is performed. Database/API/browser tests use isolated local fixtures. D2 rollout, the academic API service, real Auth/Storage acceptance and scheduled source cleanup remain separate owner-approved deployment work; see [sources-csv.md](docs/sources-csv.md).

After the owner squash-merges #17, prepare #18 separately using its recorded original #17 cut cf8c4734a07e238e4e22f2fba6f5d82506be1874 and inspect its current ancestry first. Do not update descendants as part of this PR. TCS, OCR/extraction and external calendar sync remain outside P3. University rules and source documents remain provisional/unverified as already documented.
