# M4c handoff

**Hold for draft creation.** The two consecutive blocked tasks are P2 and P3. Nothing was merged. No hosted Supabase operation or acceptance run was performed. D5 remains local only.

## Merge order and evidence

| Order | Base | Branch or draft                                                                                                                                                                              | Evidence                                                                                                                                                   |
| ----- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1    | main | [#34](https://github.com/Agni-Codes/bunkbuddy/pull/34) · `feat/m4c-attendance-foundation` · `b23fabb`                                                                                        | Draft. [CI 4/4](https://github.com/Agni-Codes/bunkbuddy/actions/runs/52585346061), 300/300 acceptance mocks, 33/33 D5 tests. Six migrations and 33 tables. |
| P2    | P1   | [Compare weighted marks](https://github.com/Agni-Codes/bunkbuddy/compare/feat/m4c-attendance-foundation...feat/m4c-weighted-marks?expand=1) · `feat/m4c-weighted-marks` · `440ba6b`          | Pushed. Draft creation blocked. No PR CI. 230 local tests passed, 27 browser cases passed.                                                                 |
| P3    | P2   | [Compare subject links](https://github.com/Agni-Codes/bunkbuddy/compare/feat/m4c-weighted-marks...feat/m4c-subject-links?expand=1) · `feat/m4c-subject-links` · `9866c05` plus this document | Pushed. Draft creation blocked. No PR CI. 236 local tests passed, 27 browser cases passed.                                                                 |
| P4    | P3   | Marking and correction history                                                                                                                                                               | Pending.                                                                                                                                                   |
| P5    | P4   | Overview and Attendance totals                                                                                                                                                               | Pending.                                                                                                                                                   |
| P6    | P5   | D5 browser scenarios and final evidence                                                                                                                                                      | Pending.                                                                                                                                                   |

Both code branches passed lint, typecheck, production build and initial JS budget. The core had 100% line coverage. Each local Vitest run automatically skipped the existing two-session PostgreSQL test because the server prerequisites were unavailable. Require its CI result. Existing browser tests cover regressions, not the new D5 marking flow.

## Resume here

1. Connect GitHub with draft-creation access or use the comparison links above. Git push succeeded, but the browser was signed out and the GitHub connector was unavailable. No required jobs ran on branch push. Do not mark CI green from local tests.
2. Open P2 as a draft against P1. Describe the new shared D5 contracts, original-date identity and unit aggregation. Use the evidence and assumptions here. Confirm verify, secrets-scan, E2E and Lighthouse pass on this head. Then open P3 as a draft against P2. Describe the confirmed subject-code link, user-entered credits, revision checks and scoped D5 reads and saves. Repeat the four checks. Revert each application PR independently if needed. Leave D5 and existing records intact.
3. Resume P4–P6 on passing parents. Keep each draft until owner approval. Add the new browser cases to the local backend and update this handoff. The CSV stretch work requires all five follow-up PRs green first.

### Assumptions

- Mark today and earlier in the timetable timezone. D5 also enforces Asia/Kolkata, so a different timezone can further restrict saves. Never mark a future class.
- Present and absent use the captured attendance units. Unmarked and cancelled contribute nothing. The default overall target is 75%.
- Opening balances are blocked pending a reviewed schema change. Use zero. Never import legacy totals automatically.
- Match lab and theory separately by confirmed subject code within a semester. Never infer credits.
- The unified calendar warns about overlaps without cancelling classes. D5 blocks reviewed holidays, vacations and closures and overlapping confirmed exams for the matching subject.
- The owner's semester starts 2026-12-07. Its end is provisional. Use configured teaching dates.
- Two units present plus one absent, two unmarked and two cancelled means 2/3 or 66.67%. More unmarked classes have no effect. Zero held has no percentage. Count a reschedule once using the original occurrence and its latest revision.
- The current mark stays in history when a later closure excludes it. Preserve frozen units and subject. Changing a linked timetable code requires fresh confirmation.
- A semester-wide subject selection may have duplicate codes. Explicitly choose a matching record. The weighted engine groups by normalized code, keeping different lab and theory codes separate.
- The last enabled implementation is subject linking in Timetable → Classes. The marking UI, editable attendance history, removal of demo totals and CSV stretch tasks have not shipped.

## Database decisions still blocked

The #34 description already contains the current test results. D5 and its permissions are unchanged.

D5 has no pre-tracking balance or tracking start. A future owner-approved migration would need a per-owner, per-semester subject balance with a tracking cutoff, nonnegative attended and held units, attended no greater than held, owner-only reads, a guarded revision-checked write function, history and tests. Count marks only from the cutoff to avoid counting a class twice.

D5 accepts only present, absent and cancelled. Unmarked means no row. Clear can discard an unsaved selection. Clearing a persisted mark needs a reviewed, audited reversal preserving its previous revisions. Do not substitute cancelled or delete rows. D5 uses Asia/Kolkata on the server. A different timezone needs a future server change for exact parity at midnight.

## Owner-only dev sequence

Wait for the completed stack and explicit owner approval before any hosted change. Keep credentials in the owner's credential manager and private shell. Never paste or commit them. Use dedicated synthetic accounts. Never target production.

1. **Backup.** Confirm the existing libpq service named `bunkbuddy_dev` targets the approved dev database. Otherwise configure a private service first. Use a restricted, encrypted directory outside Git. Stop on any error. Back up private Storage originals and a checksum manifest separately. Test restoration on an isolated disposable database.

```powershell
$backup = Join-Path $HOME ("bunkbuddy-dev-" + (Get-Date -Format yyyyMMdd-HHmmss) + ".dump")
pg_dump --dbname="service=bunkbuddy_dev" --format=custom --file=$backup
if ($LASTEXITCODE) { throw "Backup failed" }
pg_restore --list $backup | Out-Null
if ($LASTEXITCODE) { throw "Backup inventory failed" }
```

2. **Apply only D5.** The [runbook](runbook.md) points to [release audit §4](m4b-release-readiness-audit.md#4-database-migration-and-rollback-readiness), which requires the versioned migration runner. It does not identify the precise D1–D4 command. Use the same owner-approved runner as D1–D4. For an already linked Supabase CLI dev workspace, the equivalent checks are below. Confirm the project independently and compare the first five version/name pairs. Stop on drift, an existing D5, a failed backup, or any pending file other than `202612290001_m4c_attendance_marks.sql`. Never replay SQL or repair history to force agreement.

```powershell
supabase migration list --linked
supabase db push --linked --dry-run
# Only after verifying D5 is the sole pending version
supabase db push --linked
supabase migration list --linked
```

3. **Verify.** Confirm six recorded versions. Run these read-only queries in the dev SQL editor. Expect two rows with RLS enabled, authenticated SELECT only, and two owner-only SELECT policies using `auth.uid()`. Both RPCs must be security definers with an empty search path, available to authenticated users and denied to anonymous callers. Stop on discrepancies. See [D5 recovery](attendance-marks.md#recovery). Keep populated D5 tables and use forward fixes.

```sql
select c.relname, c.relrowsecurity,
  has_table_privilege('authenticated', c.oid, 'SELECT') as readable,
  has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') as writable
from pg_class c where c.relnamespace = 'public'::regnamespace
  and c.relname in ('attendance_marks','attendance_mark_history');
select tablename, policyname, roles, cmd, qual from pg_policies
where schemaname='public' and tablename in ('attendance_marks','attendance_mark_history');
select proname, prosecdef, proconfig,
  has_function_privilege('authenticated', oid, 'EXECUTE') as member,
  has_function_privilege('anon', oid, 'EXECUTE') as anonymous
from pg_proc where pronamespace='public'::regnamespace
and proname in ('m4c_save_attendance','m4c_countable_attendance');
```

4. **One owner-run acceptance pass.** Follow [acceptance-dev.md](acceptance-dev.md). Use two preconfigured, separate password-based dev test accounts. A needs no pre-existing academic settings. Supply the four TEST_USER variables and the independent allowed project reference privately. Confirm the API and web target the same dev project. Start the local API with its approved process configuration in another terminal using `pnpm --filter @bunkbuddy/academic-api start`. Its worker runs in-process. Stop if health fails. From the repository root in owner PowerShell, run exactly once.

```powershell
$env:ACCEPTANCE_ENV = "dev"
$env:ACCEPTANCE_API_URL = "http://localhost:3001"
if ((Invoke-RestMethod "http://localhost:3001/healthz").status -ne "ok") { throw "API unavailable" }
node scripts/acceptance/run.mjs --m7 --existing-accounts --web-env apps/web/.env.local
```

Stop on failure, inconclusive checks or manual cleanup. Verify Storage in the dashboard per the guide. This checks the existing 31-table Stage 3 path. D5 probes remain local and rollback-only. A hosted pass cannot prove D5 isolation. The two sync tables have no seeded cross-user read.

5. **Owner squash sequence.** Record each original parent SHA before its squash. Preserve each branch until its child has a new base. After each squash fetch main, verify that merge SHA is present, and move only the next child's own commits. Use the exact original parent tip in the child's history, even when the parent has since been rebased. Verify the remote child SHA still matches the reviewed head before pushing. Review every conflict, diff, and migration inventory. Keep branch protection enabled. Retarget the child PR to main, wait for all four jobs and obtain approval before each squash. Repeat through P6.

```powershell
# Set $child, $oldParent and $reviewedHead to reviewed values for this single step.
git fetch origin
git switch $child
if ((git status --porcelain) -or (git rev-parse HEAD) -ne $reviewedHead -or (git rev-parse "origin/$child") -ne $reviewedHead) { throw "Unexpected child state" }
git merge-base --is-ancestor $oldParent HEAD
if ($LASTEXITCODE) { throw "Incorrect cut point" }
git rebase --onto origin/main $oldParent $child
if ($LASTEXITCODE) { throw "Review rebase conflicts" }
git diff --stat origin/main...HEAD
git range-diff "$oldParent..$reviewedHead" "origin/main..HEAD"
# Run all checks on the rebased branch and review the resulting diff first.
git push "--force-with-lease=refs/heads/${child}:$reviewedHead" origin "HEAD:refs/heads/$child"
```

6. **15-minute UI check once P4–P6 exist.** Use the local app against approved dev only. Saved marks retain history. Use dedicated synthetic data whose retention the owner accepts.

| Minutes | Expected evidence                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0–3     | Create or select a semester and active timetable. Confirm same-semester lab and theory links with separate codes, explicit credits and one/two units.              |
| 3–6     | Today and Calendar start unmarked. Save two present units and one absent. Leave two unmarked and two cancelled. Check 66.67% after refresh. Clear a draft.         |
| 6–9     | Check historical correction, stale-tab warning, future refusal, holiday and cancelled class blocks. Confirm an after-exam class stays available.                   |
| 9–12    | Check a reschedule counts once and preserves the original identity. Confirm 75% at 3/4, recovery below target and safe leaves above. No percentage with zero held. |
| 12–15   | Compare dashboard and Attendance, confirm labelled demo fallback, keyboard and mobile layout. Sign out and verify B cannot see A's marks or history.               |

Production, hosting, email setup and M5 completion are outside this work. Keep TCS deferred.
