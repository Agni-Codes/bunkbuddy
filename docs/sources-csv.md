# M4b P3: private academic sources and timetable CSV

P3 is rebased onto main after PR #16's squash merge and uses the single M3 application shell. D2 adds sources and import staging; it does not change M2/D1 tables, RPCs or shared timetable schemas. **No migration, bucket or API service has been deployed to hosted Supabase by this package.** Existing manual timetables, exceptions, calculations and academic settings remain available.

P4 extension: [calendar-extraction.md](calendar-extraction.md) adds local extraction/review and the event-aware deletion lifecycle. The no-extraction statements below describe the P3 baseline; D3 replaces its fail-closed deletion guard with explicit accepted-event review.

## Setup and deployment boundary

The academic API is a separate Node/Fastify service in apps/academic-api, matching the specified server stack. It has no portal routes, portal credentials, OCR, calendar extraction, AI calls or external calendar access. See [ADR 0001](adr/0001-academic-ingestion-api.md).

1. On an approved **development** Supabase project, inspect/back up first, then install M2, D1 and migrations/202612060002_m4b_sources_csv.sql in order. D2 expects Supabase's existing Auth and Storage schemas. Do not put SQL application in a frontend build.
2. Configure the API host with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Keep the privileged key exclusively on that server, never in VITE variables or web requests. SUPABASE_URL must use HTTPS except for localhost development.
3. Set ACADEMIC_ALLOWED_ORIGINS to a comma-separated exact list of trusted web origins, and ACADEMIC_API_PORT (default 3001). The service verifies each BunkBuddy JWT with Supabase Auth before reading request data. It accepts no client user ID or storage key.
4. Start with pnpm --filter @bunkbuddy/academic-api start. For a container, build from the repository root using apps/academic-api/Dockerfile. The root .dockerignore excludes credentials and generated artifacts. The API needs a TLS-terminating host; the browser rejects non-HTTPS API URLs outside localhost.
5. Set VITE_ACADEMIC_API_URL on the web deployment and rebuild. This is a public service URL, not a key. Retain existing Supabase settings and Auth redirects. CORS explicitly supports authorized GET, POST and DELETE; credentials are not sent as ambient cookies.
6. Configure the API host's scheduler to run pnpm --filter @bunkbuddy/academic-api cleanup. ACADEMIC_CLEANUP_SCHEDULE is a named owner configuration placeholder for that host setting; the app does not register a schedule. The command revisits deleting/cleanup_failed sources and deleted tombstones to remove bytes left after an interrupted or late upload. It never selects ready originals. Output contains counts only.

TODO(owner): supply VITE_ACADEMIC_API_URL, ACADEMIC_ALLOWED_ORIGINS and ACADEMIC_CLEANUP_SCHEDULE, approve a development deployment and migration application, and choose the host's TLS/proxy, resource limits, cleanup frequency and backup retention. Defaults limit uploads to 10/minute/IP, overall requests to 120/minute/IP and processing to two simultaneous uploads per process. Trust-proxy is disabled; configure trusted ingress deliberately before a wider rollout. No university date, credit or grading-policy decision is introduced.

The web preview alone does not provision this service or D2. Missing configuration/foundation produces a visible unavailable state; it never substitutes fixture data.

## D2 schema and access control

- **academic_sources**: authenticated owner, existing semester FK, document/timetable_csv kind, immutable owner/UUID object key, original filename, detected MIME, byte size, original SHA-256, upload lifecycle, timestamps, revision and upload lease. Verification is constrained to unverified. Upload or user possession never establishes university authenticity.
- **timetable_import_batches**: owner/source/semester/section/version composite relationships, version revision captured at preview, staging/committed/discarded status, revision, commit decisions and minimal count receipt.
- **timetable_import_rows**: owned batch scope, ordinal data record number, normalized payload/errors, stable proposed Add UUID, same-scope existing match and revision, and the existing values used by review. Composite FKs prevent a foreign owner or incompatible semester/section/version match.

All three tables have owner-read RLS. Browser writes are denied. Only the academic server role can execute source lifecycle and import functions; clients cannot forge validation, source status, source ownership or parsed row data. Every privileged function independently checks the verified owner and relationships. Security-definer functions use an empty search path and fixed queries.

The academic-sources bucket is private, with a 15,000,000-byte limit and PDF/PNG/JPEG/CSV MIME allowlist. Restrictive policies deny direct browser insert/update/delete, including when another permissive Storage policy already exists. Reads require matching owned ready-source metadata; a narrow boolean helper avoids granting anonymous users metadata-table access. Service-created objects do not rely on Storage's nullable owner_id field.

