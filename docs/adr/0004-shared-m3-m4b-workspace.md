# ADR 0004: integrate the reviewed M3 shell with real M4b routes

Status: implemented for audit remediation; release and hosted deployment remain blocked.

PR #24 does not inherit PR #14. Its bootstrap Overview, bare Settings route and separate P2 sidebar are integration defects. Reuse the actual M3 layout, assets, preferences and labelled preview screens, then mount existing P2/P6 content beneath that one shell. One QueryClient and AccountProvider own private route state; one Supabase singleton retains the existing PKCE flow. The timetable shell becomes a content adapter rather than a second navigation tree.

Retain the M2 JSON schema/editor inside advanced Settings. Structured forms are future work under canonical spec section 6.9. Add identity/generation guards so delayed responses do not repopulate a signed-out or different account. Keep preview data distinct from private records and reset session preview inputs on identity changes.

The approved premium SaaS/manual-calendar direction takes precedence over older playful-theme and portal milestones in the unmerged root specification. No TCS, offline queue, live sync, new academic rule or migration is introduced. The Vite/React/Tailwind/Query/Supabase stack remains as specified.

This PR ports M3 assets to make its isolated base testable. After the squash-only merge chain is reconciled, preserve one copy of those files and reapply only the route/context bridge. The release audit documents exact cut points and conflict handling. The audit branch disables only its own automatic Vercel deployment, honoring the user's no-deployments constraint.
