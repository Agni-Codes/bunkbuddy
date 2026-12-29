# M4c attendance marks · PR 1 of 6

[D5](../supabase/migrations/202612290001_m4c_attendance_marks.sql) follows M2 and D1 through D4. It adds two tables and two authenticated RPCs. There is no opening balance, seed, automatic attendance tracking, UI change or modification to the legacy per-subject `attendance` table. Do not add those legacy totals to marks.

## Recording a class

1. Resolve the timetable entry for the owner and semester. Require the student to confirm the subject link before marking. A new mark requires a live `subjects` row matching the entry's `subject_id` and nonblank, trimmed, case-insensitive subject code. Keep theory and lab codes separate. The current CSV path provides codes only. A missing code requires user input. Never invent a code or credits.
2. Use the occurrence's **original** ISO date even for a replacement. Call `m4c_save_attendance(p_entry_id, p_original_date, p_status, p_entry_revision, p_version_revision, p_expected_revision, p_exception_id, p_exception_revision)`. Omit both exception arguments for a normal class. For a replacement send the displayed reschedule ID and revision. The expected mark revision is 0 on creation and the last read revision for corrections.
3. The server derives identity from `auth.uid()`, locks the entry then version, and resolves occurrence eligibility before saving. First marks require an active version and a matching weekday within its half-open teaching range. Today is the date in Asia/Kolkata, independent of client time and the session timezone. A class scheduled today is eligible even before its end time. Check the effective date of a move.
4. An unmarked class has no row. A mark is `present`, `absent` or `cancelled`. A manual cancelled mark records a correction for an otherwise eligible occurrence. A scheduled cancellation blocks all marking. Entry ID and original date are unique. Repeated saves of the same status at the current revision return the same JSON record. A stale revision raises `40001`. Refresh and review before retrying.
5. First marks freeze subject, dates, times and positive attendance units. One hour requires one unit and two hours require two units. Correct inconsistent timetable data before marking. Other durations use explicit units. Status corrections have no age limit, including after archiving a version. They retain the original snapshots. Entry or subject changes do not rewrite earlier marks.
6. An after-write trigger appends the complete mark snapshot with actor and revision to `attendance_mark_history` inside the same transaction. A failed audit insert aborts the save. Owner-only SELECT policies protect both tables. Client roles have no direct writes. History survives corrections and is removed on account erasure.

## Eligibility and totals

Read `m4c_countable_attendance(p_semester_id)` for totals. Direct reads of `attendance_marks` are for history and editing and may include excluded records. Refresh totals after marks, calendar reviews, withdrawals, re-imports and teaching exceptions.

| Situation                                                                                           | Attendance behavior                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Active, owner-reviewed holiday, vacation or closure in this semester                                | Block every affected date, inclusive start and exclusive end.                                                                                                                         |
| Active, owner-confirmed `exam`                                                                      | Block only a matching subject with a complete overlapping time range. Endpoints that just touch are allowed.                                                                          |
| Exam period, missing time, unknown subject, unrelated subject, pending candidate or withdrawn event | Allow unless another rule blocks marking.                                                                                                                                             |
| Cancellation, conflicting teaching effects or conflicting active class slots                        | Block saves. Informational exceptions have no teaching effect.                                                                                                                        |
| One-time reschedule                                                                                 | Only the replacement can be marked, once. Check its time and date against the calendar. A cancelled replacement is blocked.                                                           |
| Closure or cancellation added after a mark                                                          | Keep the record and history. Exclude it from totals and prevent edits until resolved. Withdrawal restores eligibility. A changed or removed replacement also requires reconciliation. |

D3/D4 record student review, not official university verification. Events have no section, subject ID or timezone. Treat dates and times as local timetable wall time for the Asia/Kolkata deployment. Compare the reviewed subject label to the snapshotted code or an unambiguous subject name after trimming and ignoring case. No substring or title inference. Where names collide across codes use the exact code. Keep classes before and after exams available. The current M4b calendar still displays informational warnings until a later UI PR.

## Remaining work

- **PR 2** adds shared contracts and weighted tests in `packages/core`. Use total present units divided by total present plus absent units, times 100. The owner's initial overall target is 75%. Show no percentage when no units were held. Unmarked, cancelled and blocked classes contribute zero to both sums. Keep the threshold configurable.
- **PR 3** adds subject confirmation and a repository. Resolve missing or duplicate codes explicitly, including course aliases. Never assign a subject from its title alone.
- **PR 4** adds **All Present**, **All Absent**, individual Present/Absent corrections and cancellation. Enable manual backfill from the user's first teaching date (7 December 2026 for this semester). Preserve previous choices on stale writes. Offer easy subject, time and duration editing without requiring manual exception management for routine changes. Show automatic holiday and exam restrictions without asking the student to cancel classes.
- **PR 5** connects Attendance and Overview to the weighted results. Show excluded marks and explain why they were excluded.
- **PR 6** adds browser and owner-run acceptance coverage. Create a tagged synthetic past occurrence, verify owner reads and corrections, deny the second account access to marks, history and RPCs, and check stale, forged and future writes. Verify scoped cleanup and retained audit evidence. No hosted acceptance is part of PR 1.

## Recovery

The previous app can continue running with D5 installed. Back up before rollout. On a disposable empty database only, run the [D5 rollback](../supabase/rollback/202612290001_m4c_attendance_marks.sql) before D4. It locks both tables and refuses to drop them if either contains data. With real marks, stop new writes, keep D5 and use a corrective migration or a verified backup. Do not erase recorded attendance to make rollback pass.

Offline verification uses PGlite with synthetic identities. Run `pnpm exec vitest run supabase/tests/attendance-marks.test.ts supabase/tests/release-readiness.test.ts`. Hosted RLS and concurrent transactions across real connections still need owner acceptance.