Originals are uploaded/downloaded/deleted through the Storage API, never by deleting storage.objects rows in SQL. The application issues no public or signed file URLs. View/download uses an authenticated, owner-checked API response with no-store/private caching, nosniff and no-referrer headers. Browser blob URLs are temporary, revoked when the viewer closes or the account/scope unmounts. PDF viewing is sandboxed; browser support varies and a private download is available.

## Files and retention

PDF, PNG, JPG and JPEG are accepted. The server enforces the exact decimal **15 MB = 15,000,000 bytes**, independently of client checks and multipart overhead. Extensions and declared MIME must agree with parsed content. pdf-lib rejects damaged/encryption-marked PDFs; sharp verifies the reported image type and decodes pixels, rather than trusting MIME or signatures alone. Operational caps are 250 PDF pages and 20,000,000 image pixels. Corrupt, oversized and unsupported files are rejected without a source being accepted. Original bytes are retained unchanged; no OCR, date extraction or image re-encoding is performed.

Lifecycle: uploading → ready/failed, then an explicit owner deletion → deleting/cleanup_failed → deleted. The server uses an upload reservation, no Storage upsert and a two-minute upload lease. A lost finalization response is reconciled against database status before any compensation; an already-ready original is never removed by that recovery path. A delayed upload cannot mark a deleting/deleted source ready.

Deleting a source requires an explicit confirmation that accepted timetable classes remain. It immediately retires the source from viewing and commits, erases all unaccepted import rows/snapshots, discards staged batches, removes the original through Storage, and scrubs filename/hash/size/MIME from the tombstone. Committed batch receipts retain only scope, decisions/IDs and counts; accepted timetable rows and their P1 history remain. Source-linked data never cascades into attendance, GPA, marks or settings.

Storage and PostgreSQL cannot share one transaction. Failed cleanup stays visible and can be retried using the latest revision. In-flight uploads can delay final cleanup until their lease is released/expires. The reconciliation command revisits tombstones as well, closing the crash/late-upload cleanup window. Configure it before operational use; physical cleanup during provider outages is pending until a successful retry. Private reads remain denied while cleanup is pending.

P3 has **no accepted academic_events or extraction data**. D2 fails closed if an academic_events table later appears: source deletion is blocked until that milestone installs an event-aware workflow. P4 must show affected accepted events and obtain an explicit Keep/Delete choice before deleting any; kept events must retain source-deleted provenance, and multiple-source evidence must be handled deliberately. P3 does not claim to implement event deletion or silently delete future events.

Provider backups are governed by the configured provider retention policy; removing the active object does not promise instant erasure from backups. Before future account deletion, explicitly purge source objects (including tombstones) while ownership metadata is still present; account-level orphan reconciliation belongs to that lifecycle rollout. Structural decoding is not an antivirus scan or an assertion that a PDF is trustworthy. Sources remain private/unverified.

### Owner reads after deletion

