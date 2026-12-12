# ADR 0004: preserve the merged M3/M4b workspace and finish release hardening

Status: parent integration is merged through #24; remaining hardening is proposed in PR #25, refreshed December 12, 2026. Production/hosted acceptance remains separate.

Main 862a4eb37c772726c62f5b185fcce8ee83090ad0 already contains #13's canonical specification, #14's premium M3 shell, P1–P6 and #26's startup optimizations. The earlier bootstrap Overview/standalone-shell finding describes the December 8 snapshot, not current main. Keep one App navigation/topbar, account/query provider and Supabase singleton, with the existing PKCE flow and root theme. Timetable and Calendar are content inside that shell.

Retain the M2 schema/advanced JSON editor and provisional rule provenance. PR #25 adds the reviewed shared-account Settings gate/summary and settings redirect, plus generation/identity guards so late responses cannot restore signed-out or another account's rule state. Abort/retry loading and stale-save checks preserve the existing revision-aware persistence. No new academic rule, migration, TCS, offline queue or live calendar feature is introduced.

During rebase, omit the redundant M3 ports and AppearanceContext bridge. Preserve main's lazy account/screens, cooperative rendering, lightweight fixed-English displays, search focus/StrictMode protections, accessible controls and all performance thresholds. Keep scoped tooling patches, package boundaries, aggregate database checks and runtime/browser regression coverage. The Vite/React/Tailwind/Query/Supabase architecture is unchanged.

The release audit records the merged graph and original #25 cut; current-head CI is the code-review gate. Only this branch's deployment is disabled by this preparation. No merge, hosted Supabase action or deployment is authorized or performed here.
