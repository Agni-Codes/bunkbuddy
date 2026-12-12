# ADR 0001: isolate academic ingestion from portal integration

Status: accepted for M4b P3 implementation; deployment remains an owner decision.

The approved M4b plan requires server-side file/content validation, private originals and atomic CSV imports. Direct browser Storage writes would allow callers to bypass content validation. The current web app is a Vite static deployment; no academic ingestion server exists yet.

Use the master specification's Node + Fastify, Supabase and Zod stack in a separate apps/academic-api package with a portable Docker entry point. Keep apps/portal-gateway untouched while all TCS work is deferred. This is an academic data service, with no provider login, scraping or calendar connector. No hosted infrastructure is created by this PR.

The server verifies BunkBuddy JWTs through Auth, derives the user ID and calls narrowly scoped D2 functions. Service credentials remain server-only. Storage writes are denied to untrusted clients; the API validates original bytes using pdf-lib and sharp. Timetable CSV uses Papa Parse and shared Zod contracts, with database-owned staging/transactional commits instead of client-supplied mutation lists.

Consequences: deployment needs one configured API origin, trusted CORS origins, server credentials and a cleanup schedule. PostgreSQL and object storage cannot commit atomically, so retired metadata denies access immediately while retryable deletion and tombstone reconciliation complete physical cleanup. Public/signed URLs are unnecessary. Existing manual editing remains available while this service is absent.

Alternatives rejected: trusting browser MIME/CSV validation; opening Storage writes before validation; using the default Vercel function path (4.5 MB requests); its 20 MiB beta requires a separate eligible paid-plan configuration that has not been approved; implementing portal endpoints merely to host academic routes. No OCR/provider choice is made here.

References: [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control), [Storage deletion caveats](https://supabase.com/docs/guides/storage/uploads/faq), [Papa Parse CSV contracts](https://www.papaparse.com/docs), [sharp decoding limits](https://sharp.pixelplumbing.com/api-constructor/), [Vercel request limits](https://vercel.com/docs/functions/limitations#request-body-size).
