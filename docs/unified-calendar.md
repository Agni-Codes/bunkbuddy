# M4b P6: unified academic calendar

P6 adds the account-backed /calendar route on main after PR #19 was squash-merged. It is a read-only projection of existing records. There is **no new migration**, hosted database change, extraction job, dependency or external synchronization. Preserve M2 and D1–D4 history.

## Data and behavior

| Input                              | Calendar behavior                                                                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Live D1 timetable versions/entries | Active versions within explicit teaching dates. Draft previews require opt-in; archived versions stay hidden.                                |
| D1 recurring exceptions            | Reuse P1 recurrence, including intervals, cancellations, unresolved overlaps and cross-week rescheduling.                                    |
| D3/D4 academic_events              | Only active, personally reviewed records for the owner/semester. P5 accepted revisions retain IDs; withdrawn events disappear after refresh. |
| D3 event_evidence                  | Private source identity, page/line, quotation and deletion tombstones. Originals use the authenticated P4 viewer.                            |
| Candidates and comparison drafts   | Never included in the unified feed.                                                                                                          |

Academic events are semester-wide and appear for all sections. Timetable occurrences remain section-specific. Overlapping active versions are shown with warnings; P6 never chooses precedence.

**Academic overlays do not automatically cancel teaching.** Accepted academic events have no teaching-effect field. Holidays, closures, vacations and exams that share class dates generate conservative warnings. Explicitly save teaching exceptions in the existing manager. Calendar viewing never writes records, changes attendance or propagates P5 revisions into independent manual exceptions.

Saved attendance units remain explicit, including two-unit labs. Identical slots group only within one section/version when stored subject ID or normalized subject code, times, units, resources, original date, status and exception notes match. All entry IDs/alias labels remain in details. Theory and practical streams stay separate; unknown identities are not guessed from similar names. The existing editor exposes optional Subject code for identifying genuine aliases through the unchanged revision-aware D1 save RPC.

## Dates and verification

- Today uses the selected IANA timezone, updating across midnight and visibility changes. Civil-date arithmetic handles Monday weeks, leap years and DST.
- Month uses six weeks with adjacent-month dates distinguished. Mobile displays a sequential agenda with the same events.
- Classes use the version timezone. Other-zone versions are visibly omitted until their timezone is selected; times are never silently converted.
- Academic dates remain date-only. Optional source times have no stored timezone and are labelled as provided. Exam/holiday overlap warnings are date-level, not claims of a timed clash.
- Version bounds determine teaching. Semester documents are overlays, never authority to invent unknown teaching boundaries.
- Individual exams say Exam date confirmed by you only when the existing actor and timestamp match the owner; otherwise Exam date unconfirmed. An exam period is a reviewed window, never invented daily appointments.
- Personal review does not verify university authenticity. Manual dates and draft previews remain identified as unverified/unconfirmed.

## Read path and security

The Supabase SDK reads timetable tables with the user's token, owner/semester/section filters and existing RLS. The projector also rejects mismatched owners, semesters, sections and version relationships.

The academic API adds GET /v1/semesters/:semester/calendar with strict start/end query dates and an exclusive end, covering 1–42 days. It verifies semester ownership before service-role reads, returns overlapping canonical events only, and reads evidence only for those accepted event IDs. Existing write contracts remain unchanged. Responses are no-store/private; no public file URL is created.

Keyset pagination continues until an empty page even below the requested 500-row provider limit. Each timetable table and overlapping academic read caps at 5,000 records; evidence caps at 10,000 and expanded occurrences at 5,000. Exceeding a cap fails visibly, never truncates silently.

Query keys include identity and scope; browser requests receive abort signals. Identity changes clear caches and unmount private details. No calendar data persists in local storage. Server reads retain existing 30-second per-request database timeouts and operational caps.

Refresh/window focus reload canonical state. Events and evidence are separate bounded reads, not a transactionally frozen snapshot. Concurrent reviews/deletions can require refresh; failures label the feed incomplete while preserving useful data. Private previews recheck current source ownership/lifecycle through P4. Deleted originals cannot be recreated.

## UX and accessibility

The shared cream/charcoal shell links Timetable and Calendar. The new screen provides Today/Week/Month, semester/section/all-sections, timezone, date navigation, Today shortcut, event filters and explicit draft previews. Details show source evidence, units, aliases, status and manager links. Loading, empty and incomplete-data states are distinct.

Native controls support keyboard use; arrow keys move among visible date headings, Tab reaches events and Enter opens a day. The native modal contains focus, supports Escape and restores the trigger. Status, verification and conflicts use text alongside color. Browser checks cover desktop, 390 px mobile, overflow, dark theme, keyboard/modal behavior, evidence and account isolation. This is not a full assistive-technology audit. CI Lighthouse measures the public entry page, not the authenticated calendar.

## Verification and recovery

Run lint, typecheck, all tests with coverage, build, JavaScript budget, browser tests and Lighthouse using the existing package scripts. Synthetic fixtures use actual D1 save RPCs and P3/P4 private upload, extraction and explicit review against isolated M2/D1–D4 migrations. Test-only dates/titles never seed production. A lower transport page cap verifies pagination; tests cover pending candidates, accepted P5 revisions and source deletion.

Rollback: revert P6 and redeploy the P5 frontend/API together. No database rollback is needed. Optional subject codes explicitly saved through the unchanged D1 editor remain valid D1 records. Preserve the D4-aware backend and private storage/cleanup policies. No command targets hosted Supabase.

## Owner follow-ups and dependencies

- TODO(owner) Approve later D1–D4 development rollout/API deployment separately; this PR installs nothing hosted.
- TODO(owner) Allowlist the trusted /calendar Supabase email redirect when deploying, preserving /timetable.
- TODO(owner) Confirm source dates, exam evidence, timetable bounds, subject identities and teaching exceptions. No official university dates, credits or rules are bundled.
- TODO(owner) Decide later whether academic events need section scope, source timezones or explicit teaching linkage before offering automatic timed resolution.

Dependency order: #15 → #16 → #17 → #18 → #19 → P6. P6 uses main's single M3 application shell, account provider and query cache; no separate calendar navigation or appearance state is mounted.