The academic API checks source status on each request and must refuse a
retired original immediately. A direct, authenticated Storage request by
the former owner may still receive a cached copy. [Supabase Smart CDN](https://supabase.com/docs/guides/storage/cdn/smart-cdn)
documents up to 60 seconds for deletion updates to reach the edge. It also
describes authenticated responses cached against an existing access token.
The propagation estimate does not guarantee a cutoff for every authenticated
read or clear copies already held by a browser.

[M7 acceptance](acceptance-dev.md#reading-m7-deletion-results) allows only
the owner's direct Storage read to take time to stop. It warns after 60
seconds and fails if access persists at 90 seconds. Another account must
never obtain the file. This test policy changes no permissions. RLS can hide
a remaining object, so the owner must also verify its absence in Dashboard
under Storage → `academic-sources` using the exact run object path.

## CSV version 1

CSV is a separate ingestion path. Original UTF-8 .csv bytes are retained privately as timetable_csv sources after parsing. Invalid structure, binary/invalid UTF-8, unknown/duplicate headers and more than 1,000 records reject the preview. Invalid individual values produce visible row errors and can be skipped while valid rows are selected.

Required, case-sensitive headers:

schema_version,subject,weekday,start_time,end_time,academic_section,attendance_units

Optional headers:

text_encoding,semester_id,section_id,version_id,entry_id,revision,subject_code,faculty,room

Use schema_version 1, ISO weekday 1–7, HH:mm or HH:mm:00, positive integer attendance units, and the selected section's label. Any supplied semester/section/version IDs must match the explicit target. Faculty/room/code can be blank. Free text is trimmed consistently with the manual editor and limited to 500 characters in this ingestion path. There is no arbitrary column mapper, semicolon dialect or locale-dependent time inference. A downloadable template and a full export provide the supported format.

The preview displays the selected semester/section/version, valid/invalid record counts, imported values, matched existing values/revision, and Add/Update/Skip for every row. All rows initially Skip. Invalid/ambiguous rows cannot Add or Update. Existing stable IDs are accepted only in the same owner's selected timetable. A natural match uses normalized subject label plus weekday/start/end; faculty, room, code or unit differences are proposed updates, not duplicate Adds. Exact/repeated CSV identities are flagged, not silently collapsed.

Preview writes no active timetable rows. Commit pins the batch/version and matched row revisions, validates one decision per record, locks the scope and calls P1's unchanged mutation/audit logic in one database transaction. Any invalid choice, duplicate Add, stale update or failure rolls back all rows and audit writes. The entire overlap warning set is returned after a rollback; acknowledgement must carry the exact reviewed warnings and frozen choices. New conflicts require another review. A committed retry with identical decisions returns its receipt without repeating writes.

For stale imports, close the review and preview a fresh upload/export. Revisions are never automatically rebased. Staging persists privately until source deletion; failed imports do not modify the accepted timetable.

Export includes scope IDs, entry IDs/revisions and optional fields. Papa Parse handles quoting, commas, newlines and UTF-8 BOM. Export uses text_encoding=apostrophe-v1 and prefixes every nonempty free-text cell with one apostrophe, including values already starting with an apostrophe. Import removes that prefix only for this declared encoding. This is reversible after normal field trimming and prevents spreadsheet formula evaluation without silently altering literal values. Manually authored CSV can omit text_encoding.

## Verification and recovery

Tests include actual M2/D1/D2 SQL, scoped authenticated/service roles, restrictive Storage policies despite an intentionally broad existing policy, cross-user metadata/file denial, atomic mixed choices, duplicate re-imports, invalid rows, full warning review, stale-update rollback, deletion retries, leases and late completion, and rollback/reapply on an empty database. API tests use actual Fastify/Supabase SDK requests plus isolated PGlite metadata and in-memory object bytes. They validate all four extensions, damaged/disguised/encryption-marked documents, the exact size boundary, public-path denial, failed uploads, lost finalize responses, cleanup and processing concurrency.

Browser tests exercise upload/private blob viewing/confirmed deletion, Add/Update/Skip, CSV download/re-import, invalid rows, atomic warning review, stale draft preservation, responsive dialogs and keyboard dismissal. Existing P1/P2 settings/calculation/manual-timetable tests remain. All dates/subjects/documents in tests are synthetic; no real credentials or university source is seeded. The local Storage/Auth transport is a test fixture, not a production mock or proof of hosted provider acceptance.

Run pnpm lint, pnpm typecheck, pnpm test --coverage, pnpm build, node scripts/check-js-budget.mjs, pnpm test:e2e and pnpm exec lhci autorun. Core line coverage remains 100%; API coverage is included separately. CI scans secrets as well.

Live acceptance remains pending an approved development environment: real Auth expiry, Storage MIME/size/RLS enforcement, provider outage/retry behavior, two-client concurrency, TLS/CORS, private file rendering and scheduled cleanup. Docker execution requires a container engine and is separate from the Node/API integration tests.

For a UI rollback, redeploy P2 and retain D2 data. Stop new API ingestion if necessary, keeping cleanup available. Prefer forward corrections after any real use. The guarded supabase/rollback/202612060002_m4b_sources_csv.sql is for disposable/empty development data only: it refuses to run while D2 metadata or Storage objects remain. Back up accepted records/history, remove physical files through Storage and verify future dependencies before any schema reversal. It leaves M2/D1 intact.

Dependency audit on December 6, 2026: production dependencies report zero advisories. The full workspace audit reports the same 11 inherited development-tool advisories as PR #16 (1 critical, 4 high, 6 moderate; cross-spawn, minimatch, glob, basic-ftp and ws). They are not introduced or updated by P3. The multi-stage production package excludes development dependencies; its isolated health/import smoke test passes. A Docker engine is unavailable here, so the image itself has not been built. Oversized invalid CSV field previews are explicitly truncated, with originals retained privately, and parsing stops after detecting the record limit.
