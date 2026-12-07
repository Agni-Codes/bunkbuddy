import {
  EXTRACTION_LIMITS,
  candidatesFromPages,
  extractionPageSchema,
} from "@bunkbuddy/shared";
import { sha256 } from "../files";
import { ApiError, type Backend } from "../backend";
import { IsolatedLocalProvider } from "./isolated";
import type { ExtractionProvider } from "./provider";
export class ExtractionJobs {
  private starting = 0;
  private active = new Map<
    string,
    { source: string; controller: AbortController; promise: Promise<void> }
  >();
  constructor(
    private backend: Backend,
    readonly provider: ExtractionProvider = new IsolatedLocalProvider(),
  ) {}
  async start(
    owner: string,
    sourceId: string,
    revision: number,
    id: string,
    prepare?: () => Promise<Record<string, unknown>>,
  ) {
    if (this.active.size + this.starting >= 1 && !this.active.has(id))
      throw new ApiError(
        "Extraction is busy. Retry shortly.",
        503,
        "extraction_busy",
      );
    this.starting++;
    try {
      const raw = prepare
        ? ((await prepare()) as Awaited<ReturnType<Backend["rpc"]>>)
        : await this.backend.rpc("m4b_extraction_begin", {
            p_owner: owner,
            p_source: sourceId,
            p_source_revision: revision,
            p_id: id,
            p_provider: this.provider.id,
            p_version: this.provider.version,
          });
      if (raw.created && !this.active.has(raw.id)) {
        const controller = new AbortController();
        const promise = this.work(owner, raw, controller)
          .catch(() => undefined)
          .finally(() => this.active.delete(raw.id));
        this.active.set(raw.id, { source: sourceId, controller, promise });
      }
      return raw;
    } finally {
      this.starting--;
    }
  }
  private async work(
    owner: string,
    run: {
      id: string;
      source_id: string;
      worker_nonce: string;
      deadline_at: string;
    },
    controller: AbortController,
  ) {
    let polling = false;
    const poll = setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const current = await this.backend.extraction(owner, run.id);
        if (current.run.status !== "running") controller.abort();
      } catch {
        /* Deadline and SQL lease still protect completion. */
      } finally {
        polling = false;
      }
    }, 2000);
    const timeout = setTimeout(
      () => controller.abort(),
      Math.max(1, Date.parse(run.deadline_at) - Date.now()),
    );
    try {
      const source = await this.backend.source(owner, run.source_id),
        bytes = await this.backend.download(source.object_key);
      if (sha256(bytes) !== source.sha256)
        throw new Error("source_integrity_failed");
      if (controller.signal.aborted) throw new Error("cancelled");
      const extracted = await this.provider.extract(
        { bytes, mime: source.mime_type! },
        undefined,
        controller.signal,
      );
      const pages = extracted.pages
        .slice(0, EXTRACTION_LIMITS.pages)
        .map((p) => extractionPageSchema.parse(p));
      const parsed = candidatesFromPages(pages);
      await this.backend.rpc("m4b_extraction_finish", {
        p_owner: owner,
        p_run: run.id,
        p_nonce: run.worker_nonce,
        p_pages: pages,
        p_candidates: parsed.candidates,
        p_errors: [
          ...new Set([
            ...extracted.errors,
            ...parsed.errors,
            ...(!parsed.candidates.length ? ["no_candidates_found"] : []),
          ]),
        ].slice(0, 50),
      });
    } catch {
      await this.backend
        .rpc("m4b_extraction_finish", {
          p_owner: owner,
          p_run: run.id,
          p_nonce: run.worker_nonce,
          p_pages: [],
          p_candidates: [],
          p_errors: [
            controller.signal.aborted
              ? "processing_cancelled"
              : "provider_failed",
          ],
        })
        .catch(() => undefined);
    } finally {
      clearInterval(poll);
      clearTimeout(timeout);
    }
  }
  cancelSource(source: string) {
    for (const job of this.active.values())
      if (job.source === source) job.controller.abort();
  }
  async close() {
    for (const job of this.active.values()) job.controller.abort();
    await Promise.allSettled(
      [...this.active.values()].map((job) => job.promise),
    );
  }
}
