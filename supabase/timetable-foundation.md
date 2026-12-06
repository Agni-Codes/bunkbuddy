# M4b P1: timetable foundation

D1 adds database contracts only. It does not add timetable UI, CSV/upload/OCR, academic calendar extraction, portal access or persistent provider sessions. It implements the approved P1 scope; no university term dates, credits, faculty or rooms are seeded.

## Migration and tables

Apply the existing M2 migration first, then migrations/202612060001_m4b_timetable_foundation.sql to a development project. This PR does not apply it to a hosted project.

- **academic_sections:** account-owned sections per existing semester; labels are unique after trimming/case folding among live sections in that semester. The same label is valid in another semester.
- **timetable_versions:** owner/semester/section, explicit timezone, optional draft date boundaries, active/draft/archived state and optional same-scope predecessor. Active versions require both boundaries. All new end dates are exclusive.
- **timetable_entries:** independent subject label, optional existing subject link/code, nullable faculty and room, ISO weekday (Monday=1), minute-precision local times and positive integer attendance units. Units never imply credits.
- **timetable_exceptions:** single occurrences, bounded date ranges or bounded weekly rules, with explicit cancellation/closure/holiday/exam-day/reschedule kind and teaching effect. Exam days do not imply cancellation. One-time rescheduling stores one replacement on the original row instead of creating a second base entry.
- **calendar_revisions:** database-generated, owner-readable, append-only before/after records with revision, operation and authenticated actor; actor may be null for trusted administrative operations.

The only additive change to an M2 table is the unique candidate key subjects_owner_semester_id_key on (user_id, semester_id, id). It allows a composite FK to reject another semester's subject without assigning fabricated credits. No existing migration is edited. Existing semester-number uniqueness is unchanged; repeated semester numbers across academic years require a separate reviewed term-identity change.

Composite FKs bind each section/version/entry/exception to the same account, semester and section. Optional subject links must belong to the same semester. Parent scope and original occurrence identity cannot be reassigned in place. Section/version locks serialize dependent mutations. Deleting a section with live child versions, deleting/changing the weekday of an entry with live exceptions, or shortening a version range across live exceptions is rejected rather than silently orphaning data.

## Client mutation contract

All new tables have RLS. Authenticated clients can read their own rows but have no direct table insert/update/delete permission. Use the RPC **m4b_save_timetable(p_entity, p_id, p_expected_revision, p_data, p_acknowledge_conflicts=false)**.

- Entity is one of the four mutable table names above. History is never a valid mutation target.
- Supply a client-generated UUID and expected revision **0** to create. Existing IDs cannot be silently upserted.
- To patch, supply the current revision and only allowed editable fields. Missing/stale revisions fail with SQLSTATE 40001. Use the returned revision for the next mutation.
- Owner, identity, timestamps and revisions are generated/controlled by the database. Callers cannot submit them in p_data. Scope changes and supersession/original occurrence changes require new explicit records.
- deleted_at is a soft-delete marker; clear it through a revision-checked patch to restore a record. Resolve child exceptions before removing their parent. No client hard-delete API is introduced.
- Returns **{ applied, record, warnings }**. Always inspect applied; a successful HTTP/RPC call can return applied=false.

Overlapping entries, known room/faculty conflicts in intersecting date windows and replacement collisions return warnings. Without acknowledgement, the candidate write and its audit roll back together. An explicit acknowledged retry can preserve legitimate overlapping entries; it never overwrites the other entry.

Active-version overlap and intersecting exception scopes require resolution, not a boolean acknowledgement. Weekly interval intersections are conservatively treated as unresolved when their date ranges overlap; P2 must provide explicit review rather than inventing precedence. This foundation stores recurrence rules but does not expand them into a calendar or calculate future attendance. Room/faculty checks cover only this account's stored records, not an institution-wide availability service.

The RPC **m4b_timetable_warnings(p_entity, p_id)** returns warnings only for an owned record. No IDs or details from another owner are returned. Definer functions use an empty search path, a fixed entity/column allowlist and auth.uid() ownership checks. Trigger functions cannot be invoked through the client API. The service role is trusted infrastructure, bypasses RLS and must never be exposed in the browser; user writes should use the authenticated RPC.

## Recurrence and rescheduling integrity

Use explicit dates and a configured timezone; no default teaching term exists. A single occurrence spans one local date. A weekly rule requires an entry and positive interval_weeks, anchored on a matching entry weekday. Date ranges may target the whole version or one entry.

A live direct override is unique by owner, entry and original date. The original occurrence key cannot be edited; revise the replacement using CAS, or retire the exception and explicitly create another original occurrence. Replacement dates must remain within any explicit version range, with valid start/end times. An active cancellation/reschedule cannot be duplicated on the same original key. A replacement landing on another scheduled block or another replacement produces a warning.

These operations never update M2 attendance, marks, settings or GPA rows. Soft-deleted overrides and their audit are retained. Deleting the BunkBuddy account cascades its new rows/history, consistent with existing account ownership; this does not introduce provider session storage.

## Shared schemas

packages/shared/src/timetable.ts, exported from the existing shared entry point, provides strict create inputs, partial CAS request validation, row schemas, inferred TypeScript types and RPC result/warning contracts. Missing faculty/room can be null; no credit field is introduced. Both HH:mm and database HH:mm:00 are accepted, with no non-zero seconds. Date/time relationships involving stored parents are also enforced in SQL, not entrusted to frontend validation.

There is no existing generated Supabase Database-type artifact or generation workflow in this repository. These are source-defined Zod contracts and inferred types, not claimed CLI-generated output. Generate provider-specific types from the development schema when that workflow is established.

## Tests and hosted acceptance

supabase/tests/timetable.test.ts applies both actual migrations to PGlite with simulated Supabase identities and checks positive ownership, every new table's RLS/permissions, cross-user and same-owner scope violations, protected metadata, CAS, audit atomicity, overlap review, recurring exceptions, one-time reschedules and D1 rollback/reapply. Existing M1/M2 tests remain unchanged. Schema tests cover the matching input/response boundaries.

Before rollout, apply D1 to a development Supabase project and verify the authenticated RPC through its REST API, role grants, session identity and concurrent clients there. Local PGlite policy tests do not establish hosted deployment acceptance. No storage bucket or provider connection is created by P1.

## Rollback and recovery

1. For an application rollback, redeploy the earlier frontend. D1 is additive; M1/M2 readers continue to work. Do not delete D1 data merely to revert frontend code.
2. If timetable writes must be stopped, an administrator can revoke authenticated execute permission on m4b_save_timetable(text,uuid,int,jsonb,boolean) while leaving owner-scoped reads and existing academic features available. Restore the grant only after review.
3. Back up all five D1 tables and their revision history before a schema reversal. Record the migration state and any later dependencies. Restore data only through a reviewed administrative process with ownership relationships validated.
4. rollback/202612060001_m4b_timetable_foundation.sql is a destructive **D1-only development reversal**. It removes the new objects and their data plus the added subject candidate key. It does not remove or alter M2 tables/data. It deliberately omits CASCADE so later dependencies stop reversal instead of being destroyed.
5. For applied production schemas, prefer a new corrective forward migration. Do not edit M2/D1 files after application or run the development rollback against real data without a backup and explicit recovery decision.

Remaining work: P2 UI/review and calendar projection, later CSV/source/extraction work, optional academic-term identity for repeated semester numbers, and hosted database/API acceptance. Official thresholds, credits and term dates remain unverified inputs. TCS is deferred.
