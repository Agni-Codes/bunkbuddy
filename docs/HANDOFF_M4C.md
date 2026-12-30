# M4c handoff

**P5 is ready for a draft PR against P4.** PRs #34–#37 passed the four required jobs on the heads below. D5 remains local only. P5 involved no hosted database changes, acceptance runs or merges.

## Merge order and evidence

| Order | Base | Branch and review                                                                                                                                                  | Evidence                                                                                                                                            |
| ----- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1    | main | [#34](https://github.com/Agni-Codes/bunkbuddy/pull/34) · `feat/m4c-attendance-foundation` · `b23fabb`                                                              | [CI 4/4](https://github.com/Agni-Codes/bunkbuddy/actions/runs/52585346061), 300/300 acceptance mocks, 33/33 D5 tests. Six migrations and 33 tables. |
| P2    | P1   | [#35](https://github.com/Agni-Codes/bunkbuddy/pull/35) · `feat/m4c-weighted-marks` · `440ba6b`                                                                     | [CI 4/4](https://github.com/Agni-Codes/bunkbuddy/actions/runs/52715955320), 230 local tests passed, 27 browser cases passed.                        |
| P3    | P2   | [#36](https://github.com/Agni-Codes/bunkbuddy/pull/36) · `feat/m4c-subject-links` · `52b8281`                                                                      | [CI 4/4](https://github.com/Agni-Codes/bunkbuddy/actions/runs/52716206044), 236 local tests passed, 27 browser cases passed.                        |
| P4    | P3   | [#37](https://github.com/Agni-Codes/bunkbuddy/pull/37) · `feat/m4c-marking` · `549af12`                                                                            | [CI 4/4](https://github.com/Agni-Codes/bunkbuddy/actions/runs/52734685944), Vercel Preview Comments passed, Supabase Preview skipped.               |
| P5    | P4   | [Compare attendance totals](https://github.com/Agni-Codes/bunkbuddy/compare/feat/m4c-marking...feat/m4c-attendance-totals?expand=1) · `feat/m4c-attendance-totals` | Local verification below. PR checks pending.                                                                                                        |
| P6    | P5   | Remaining D5 browser scenarios and final evidence                                                                                                                  | Pending.                                                                                                                                            |

## P4 review

- PR #37 is based on `feat/m4c-subject-links` at `52b82816d5db451de008a74ada069b6fabe04742`.
- Confirm a subject in **Timetable → Classes**. In **Calendar**, select the semester and section. Mark directly in **Today** or open a class in **Week** or **Month**. Open a date heading for its day actions.
- **All Present** and **All Absent** apply to eligible classes in the selected scope. Confirm replacements of saved present or absent marks. Cancelled classes and unreconciled time changes are skipped. D5 commits each class independently. A conflict stops the batch, reports the saved count and refreshes the records. Review the remaining classes before retrying.
- In **Attendance**, choose a semester to correct saved marks without an age limit, including retired entries. Changed reschedules need explicit review. Saving preserves the original occurrence, subject and units. The signed-out screen remains a labelled sample.
- Local verification passed lint, typecheck, production build and the initial JavaScript budget (90,793 of 180,000 gzip bytes). Vitest passed 243 tests including 93 database tests, with 100% core line coverage. The two-session PostgreSQL test skipped because local server prerequisites were unavailable. Verify it in CI.
- All 29 local Playwright cases passed. P4 covers Today, Week, Month, keyboard focus, mobile corrections, account isolation, a partially saved day, stale tabs, reschedule review and frozen snapshots. These cases use synthetic data and in-memory PGlite.
- Roll back P4 by reverting its application commit. Leave D5, saved attendance and audit history intact.

## P5 review

- Base **M4c 5/6 · Show weighted attendance on Overview and Attendance** on `feat/m4c-marking` at `549af12e5d33b248c11067b4979c266809445bad`. Keep this branch stacked on #37.
- Overview and Attendance share a semester selection for the current session. They default to the highest semester number. The roster includes saved subjects, timetable classes and historical codes. Only the existing `m4c_countable_attendance` results enter `aggregateMarks`. The selected semester's overall target is 75%. Subject comparisons use that same planning target.
- Safe leaves and recovery use attendance units. One two-hour lab consumes two units. An unmarked subject shows **No classes marked yet**. Saved marks excluded by cancellation, closure or pending reschedule can still appear in history. Editing an old mark refreshes the weighted totals without changing the original code or units.
- On these two screens, signed-in users see **Sample data** only after successful owner-wide reads establish there is no remaining timetable version and no saved mark in any semester. An empty selected semester, storage error or pending request never justifies a sample fallback. The signed-out preview stays labelled. Performance and Planner remain separate previews.
- The owner will manually enter past classes from 2026-12-07 onward. No opening balance, automatic backfill, assumed absences or hardcoded semester cutoff.
- Local lint, typecheck and production build passed. Initial JavaScript was 91,759 of 180,000 gzip bytes. Vitest passed 248 tests including 94 database tests, with 100% core line coverage. One existing two-session PostgreSQL case skipped locally because its server prerequisites were unavailable.
- All 32 Playwright cases passed with local synthetic data. They cover weighted totals, historical edits, unmarked and cancelled classes, retired timetable entries, account isolation, mobile layout, empty accounts and failed reads. Lighthouse passed all five runs on the signed-out production build. Each run scored 99 for performance, 100 for accessibility and 16 ms for max potential FID. Median LCP was 905 ms. CLS stayed below 0.1.
- Revert the P5 application commit to restore the P4 screens. Keep the D5 schema, marks and history intact.

## Resume here

Wait for the P5 PR checks (verify, secrets-scan, E2E and Lighthouse) and owner direction before P6. Check the real PostgreSQL concurrency case in CI. Keep CSV stretch work deferred until all five follow-ups to P1 pass. Keep the owner-only sequence below separate from local testing.

### Assumptions

- Mark today and earlier in the timetable timezone. D5 also enforces Asia/Kolkata, so a different timezone can further restrict saves. Never mark a future class.
- Present and absent use the captured attendance units. Unmarked and cancelled contribute nothing. The default overall target is 75%.
- There is no opening balance. Only explicit class marks count.
- Match lab and theory separately by confirmed subject code within a semester. Never infer credits.
- The unified calendar warns about overlaps without cancelling classes. D5 blocks reviewed holidays, vacations and closures and overlapping confirmed exams for the matching subject. A code takes priority over an unambiguous nonblank name. An exam period, missing times or a class outside the exam time leaves marking available unless another block applies.
- The owner's semester starts 2026-12-07. Its end is provisional. Use configured teaching dates.
- Two units present plus one absent, two unmarked and two cancelled means 2/3 or 66.67%. More unmarked classes have no effect. Zero held has no percentage. Count a reschedule once using the original occurrence and its latest revision.
- The current mark stays in history when a later closure excludes it. Preserve frozen units and subject. Changing a linked timetable code requires fresh confirmation.
- A semester-wide subject selection may have duplicate codes. Explicitly choose a matching record. The weighted engine groups by normalized code, keeping different lab and theory codes separate.
- D5 accepts present, absent and cancelled. Unmarked means there is no row. Cancelled means the class did not take place. P4 offers no Clear action. A future reversal would need an audited database operation.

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

| Minutes | Expected evidence                                                                                                                                                                       |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0–3     | Create or select a semester and active timetable. Confirm same-semester lab and theory links with separate codes, explicit credits and one/two units.                                   |
| 3–6     | Today and Calendar start unmarked. Save two present units and one absent. Leave two unmarked and two cancelled. Check 66.67% after refresh. Check bulk marking preserves cancellations. |
| 6–9     | Check historical correction, stale-tab warning, future refusal, holiday and cancelled class blocks. Confirm an after-exam class stays available.                                        |
| 9–12    | Check a reschedule counts once and preserves the original identity. Confirm 75% at 3/4, recovery below target and safe leaves above. No percentage with zero held.                      |
| 12–15   | Compare dashboard and Attendance, confirm labelled demo fallback, keyboard and mobile layout. Sign out and verify B cannot see A's marks or history.                                    |

Production, hosting, email setup and M5 completion are outside this work. Keep TCS deferred.
