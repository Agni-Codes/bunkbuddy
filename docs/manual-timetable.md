# M4b P2: manual timetable

P2 adds the account-backed /timetable route on P1 (PR #15). P1's D1 migration, RLS policies, RPC and shared schemas are unchanged. D1 has **not** been applied to hosted Supabase. No schema deployment command is part of this package.

## Screens and workflow

1. Sign in to BunkBuddy with the existing Supabase email/PKCE flow. Select or create a semester, section and timetable version.
2. Enter a version label and IANA timezone. Dates may remain unknown in a draft; activation requires explicit start and exclusive end dates.
3. Add classes with a subject label, weekday, minute-precision start/end and explicit positive integer attendance units. Faculty and room may be unknown. Theory and lab are independent entries; duration never invents credits or attendance units.
4. Review the weekly projection or use the Classes list to edit/delete a saved entry. Confirm deletion explicitly. Deletions use P1 soft-delete and retain history.
5. Use Exceptions for a holiday, closure, exam-day note, cancellation or one-time rescheduling. Choose an explicit teaching effect: information-only events do not cancel classes. Weekly rules require a specific entry, original weekday, interval and exclusive end. One-time changes derive the exclusive end as the following calendar date.
6. A reschedule stores one replacement on the original exception, marks the original occurrence moved and displays the replacement once, even when its original date is outside the viewed week. Blank replacement faculty/room inherits the original, including unknown values.

Every record entered through this screen is manual and unverified. An exam-day note supplies no official examination date, subject or venue. No calendar document or provider data is imported. Planning changes do not update recorded attendance, marks, credits, GPA or academic settings.

The weekly view uses the selected version's timezone for Today and date-only UTC arithmetic for calendar days. Explicit version bounds are respected. Draft/archived versions are identified as planning previews. Dates, units and source notes come from the user; the application ships no university timetable seed.

## Persistence and conflict handling

Production code uses the Supabase SDK with the signed-in user's token and public anon key. Reads are filtered by owner and selected scope as well as protected by P1 RLS. There is no client service-role key, timetable local-storage cache, fixture fallback or production test login.

All timetable writes call m4b_save_timetable. Create IDs are generated once per editor, and updates/deletions send the revision captured when that editor opened. An HTTP success with applied=false remains unsaved. Warnings identify the conflicting owned record; nonblocking conflicts can be acknowledged with a retry of the exact reviewed request. Changing a field discards the previous acknowledgement. The other record is never overwritten.

Active-version and intersecting exception conflicts marked requires_resolution cannot be bypassed. P1 conservatively rejects intersecting weekly exception ranges even if their intervals would not coincide. Resolve or retire the existing exception explicitly; P2 does not invent precedence.

Stale saves preserve the draft and cannot automatically advance its revision. The user can copy the draft, then explicitly replace it with the latest saved values before editing again. Refreshes preserve an open editor's revision. Auth identity changes clear query data and unmount account-specific drafts; token refreshes preserve them. Reads receive abort signals. Save failures remain visible, with no automatic offline replay.

Original exception date, target entry and recurrence identity are immutable while editing, as required by P1. Retire and recreate an exception to change that identity. P1 blocks parent deletion or weekday changes when live exceptions would be orphaned.

## Design and integration

The timetable mounts inside the M3 cream/charcoal shell already merged in main. One shared sidebar, top bar, theme, account and query context serves the existing academic screens and the real timetable. Native editor dialogs retain focus containment and keyboard dismissal.

PRs #13, #14 and #15 are squash-merged into main. P2 is rebased onto that baseline using the audited old-parent cut; only P2 is replayed. Existing M3 sample screens and account-backed academic rules remain available. Timetable data is never replaced with sample fixtures.

React Router, TanStack Query and self-hosted Figtree match the planned stack. Timetable editing code is lazy loaded; the shared query/auth providers and self-hosted fonts are initialized once by the application shell. Academic settings now shares the same Supabase singleton. Vercel SPA rewrites preserve direct route entry alongside all existing build/install configuration.

## Verification

- Core unit tests cover calendar validation, leap days, exclusive bounds, timezone-specific Today, units, recurrence, cancellations, ambiguous exceptions and rescheduling across week boundaries. Existing core line coverage remains 100%.
- Repository/form unit tests cover owner/scope filters, response validation, revision/conflict arguments, unknown fields, explicit units and clearing stale replacement fields.
- Browser tests run the real React UI and Supabase SDK against a **test-only** HTTP facade backed by PGlite. It applies the actual, unmodified M2 and D1 migrations, switches authenticated SQL identities and executes the actual RPC/RLS. Responses are not static timetable mocks. The facade is outside application source and cannot enter the production bundle.
- Browser cases cover CRUD and reload, unknown values, multiple scopes/accounts, nonblocking and blocking conflicts, stale draft preservation, explicit reload, recurring cancellation, holiday, one-time replacement, deletion, missing D1, sign-out, mobile overflow and keyboard dismissal. Existing academic-settings browser tests remain.
- Run pnpm lint, pnpm typecheck, pnpm test --coverage, pnpm build, node scripts/check-js-budget.mjs, pnpm test:e2e and pnpm exec lhci autorun. CI additionally scans secrets.

PGlite does not establish hosted PostgREST/Auth acceptance. A development Supabase project with D1 must later verify email redirect allowlisting (/timetable), RPC grants, real session expiry, concurrent clients and persistence across devices. This PR neither provisions that project nor installs D1. The hosted preview must honestly show configuration/foundation availability instead of substituting data.

## Dependencies, limits and recovery

- Review P2 against the post-#15 main. Squash merge requires separate owner approval; descendants remain untouched.
- No CSV, document upload, PDF/image extraction, OCR, Google Calendar or TCS integration is included.
- There is no background sync, offline write queue, audit-history browser, soft-delete restoration UI or institution-wide room/faculty availability service in P2.
- Subject labels can be entered without creating M2 subjects or inventing credits. A subject-link picker is a later enhancement; existing subject links on edited records are preserved.
- M2 permits one semester number per account. Repeating that number in another academic year needs a separately reviewed term-identity change, as recorded in P1.
- Section/version deletion and section renaming are not exposed by this package; timetable entry and exception CRUD are available. Existing P1 relationships stay authoritative.
- TODO(owner): configure/approve a development Supabase environment and trusted Auth redirect origins before live acceptance. Hosted D1 rollout remains a separate explicit decision. No university dates, grading rules or credits are newly asserted as official.

Rollback P2 by redeploying the previous frontend. Leave additive D1 data and revision history intact; no SQL rollback is necessary for a UI revert. P1's backup/recovery procedure remains in supabase/timetable-foundation.md.
