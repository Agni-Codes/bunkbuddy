# Data layer setup

The M2 migration creates the academic tables, user profiles, and per-user academic settings. Every table has row-level security. Composite foreign keys prevent linking a user's rows to another user's semester, subject, component, or sync run. Sync runs and snapshots are read-only for authenticated users. Profile creation is triggered by Supabase Auth and existing accounts are backfilled.

Apply `migrations/202612050001_initial.sql` to a development Supabase project through its SQL editor or the Supabase CLI migration workflow. This migration has not been applied to the owner's hosted project by this PR. Back up any existing data first and inspect conflicts before applying to an existing schema.

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the frontend deployment environment, then rebuild. These are public project values. Keep the service-role key exclusively on the future gateway server. Enable email authentication in Supabase and add the production and trusted preview origins to Auth's allowed redirect URLs. The email sign-in flow uses PKCE and returns to the requesting origin. Open Academic rules again after following the email link.

The initial template is `packages/shared/institution.initial.json`. The editor allows changes to component maxima and weights, grades and boundaries, rounding, credits, CGPA mode, MOOC weights and selection policy, and provisional SEGC-V components. The current screen edits JSON and validates through shared schemas before saving. Invalid drafts remain visible for correction. Until signed in, edits can be validated but are not saved. A saved configuration is loaded on the next signed-in session or device. Token refreshes preserve drafts.

These are personal overrides. They do not modify a shared institutional template or another student's settings. They remain marked user-provided and unverified. Shared official institution administration belongs to the later admin settings feature. No fixed university rule is enforced by this storage model.

Settings updates include the loaded revision in their filter. A database trigger increments the revision. A stale update changes no rows and the editor asks the user to reload. First-save races fail the unique key check. Both cases preserve the last accepted settings. Reloading discards a local draft, so copy it before reloading if needed. Configurations saved through a direct API client are validated when loaded and can be repaired in the editor.

`seed.sql` documents intentionally empty user tables. Auth supplies account identities. No real accounts or credentials are seeded.

## Verification and rollback

`pnpm test --coverage` runs PostgreSQL integration tests through PGlite. Tests create a minimal Supabase Auth schema and roles, apply the actual migration, exercise authenticated users and the service role, verify isolation and cross-owner insert rejection, reject stale revision updates, test cascades, run the rollback, and reapply the migration. The Auth schema is a test fixture. Hosted Supabase email delivery and cross-device sign-in require a configured development project and remain live acceptance checks.

The documented rollback is `rollback/202612050001_initial.sql`. It deletes the tables and their data. Use it only against disposable development databases or after backup and explicit recovery planning. Applied production migrations should receive a new corrective migration. The current application version still works with the added tables if the frontend is reverted.

Portal sync, snapshots retention, gateway writes, and offline edit replay remain later milestones.

M4b P1 is documented in [timetable-foundation.md](timetable-foundation.md), including the additive D1 migration, authenticated mutation contract, ownership tests and rollback/recovery. It does not change the M2 setup or enable portal integration.

M4b P3 D2 setup, security, private Storage lifecycle and guarded recovery are documented in [sources-csv.md](../docs/sources-csv.md). M2/D1 migrations remain unchanged; hosted installation is deferred.

M4b P4 D3 extraction runs, reviewed academic events, evidence/RLS, event-aware source retirement and guarded rollback are documented in [calendar-extraction.md](../docs/calendar-extraction.md). Apply only after M2/D1/D2 with separate deployment authorization; no hosted migration is applied by this PR.

M4b P5 D4 source families, immutable versions, reviewed re-imports, canonical event history and withdrawal/restoration are documented in [calendar-reimport.md](../docs/calendar-reimport.md). Existing migration history is unchanged; hosted installation remains deferred.
