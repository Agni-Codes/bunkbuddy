# M4b P4: academic calendar extraction and review

This package is rebased onto main after [PR #17](https://github.com/Agni-Codes/bunkbuddy/pull/17) was squash-merged. P1/D1, P2 and P3/D2 remain prerequisites. No hosted Supabase migration, storage policy or service deployment is applied by this change. The approved M4b direction supersedes older portal-integration scope: TCS, live calendar sync and automatic publication stay deferred.

## Architecture and workflow

The existing academic API authenticates every request with BunkBuddy Auth and derives ownership from the validated session. The browser never supplies an owner, reviewer, provider code, storage key or verification actor. All files stay in the existing private bucket; original bytes are unchanged.

1. Upload a validated PDF, PNG, JPG or JPEG with P3. Sources start and remain unverified.
2. Choose Review calendar, then Extract academic events. A 202 response identifies a persisted extraction run. Repeating the request's UUID does not dispatch another worker.
3. The local PDF.js/Tesseract provider extracts digital text or performs local English OCR. See [ADR 0002](adr/0002-local-academic-extraction.md). Completed pages survive partial processing failure; errors are safe codes, never raw parser text or credentials.
4. Candidate proposals retain page, extracted line, quoted evidence, method, provider run and uncertainty. Extracted text is untrusted data, displayed as React text. No candidate changes attendance or the timetable.
5. Review the private rendered original alongside candidates. Edit titles, dates, categories, descriptions and optional exam details. Dates use a first/last-inclusive UI and exclusive-end database interval. Unknown year, ambiguous dates and missing details stay blank; the parser does not infer institutional dates.
6. Choose Accept, Reject, Defer or Merge. Leave unchanged is the default. Defer saves corrections without accepting. Source evidence must be explicitly reviewed for acceptance/merge. Exam and exam-period dates require a separate explicit confirmation; changing draft fields clears the UI confirmations. This records the student's review, never official university verification.
7. Save the selected decisions together. The server locks source/run/scope, checks revisions and duplicate rules, and creates events, evidence and audit entries in one transaction. Failed or stale batches write nothing. Reload is explicit and discards drafts only after the user chooses it.
8. Accepted academic events appear under private sources, with dates, personal exam confirmation and provenance. Exact duplicate events cannot be inserted. A probable date/category or title match requires an explicit distinct-event acknowledgement; merging adds evidence without replacing accepted canonical values. Merge requires matching category and dates and the current target revision.

The provider returns candidate categories holiday, vacation, closure, exam, exam_period, semester_start, semester_end, semester_period and other. Explicit 24-hour times, subject, exam type and venue are retained when available; absent details stay null. Numeric day/month values are accepted only when unambiguous. Multiple dates, reversed ranges, incomplete ranges and poor OCR are flagged.

## Enforced processing limits

| Boundary            | Initial limit                                                     |
| ------------------- | ----------------------------------------------------------------- |
| Original upload     | 15,000,000 bytes; existing extension/MIME/decoded-content checks  |
| PDF acceptance      | 250 pages, inherited from P3                                      |
| PDF extraction      | First 40 pages; additional pages produce a partial-result warning |
| Input image         | 20,000,000 decoded pixels                                         |
| Rendered/OCR page   | At most 4,000,000 pixels                                          |
| Text                | 50,000 characters/page; 500,000 total                             |
| Candidates          | 300/run, explicit truncation warning                              |
| Extraction deadline | 120 seconds from database run creation, including download        |
| Page rendering      | 30 seconds, pages 1–40                                            |
| Worker Node heap    | 256 MB; native allocations need host memory limits                |
| Concurrent work     | One extraction plus one page render per API process               |
| Start requests      | 5/minute/IP, plus existing global API rate limit                  |

The extraction worker is a static child process with no inherited service environment, no stdout/stderr collection and a hard kill deadline. PDF scripts/actions are not executed as application instructions. No crops, OCR caches or originals are written to temporary files by this provider. Packaged PDF fonts/CMaps/WASM and OCR assets avoid runtime model downloads. This does not replace a hardened host sandbox or antivirus policy.

TODO(owner): configure ACADEMIC_WORKER_MEMORY_LIMIT, ACADEMIC_WORKER_CPU_LIMIT and ACADEMIC_WORKER_EGRESS_POLICY in the container host. These are named deployment placeholders, not environment variables read by the application. Confirm available memory with simultaneous upload/extraction/render workloads before enabling production traffic. Retain P3's TLS, exact origins, service-secret and cleanup schedule decisions.

## D3 migration and security

Additive migration: supabase/migrations/202612060003_m4b_calendar_review.sql, after M2, D1 and D2.

- extraction_runs: owned source/semester scope, source revision, provider/version, status, start/finish/deadline, nonce lease, completed pages, errors, revision and last review receipt.
- event_candidates: immutable original proposal and separate editable draft, full run/source/semester owner FK, page/line/quote, recognition confidence, uncertainty, status and revision.
- academic_events: canonical reviewed fields, owner/semester FK, revision, server-derived reviewer/time and explicit exam confirmation actor/time. officially_verified is constrained false.
- event_evidence: event/candidate/run/source scope, page/line/quote/method/score and source-deleted tombstones. Composite relationships prevent cross-user and cross-semester attachment.
- academic_review_actions: minimal action metadata, server reviewer, operation/event references and revisions; no retained quotation or draft snapshot.

Every new table has owner-read RLS. Direct writes are denied, including to the service role; fixed security-definer functions own mutations. Only the service role can execute extraction/review/lifecycle RPCs. The API verifies Auth before using that privilege. Clients cannot forge reviewers, official verification, candidate proposals, source status or worker results. Evidence quotations must match a stored extracted page line before candidates can be staged.

Review CAS covers the run and every candidate, plus merge targets. Operation UUID plus a server-computed decision hash permits an identical last-operation retry; changed payloads or older revisions fail. Same-semester acceptance is serialized and an exact normalized identity index prevents duplicates. Optional times/subject distinguish genuinely different sessions. Potential duplicates need explicit acknowledgement; targets never receive silent edits.

No public or signed file URL is generated. Original and page requests are authenticated and owner-checked, including a source-state recheck after rendering. Responses are private/no-store with nosniff/no-referrer; transient browser Blob URLs are revoked. Accepted events remain within the student's account and never enter a public feed.

## Deletion and evidence retention

Deletion first obtains a current affected-event plan. The dialog shows each event, revision and number of supporting sources. Keep is the default; deleting accepted events is an explicit alternative. Shared events require an extra acknowledgement before deletion. The commit compares the entire reviewed event/revision set, preventing a new acceptance or evidence merge from being silently missed.

Keep retains accepted canonical values (including user-reviewed title/description/dates), personal confirmation and minimal audit/provenance IDs/page references. It erases this source's original file, extraction pages, raw proposals/drafts, evidence quotations and recognition scores. Evidence becomes source_deleted with an erasure timestamp; the UI says that the original is unavailable. Keeping canonical event data does not promise to erase text that the user explicitly accepted as event values.

Delete removes affected canonical events and their evidence, with extra confirmation for events shared with another source. Related candidates in other sources are deferred and their revisions/receipts invalidated. Those independent source documents remain private and can be reviewed again.

Retirement cancels running leases and clears the worker nonce in the same database transaction as evidence cleanup. Completion locks and rechecks source/run status and nonce, so late work cannot recreate deleted data. The active API aborts its worker immediately; another service process notices retirement or is killed at its deadline. Memory is released on worker exit.

P3's Storage SDK cleanup, failed-cleanup status, upload leases, metadata scrubbing and tombstone reconciliation remain. The four-argument m4b_source_delete wrapper stays compatible for already-retired cleanup and sources without accepted events. It fails closed if accepted-event revisions were not reviewed. Database and Storage do not share a transaction: failed physical cleanup remains pending and inaccessible until retry. Provider backups follow the owner's retention configuration.

## Verification, recovery and outstanding deployment

Tests use synthetic documents only. Database tests execute actual M2/D1/D2/D3 SQL and scoped roles. API tests use Fastify, the Supabase SDK, real SQL and isolated test-only Auth/Storage transport. Real provider tests read digital/scanned PDFs and PNG/JPEG bytes with packaged OCR. Browser tests cover evidence review, ambiguous exam correction, explicit confirmation, duplicates/merge, Keep-on-delete and responsive layouts. Child-process provider code is exercised by integration tests but cannot contribute V8 coverage to the parent process's report.

Required commands: pnpm install --frozen-lockfile; pnpm lint; pnpm typecheck; pnpm test --coverage; pnpm build; node scripts/check-js-budget.mjs; pnpm test:e2e; pnpm exec lhci autorun. Production packaging must retain worker.mjs, TS source, native optional dependencies and packaged OCR/PDF assets. No test fixture belongs in production.

Use a long-running Node/container service; extraction work continues after the HTTP 202 response and is unsuitable for a request-scoped serverless lifetime. A restart makes overdue runs fail on the next API read/start; the student explicitly retries. No durable queue or unattended ingestion exists yet.

For rollback, stop new extraction/review work and redeploy P3. Retain D3 data and the event-aware lifecycle, or disable source deletion in the older API: a P3 UI cannot review D3 accepted-event dependencies. Prefer a forward fix after any real use. The guarded rollback script refuses any D3 data; on an empty disposable development database it drops D3 objects and restores the exact D2 fail-closed source function. Tests verify rollback/reapply; M2/D1/D2 and original files remain intact.

TODO(owner): approve a development migration/service deployment, validate real Supabase Auth/RLS/Storage and two-client concurrency there, configure runtime resources/egress/cleanup/backups, and review retention policy with university documents. No hosted deployment was attempted. Docker image execution requires a container engine; production-only package/worker smoke tests are separate evidence.

Limitations: English OCR and conservative line parsing; complex tables, multicolumn layouts and split-page dates need manual corrections. Extraction beyond page 40 requires a smaller source. Arbitrary multilingual/model selection, canonical event editing after acceptance, unified calendar projection, live calendars and institutional authenticity verification are future work. No real university dates, credits or rules are seeded.

Dependency review on December 6, 2026: the production audit reports zero advisories. The full workspace audit retains the same 11 development-tool findings as the P3 parent (1 critical, 4 high, 6 moderate). This package does not update those inherited tools. The production-only package passes real PDF extraction, page rendering, packaged English OCR and API health smoke tests. A Docker engine is unavailable locally; the container image itself and hosted acceptance remain untested.

P5 extends this baseline with [reviewed re-imports and source versions](calendar-reimport.md), preserving the provider architecture and source-deletion lifecycle. Post-acceptance changes from revised documents now use D4 comparison and canonical revision history; arbitrary canonical editing remains outside this package.
