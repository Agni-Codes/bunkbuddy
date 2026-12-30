# Changelog

## Unreleased

- Show weighted attendance by subject and semester in Overview and Attendance. Use saved units for the 75% target, safe leaves and recovery. Keep unmarked and cancelled classes out of held units. Label sample data for empty accounts.

- Mark classes individually in Calendar or by day, and correct saved attendance from the signed-in Attendance screen. Preserve recorded subjects and units, show ineligible classes and require review of reschedules.

- Confirm a semester subject from Timetable → Classes and require explicit credits for a new subject. Read attendance under the signed-in owner and save through D5.

- Validate D5 attendance snapshots and calculate overall and per-code attendance from held units. Unmarked and cancelled classes leave totals unchanged.

- Add D5 for manual attendance by scheduled class, including owner-only history, revision checks and automatic exclusions for reviewed closures and matching exam times. See the [M4c contract and rollback](docs/attendance-marks.md). The dashboard and marking controls are planned separately.
  - Protect history from truncation, support reviewed reschedule corrections, preserve historical slots, prioritize exam codes, scope cancellations to occurrences and coordinate saves with calendar approvals.
  - Cover all 33 application tables in the acceptance inventory. Test D5 mark and history isolation with synthetic accounts in a local transaction that rolls back after each run.

- Check out text files with LF line endings on Windows so fresh checkouts pass Prettier.

- Block server-only Supabase keys before Vite serves or builds the web app and show a safe startup error if the client encounters one.

- Use the same account and sign-in wording across Calendar, Settings and Timetable.

- Add the optional Stage 3 `--m7` owner acceptance checks for timetable CSV round trips, synthetic PDF and OCR review, calendar revisions, private source cleanup and upload limits. Poll both accounts after deletion, warn when owner denial takes over 60 seconds, fail if owner access persists at 90 seconds or another account ever reads the file, and identify blocked calendar comparisons in the summary.

- Improve Stage 3 dev acceptance with safe Auth error diagnostics, an owner-selected mail domain and an optional single-account signup check. Full acceptance still requires two distinct users.

- Change the Lighthouse FID gate from worst-of-3 to median-of-5, retaining the 100 ms threshold after first-attempt outliers of 150 ms (#19) and 153 ms (#25) passed on rerun. Use median-run performance/accessibility, median LCP and pessimistic CLS with unchanged numeric budgets; add no warm-up or total-blocking-time assertion.

- Finish remaining release hardening on the already-merged M3/M4b workspace: guard late academic-rule responses, share Settings account access, add aggregate database/runtime/browser checks and scoped tooling patches, and refresh merged-state release documentation. Preserve #26 startup safeguards and all Lighthouse budgets; no new migration or hosted rollout.

- Add M4b P6 unified Today/Week/Month calendar with timetable recurrence, cancellations/rescheduling, accepted/revised academic dates, conservative alias grouping, private evidence, explicit exam labels and accessible responsive views. No new migration or hosted rollout.

- Add M4b P5 revised academic-source versions, conservative before/after matching, saved change reviews and atomic application with stable event IDs, explicit exam/shared-event confirmations, withdrawal/restoration history, idempotent uploads and D4 ownership/RLS. Hosted rollout remains deferred.

- Add M4b P4 local PDF/image extraction, private original review, transactional candidate decisions and academic events with explicit exam-date confirmation, duplicate merge, ownership/RLS and event-aware source erasure. D3 and hosted rollout remain deferred.

- Add M4b P3 private PDF/image calendar sources and atomic, revision-aware timetable CSV preview/import/export with server content validation, private storage policies and retryable deletion. Hosted D2 rollout remains deferred.

- Reduce dashboard startup work with separate account and academic route bundles, cooperative initial rendering, lightweight fixed-English displays and on-demand search; retain all Lighthouse reports and enforce the existing 100 ms input-delay budget for every run.

- Add M4b P2 manual timetable UI: account-backed semester/section/version selection, class and exception CRUD, weekly projection, explicit conflict review and revision-aware saves. Preserve D1 and defer hosted migration rollout.

- Add M4b P1 timetable foundation: scoped sections, versions, entries and recurring exceptions, revision-checked writes, append-only history, shared validation and database isolation/rollback tests.

- Start M3 with a premium cream/charcoal academic dashboard, collapsible sidebar, responsive navigation, GPA charts, subject tables and keyboard search.
- Add persisted appearance controls, reduced-motion support, session targets and activity while retaining the Supabase academic rules editor. The owner-requested restrained visual direction supersedes the earlier mascot and pink theme.

- Adopt the root `BunkBuddy_Codex_Build_Spec.md` as the canonical v2.1 specification and link it from contributor and operational documentation.
- Record the reviewed audit corrections, provisional editable academic rules, existing milestone progress and remaining acceptance gaps.

- Reconcile M2 with the merged M1 baseline while preserving academic rules, editable settings, database tests and core coverage enforcement.

- Add an editable, validated academic-rule settings screen with Supabase email sign-in and per-account persistence.
- Add the initial database migration, user isolation policies, shared Zod schemas, and revision checks for conflicting edits.
- Make MOOC weights and the certificate-only selection toggle runtime-configurable while retaining initial defaults.

- Add user-provided theory and practical assessment configuration, including the P/4 grade band and cumulative credit-weighted CGPA.
- Add MOOC higher-of scoring and configurable, provisional SEGC-V assessment support.
- Preserve pending assessments and document the distinction between supplied rules and officially verified regulations.

- Add the pure TypeScript attendance, weighted marks, grading, GPA, and target SGPA calculation engine.
- Enforce 100% core line coverage and verify the planner against exhaustive marks search.
- Add the example institution configuration with explicit owner-reviewable grading and planner settings.

## 0.1.0 — 2026-12-05

- Bootstrap the v2 TypeScript workspace, Vite preview, CI, and rollback tooling.
- Connect the frontend to Vercel with PR previews and production deployment from main.
- Complete the production rollback drill from B to A, reconcile main through PR #8, and promote recovery Deployment C to undo Instant Rollback.
- Record deployment identities, verification, recovery steps, and the M0 release process in the runbook.
