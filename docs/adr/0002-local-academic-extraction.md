# ADR 0002: local, replaceable academic document extraction

Status: accepted for M4b P4 implementation. Hosting and D3 application remain deferred.

P3 already provides a Node/Fastify academic service, validated private originals and service-only database mutations. P4 needs real PDF/image extraction without granting an external AI service access to university documents.

Use an ExtractionProvider interface with extract and render operations. The default LocalDocumentProvider uses PDF.js digital text first, then Tesseract for scanned pages and PNG/JPEG images. The English recognition model ships as a pinned runtime dependency. Sharp validates/resizes images; the existing Node service, Supabase and Zod stack remains. No AI API key, network model download or external document transfer is required.

Production invokes this provider through IsolatedLocalProvider: a fresh child process per operation, static worker entry point, bounded Node heap, hard deadline and discarded stdout/stderr. The child receives only original bytes, MIME and operation parameters. It does not inherit service credentials, tokens, filenames or the parent environment. Main-worker fetch is disabled; all PDF resources and OCR assets resolve from installed packages. This is process isolation, not a complete operating-system sandbox: deployment must enforce memory/CPU and outbound-network restrictions for native parsers and OCR worker threads.

A deterministic conservative date parser proposes candidates; it never supplies a missing year from the current date. Ambiguous numeric dates remain blank. PDF text does not receive an invented confidence score. OCR scores describe recognition quality, not the probability that an exam date is correct. Event classification, dates and all optional details remain editable.

Database functions own worker leases, evidence binding, review revisions, duplicates, event acceptance and deletion. Only authenticated owner review can create accepted events; explicit exam confirmation records personal date review, while university authenticity stays unverified. No extraction provider can publish events.

Alternatives deferred: cloud OCR/LLM providers (document processing agreement, cost, credentials and data residency decisions needed); a durable external queue (not required for this bounded single-service package); TCS and calendar connectors (explicitly out of scope). Changing provider requires implementing the interface, preserving evidence/limits, testing it and configuring the service constructor deliberately. There is no public request field that selects arbitrary code or providers.

Trade-offs: the initial English, line-oriented parser does not reconstruct complex tables or reliably pair text across columns/pages. It returns partial/uncertain output for human review. A service restart abandons its in-memory job; the persisted deadline marks it failed on the next read/start. Retry is explicit, and no source is automatically reprocessed or accepted. A future durable queue must use the same nonce and source-retirement checks.

See [calendar-extraction.md](../calendar-extraction.md) for limits, D3, retention, tests and deployment requirements.
