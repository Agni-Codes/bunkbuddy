# BunkBuddy project state

Verified on December 12, 2026 (Asia/Calcutta). This record supersedes the historical PR #17 preparation status. Merged code, release acceptance and hosted deployment remain separate.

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
