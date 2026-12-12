# BunkBuddy runbook

The root [BunkBuddy_Codex_Build_Spec.md](../BunkBuddy_Codex_Build_Spec.md) is the master source of truth. Its §14.1 records the milestone baseline and open PR dependency order. This runbook supplies operational procedures; substantive requirement changes belong in the reviewed specification.

## Local verification

Use Node 24 and pnpm 11.25.0. From the repository root, run:

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test --coverage
pnpm build
node scripts/check-js-budget.mjs
pnpm exec playwright install chromium
pnpm test:e2e
```

Run `pnpm dev` for the Vite preview.

## Deployment configuration

- Production is [bunkbuddy-six.vercel.app](https://bunkbuddy-six.vercel.app).
- The Vercel project is [bunkbuddy](https://vercel.com/agnis-projects-f09f3745/bunkbuddy), connected to `Agni-Codes/bunkbuddy` with `main` as the production branch.
- Keep the repository root as the Vercel project root. The existing `vercel.json` pins pnpm 11.25.0, builds the workspace, and serves `apps/web/dist`.
- PR branches receive Vercel previews. Merge only after `verify`, `e2e`, `lighthouse`, and `secrets-scan` pass. Use squash merges and preserve main's branch protections.
- Vercel serves the v2 React frontend. Legacy v1 assets remain in the repository. GitHub still records Pages deployments as of this drill. Retiring that legacy deployment is a separate owner decision.
- The owner has created the Supabase project. M2 wires authentication and the data layer. Keep the service-role key and portal settings exclusively in the separate gateway environment. The public web environment uses only `VITE_*` values.

## Rollback ladder

| Failure                                          | Recovery                                                                                                                                                                   |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bad frontend deployment                          | Use Vercel Instant Rollback to select the previous verified production deployment, then reconcile main through a revert PR.                                                |
| Bad gateway deployment (M7 onward)               | Redeploy the previous container image, then reconcile Git.                                                                                                                 |
| Bad change on main                               | Branch from main, run `git revert <squash-commit>`, and open a PR. Merge after CI passes.                                                                                  |
| Return to a release                              | Redeploy the known-good tag and open a PR to reconcile main.                                                                                                               |
| Bad migration (M2 onward)                        | Run the migration's documented rollback or restore the backup. Correct applied migrations with a new migration. Use expand-then-contract to keep the prior app compatible. |
| Bad portal data (M7 onward)                      | Run the owner-only snapshot restore script with the verified user and snapshot IDs.                                                                                        |
| Portal outage or unexpected behavior (M7 onward) | Set `PORTAL_SYNC_ENABLED=false` on the gateway. Cached and manual data remain available.                                                                                   |

### Vercel Instant Rollback and recovery

1. Open the project overview and select **Instant Rollback**. Verify the target commit, deployment URL, and affected production domain. Continue and confirm.
2. Verify the overview identifies the intended restored deployment and the production URL responds. Rollback restores the selected build and its build-time environment.
3. Create a branch from current main and revert the bad squash commit. Verify the diff, open a PR, and wait for required CI and the Vercel preview before squash-merging.
4. Find the merge commit's deployment in Vercel. While rollback is active it can be **Ready / Production / Staged** with **Assigning Custom Domains / Skipped**. A successful build alone does not establish that the production domain has recovered.
5. On that deployment, use **Deployment Actions → Promote**. Check the commit and domain. The dialog should state **This action will undo the current Instant Rollback**. Confirm the promotion. The project overview's **Manage** dialog is another recovery entry point.
6. Reload and verify **Production / Current**, the intended commit, and the production domain on that deployment. Verify the next main merge automatically becomes current.

Promoting the recovery deployment undoes Instant Rollback and restores automatic assignment of production domains. See [Vercel's rollback documentation](https://vercel.com/docs/instant-rollback).

## M0 rollback drill record

Completed on December 5, 2026, Asia/Calcutta.

| Stage                             | Commit                                     | Vercel deployment                                                                                                 |
| --------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| A, verified baseline from PR #1   | `82546e3981143c2f29cd1b8d1f6b83d03cb1624a` | [ihX7DbmkkAhWeBqMiKtEwjaFdLAr](https://vercel.com/agnis-projects-f09f3745/bunkbuddy/ihX7DbmkkAhWeBqMiKtEwjaFdLAr) |
| B, README drill change from PR #7 | `7983fc65ad22022172518bee42daae860a5b5bfa` | [BZ4w4Ufche8H5XogASEtDVJ4Ry7D](https://vercel.com/agnis-projects-f09f3745/bunkbuddy/BZ4w4Ufche8H5XogASEtDVJ4Ry7D) |
| C, recovery from PR #8            | `f3c6f50afcad5430c0888f46f0bd25c0a28d9be2` | [zRmY4SL2iDVLLBCfPFdNkv79dVXU](https://vercel.com/agnis-projects-f09f3745/bunkbuddy/zRmY4SL2iDVLLBCfPFdNkv79dVXU) |

- Rolled production back from B to A using Instant Rollback and verified the project overview showed A.
- [PR #8](https://github.com/Agni-Codes/bunkbuddy/pull/8) reverted the exact README-only change from PR #7. Its source tree matches A. [Required CI](https://github.com/Agni-Codes/bunkbuddy/actions/runs/47521968394) and its Vercel preview passed before squash merge.
- C built successfully and was staged while rollback was active. Promoted C through the dialog explicitly undoing Instant Rollback.
- Reloaded C and verified **Current**, commit `f3c6f50`, and the production domain. The production URL returned HTTP 200 with the BunkBuddy app shell.
- A and B have identical application code. Deployment IDs, source commits, and production domain assignments establish the drill outcome.

## Milestone releases

M0 is released as v0.1.0 after its recorded rollback drill. M1/M2 and the #13–#19/#24 integration chain are now merged, along with #26 performance hardening; the verified main baseline on December 12, 2026 is 862a4eb37c772726c62f5b185fcce8ee83090ad0. PR #25 contains remaining release hardening and is not merged by this task. Implementation merge, version publication and hosted acceptance are separate gates; later milestone tags are not assumed published. Follow the canonical specification and the current release audit rather than replaying completed milestones.

The checked-in **Prepare milestone release** workflow uses `RELEASE_PLEASE_TOKEN`. That repository secret was absent when M0 was closed, so M0 was published through GitHub at its verified merge commit. If automation remains unconfigured for a future milestone, update `version.txt` and `CHANGELOG.md` through a PR, merge after required checks, and publish the GitHub Release at that exact verified merge commit. Verify the tag resolves to it.

For future automated releases, the owner can configure the existing workflow's token with contents, pull-request, and issue write access so release PRs trigger CI. Run **Prepare milestone release** on main with the milestone version, review and merge its release PR after CI, then rerun the workflow to publish.

TODO(owner) Confirm institution attendance, marks, grade scale, credits, rounding, repeats, and backlog rules before replacing example calculations with university-specific regulations. Gateway hosting and portal discovery remain later milestone inputs.

## Lighthouse

CI checks accessibility, performance, LCP, layout shift, and a Lighthouse input-latency proxy, plus initial gzipped JavaScript size. Lighthouse no longer exposes a PWA category. Installation and offline behavior get browser checks in M6.

## M4b P2 manual timetable

See [manual-timetable.md](manual-timetable.md) for /timetable, account setup, conflict review, local database-backed browser tests and UI rollback. P2 is rebased onto main after the #13–#15 squash merges and shares M3 navigation, theme and account state. It does not apply D1 to hosted Supabase. Preserve existing Supabase settings and Vercel build configuration; allowlist trusted /timetable Auth redirects only in an approved development environment. CSV, uploads/OCR and TCS remain outside this package.

## M4b P3 academic sources and CSV

See [sources-csv.md](sources-csv.md) for D2, the separate academic API, private Storage policies, CSV format, deletion reconciliation and rollback. No hosted migration or bucket is applied by CI/build. Configure the service and cleanup only in an approved development environment; retain existing P1/P2 behavior.

## M4b P4 academic extraction and review

See [calendar-extraction.md](calendar-extraction.md) and [ADR 0002](adr/0002-local-academic-extraction.md). Install D3 only after M2/D1/D2 in a separately approved development environment. No hosted migration is applied by this package or CI. The local provider needs a long-running Node service, packaged English OCR assets and host resource/egress limits. Review Keep/Delete event dependencies before source retirement. Preserve D3 data and disable old deletion routes when rolling the UI/API back to P3.

## M4b P5 revised academic calendars

See [calendar-reimport.md](calendar-reimport.md) and [ADR 0003](adr/0003-reviewed-calendar-reimports.md). D4 follows M2/D1�D3; no hosted installation runs from CI/build. Keep a D4-aware API when rolling back the UI. Review drafts and extraction never publish; resolve all rows before atomic application. Inspect source versions and canonical history before recovery, and prefer forward fixes once D4 data exists.

## M4b P6 unified academic calendar

See [unified-calendar.md](unified-calendar.md) for /calendar, data/scoping rules, timezone and exam labels, verification and recovery. P6 is merged into main after #19 and needs no new migration. Deploy its read endpoint and frontend together after development acceptance; separately allowlist the trusted /calendar Auth redirect. Do not apply D1–D4 to hosted Supabase from this package. Roll back to P5 without database changes. Academic overlays never silently cancel teaching; use explicit timetable exceptions.

## M4b release gate

The parent integration sequence through #24 and #26 is merged. See [the refreshed integration audit](m4b-release-readiness-audit.md) for current main, #25 hardening, preserved performance budgets, D1–D4 rollout/recovery, configuration, dependency findings and manual acceptance. Production remains NO-GO until hosted/runtime/resource/retention gates are verified. This preparation performs no merge, hosted change or deployment.
