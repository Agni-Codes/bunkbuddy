# ADR 0003: explicit calendar revision comparison

Status: accepted for M4b P5 implementation; hosted rollout remains deferred.

P4 separates immutable extraction proposals from canonical reviewed values. P5 must compare new documents without erasing manual corrections, changing accepted exam dates on confidence alone or duplicating stable events.

Keep a source family with immutable owned versions and a current accepted head. Match new candidates first to the previous observed proposal, then show their relationship to canonical accepted values. Use deterministic, mutually unique suggestions; weak or duplicate matches remain explicit review work. Match ranks are not probabilities. No provider or client supplies trusted reviewer/verification metadata.

Save review drafts separately. Apply every resolved row in one transaction with source/run/family/event revisions, an input signature, exact identity constraints and a hashed idempotency receipt. Keep IDs on updates/restoration. Reject preserves canonical data and records the declined observation for future comparisons. Merge adds evidence without replacing the target.

Represent accepted removal as withdrawal from the active calendar. Preserve IDs and canonical revision history for inspection/restoration. Hard deletion remains the explicit P4 source-and-event lifecycle and erases historical value snapshots while retaining minimal audit metadata. This distinction avoids destroying academic history merely because a row disappeared from an OCR result.

Use the existing Node/Fastify/Supabase/Zod service and local P4 extraction provider. No new dependency, cloud processor, TCS integration or calendar connector is added. Same-page private preview requests share only in-flight rendering, keyed by verified owner/source/revision/page, to tolerate overlapping browser requests without extra native workers or persistent caching.

Consequences: one open comparison per family; deferred rows pause application; identical retained document bytes reuse their version instead of reverting the accepted head. Different bytes with equal semantics still get a review. A changed canonical context needs an explicitly rebuilt comparison. English/table extraction limits remain, and hosted concurrency, storage cleanup, resource controls and backup retention need development acceptance.

See [calendar-reimport.md](../calendar-reimport.md) for D4, ownership, retention, recovery and tests.
