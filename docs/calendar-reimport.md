# M4b P5: academic calendar re-import and change detection

P5 is rebased onto main after [PR #18](https://github.com/Agni-Codes/bunkbuddy/pull/18) was squash-merged. M2 and D1–D3 are prerequisites. This package adds D4 and extends the existing academic API, local extraction provider and timetable source manager. **No hosted migration, deployment or merge is performed.** TCS, portal automation and live calendar sync remain deferred.

## Workflow and acceptance

1. Under a ready document's current calendar version, choose Upload revised calendar. PDF/PNG/JPG/JPEG, server content checks and the decimal 15 MB limit are inherited from P3. The semester and owner are derived from the existing source and verified BunkBuddy session.
2. Retain the revised original privately as a linked source version. The first revision creates a calendar family and captures accepted event identities. No accepted values change at upload, extraction or comparison time.
3. Extract the revised source through the unchanged P4 ExtractionProvider architecture: local PDF.js/Tesseract, credential-free child environment, bounded work and explicit retry. Partial/failure details remain visible.
4. Build a comparison against both the previous document's observed proposals and the current accepted calendar. The screen groups added, changed, removed, unchanged, ambiguous and duplicate proposals. Before/after values, source quotations, page references and original-version viewing are available. Mobile uses Original/Changes panes.
5. Every proposal starts deferred. Correct the draft, choose Accept/Reject/Defer/Merge and an explicit resolution. Save review draft persists decisions without publishing. Apply reviewed changes requires every row to be resolved and commits the complete revision in one transaction.
6. Accept can add a distinct event, update/restore a matched event while retaining its ID, retain accepted values and attach evidence, or withdraw a missing event from the active calendar. Reject preserves canonical values; the declined proposal is remembered separately for later comparison. Merge adds evidence and never overwrites its target.
7. Source evidence must be reviewed. Updates involving an accepted/new exam, exam merges and exam withdrawals require a new explicit confirmation. Changed draft fields clear confirmations. Shared canonical updates/withdrawals need an additional acknowledgement. University authenticity remains constrained unverified.
8. Applied revisions and accepted event history remain inspectable. Previous originals are retained privately until the owner deletes them. Nothing cancels timetable classes, creates attendance, changes assessments or modifies academic settings.

A missing candidate is only a removal proposal. Partial OCR/extraction, an ambiguous identity or an unavailable previous proposal never establishes cancellation. The user must inspect the revised source and explicitly confirm withdrawal. Withdrawn events retain their IDs, dates, evidence and history and can be explicitly restored when they reappear. They are omitted from the existing active-events endpoint.

All deferred rows must be resolved before applying a revision; use Save review draft to pause. An active comparison blocks another revised upload for that family. To abandon it, explicitly delete its pending source through the existing source-deletion workflow. Failed extraction can be retried on the same retained source; failed physical uploads can be retired and uploaded again. A newer accepted source head cannot be replaced by a stale comparison.

## Matching strategy

The deterministic matcher in packages/shared/src/calendar-matching.ts proposes identities; it never applies them.

- Compare new proposals against the last observed source proposal, not merely the accepted text. Thus an unchanged document does not replace a student's manually corrected title/date/description.
- Prefer an exact normalized proposal, then a unique semantic title, then a unique explicitly supplied exam subject/type combination. Semantic titles remove explicit date/time tokens while preserving course/semester numbers.
- A suggested match must be unique on both sides. Multiple incoming candidates targeting the same event, duplicate proposals and weak same-date/category matches remain uncertain.
- Same-date potential title/category changes are surfaced for manual matching. Unmatched accepted events receive separate not-detected proposals; if manually matched elsewhere, reject the corresponding removal proposal.
- Match ranks are deterministic ordering values, not statistical probabilities or official identity verification. OCR recognition confidence remains separate.
- Merges require an active target with matching category and confirmed dates. An exact active identity constraint prevents duplicates; possible matches require an explicit distinct-event decision.
- Retain starts from canonical accepted values, preserving manual corrections. Update explicitly shows the revised draft beside the current values; the user can edit it before accepting. IDs are preserved on matched updates/restoration.

Optional unknown time, venue, subject or exam type stays null. No university dates, credits or regulations are inferred. Source text is always treated as untrusted data.

## D4 schema and ownership

Forward migration: supabase/migrations/202612070001_m4b_calendar_reimport.sql. Existing migration files remain unchanged.

| Table                    | Purpose                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| calendar_source_families | Owner/semester, original source, current accepted source head and revision                                          |
| calendar_source_versions | Owned parent/version links, ordinal and private checksum identity                                                   |
| calendar_event_links     | Stable family/event association and last observed source candidate, independent of canonical corrections            |
| calendar_reimports       | Upload/extraction/comparison state, pinned family revision/run, signature, timestamps and idempotent review receipt |
| calendar_changes         | Scoped candidate/event match, accepted before snapshot, reasons/flags/options and revision-checked review draft     |
| academic_event_history   | Trusted canonical before/after revisions, event IDs, actor/time and batch provenance                                |
| calendar_import_actions  | Minimal per-row decision audit, target/revision, confirmation facts and whether changes were applied                |

D4 also adds academic_events.calendar_status (active/withdrawn) and restricts exact identity uniqueness to active events. Existing events default active. The P5 API keeps the prior active-event and deletion-preview payload shapes compatible; P5's internal comparison/history includes withdrawal state.

All seven tables have owner-read RLS and deny direct writes, including service-role table mutations. Fixed service-only security-definer RPCs use empty search paths and independently validate owner/semester/source/run/event relationships. Composite FKs protect cross-owner and cross-semester references, including history tombstones without a live event. Reviewer identities, confirmation actors and audit timestamps come from verified server/database context. Strict request schemas reject forged metadata.

D4 wraps the P4 review entry point: child versions, superseded roots and roots with an open comparison cannot bypass P5's transactional change review. Ordinary P4 review remains available for initial sources. The underlying P4 function is private to its owner; clients and the service role cannot call it directly.

Canonical history is recorded for existing and future events, including P4 metadata changes. Deleting an account still cascades account metadata; the trigger avoids creating history during owner deletion. Physical account-file cleanup remains the existing P3 lifecycle responsibility.

## Idempotence, concurrency and failure recovery

Private SHA-256 identity is unique within a calendar family. Re-uploading byte-identical retained files returns their existing source/comparison, even with a new request UUID; it does not re-extract, duplicate events or roll back the current calendar. Reopening an older identical file is a read of that version, not a revert command. Different PDF bytes with equivalent text are compared normally and can be retained without duplicate events.

One active import per family, family/source/run/row revisions, a full comparison-input signature and canonical-row locks protect application. The input signature includes source state, extraction/candidates, linked event proposals, accepted revisions and same-semester duplicate context. An intervening change rejects the save/apply and preserves the previous calendar and the local draft. Explicit rebuilding discards review drafts only after acknowledgement, recalculates current inputs and pins a fresh lineage revision without replacing a newer accepted source head.

Review operation UUID plus a server-computed apply/decision hash supports identical response-loss retries. Reusing an operation with changed decisions or stale revisions fails. Before any canonical write, all rows, selected targets, confirmations and duplicate resolutions are validated. Any late constraint failure rolls back events, evidence, bindings, history and source-head changes together. An applied replay returns its receipt without repeating mutations.

The existing extraction deadline/nonce rules remain. Restarted or failed workers cannot publish; overdue runs fail on the next read/start and need explicit retry. Identical same-owner/source/revision/page preview requests share only one in-flight native render. Other pages still respect the per-process render cap. The viewer offers an explicit retry, or a private download with a separate acknowledgement that the user inspected the page.

Operational comparison limits: 300 extracted candidates, 600 linked events, 2,000 same-semester canonical events, 900 comparison rows and 50 displayed match options per row. Excess scope fails visibly without replacing accepted data. P4's file/page/pixel/text/time limits still apply. Large ambiguous sets require manual resolution; limits are initial named constants, not university rules.

## Source deletion and retained evidence

P3/P4 source retirement still previews affected accepted events and requires the owner's Keep/Delete choice. D4 additionally cancels dependent unfinished comparisons, clears comparison snapshots/drafts and fingerprints, removes the retired version's checksum identity and respects P4's erased candidates/pages/worker leases. Late extraction results cannot recreate erased data. Private original cleanup and retry continue through the Storage SDK; no public or signed original URL is introduced.

Keep preserves accepted canonical values, event IDs, canonical revision history and minimal audit references. It erases raw source extraction, proposals, quotations and recognition scores. Accepted titles/descriptions may contain text explicitly chosen as canonical event data; Keep retains those values and their accepted history deliberately.

Delete accepted events is a separate hard deletion through the existing source lifecycle. It erases canonical before/after history values and affected comparison snapshots, leaving minimal IDs, actor/time and decision metadata. Independent retained source documents remain private; their raw content is not erased by deleting another source. Multiple-source deletion still needs explicit acknowledgement. Database metadata retirement and physical object deletion are not atomic; the existing cleanup scheduler closes failures/late-upload windows.

## Verification and recovery

Tests execute actual M2/D1/D2/D3/D4 SQL and scoped roles, real Fastify/Supabase SDK requests, synthetic private object transport and real local PDF extraction. Matching tests cover unique/ambiguous/duplicate identities, missing evidence, corrections, withdrawals and partial extraction. API/browser tests cover repeated files, concurrent uploads, failed/retried extraction, source deletion during processing, exam confirmation, atomic changes, stale drafts, dark/mobile review and keyboard dismissal.

Run pnpm install --frozen-lockfile, pnpm lint, pnpm typecheck, pnpm test --coverage, pnpm build, node scripts/check-js-budget.mjs, pnpm test:e2e and pnpm exec lhci autorun. Required GitHub CI includes verification, browser tests, Lighthouse and secrets scan. Core line coverage remains 100%. Hosted acceptance is separate from local test success.

Prefer forward correction after any D4 use. Keep the D4-aware API if rolling the UI back; an older strict P4 API cannot safely interpret withdrawal state. Stop P5 writes before recovery. The guarded rollback refuses source families, imports, withdrawn events or non-baseline history; on an empty disposable database it removes only D4 objects, restores the original P4 review RPC/index and leaves M2/D1–D3 intact. Rollback/reapply is tested. Never run a destructive rollback over accepted history.

TODO(owner): separately approve development D4/API rollout and verify hosted Auth/RLS/Storage, real transaction contention and source cleanup. Retain VITE_ACADEMIC_API_URL, ACADEMIC_ALLOWED_ORIGINS, ACADEMIC_CLEANUP_SCHEDULE, ACADEMIC_WORKER_MEMORY_LIMIT, ACADEMIC_WORKER_CPU_LIMIT and ACADEMIC_WORKER_EGRESS_POLICY deployment decisions from P3/P4, plus backup/privacy retention policy. No new external provider, secret or portal permission is introduced.

Limits: English line-based extraction; complex tables, missing years and weak identity require human corrections. Byte identity is not semantic equivalence. All review rows must resolve before atomic application. No durable queue, institutional authenticity verification, external synchronization or unified calendar projection is included.

Local verification on December 7, 2026: lint/typecheck/build passed; 161 tests across 20 files and 13 browser tests passed; tracked line coverage is 93.33% and core remains 100%. Initial JavaScript is approximately 82.4 KB gzip, below the 180,000-byte budget. Configured production-page Lighthouse assertions pass across three runs (performance/accessibility 100/100); this audit targets the public built page, while authenticated review is covered by browser tests. Production dependency audit reports zero advisories; the full workspace retains the same 11 inherited development-tool findings as #18 (1 critical, 4 high, 6 moderate). No dependencies were changed. Production-only packaging is checked separately from hosted deployment. A Docker engine is unavailable locally, so the container image itself and real hosted acceptance remain untested.
