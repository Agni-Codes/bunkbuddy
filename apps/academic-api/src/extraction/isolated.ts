import { createRequire } from "node:module";
import { fork } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  EXTRACTION_LIMITS,
  extractionPageSchema,
  type ExtractionPage,
} from "@bunkbuddy/shared";
import type {
  ExtractionInput,
  ExtractionProvider,
  ExtractionResult,
} from "./provider";
export class IsolatedLocalProvider implements ExtractionProvider {
  readonly id = "local-pdfjs-tesseract";
  readonly version =
    "1/pdfjs-" +
    createRequire(import.meta.url)("pdfjs-dist/package.json").version +
    "/tesseract-" +
    createRequire(import.meta.url)("tesseract.js/package.json").version;
  constructor(private timeoutMs: number = EXTRACTION_LIMITS.timeoutMs) {}
  private execute(
    input: ExtractionInput & { mode: string; page?: number },
    signal?: AbortSignal,
  ): Promise<ExtractionResult | Uint8Array> {
    return new Promise((resolve, reject) => {
      const child = fork(
        fileURLToPath(new URL("./worker.mjs", import.meta.url)),
        [],
        {
          serialization: "advanced",
          stdio: ["ignore", "ignore", "ignore", "ipc"],
          windowsHide: true,
          execArgv: ["--max-old-space-size=256"],
          env: {
            NODE_ENV: "production",
            ...(process.env.SystemRoot
              ? { SystemRoot: process.env.SystemRoot }
              : {}),
          },
        },
      );
      const pages: ExtractionPage[] = [];
      let settled = false;
      const finish = (
        error?: string,
        bytes?: Uint8Array,
        errors: string[] = [],
      ) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        child.kill("SIGKILL");
        if (input.mode === "render") {
          if (bytes) resolve(bytes);
          else reject(new Error(error ?? "render_failed"));
        } else
          resolve({
            pages,
            errors: [...new Set([...errors, ...(error ? [error] : [])])],
          });
      };
      const abort = () => finish("processing_cancelled");
      const timer = setTimeout(
        () => finish("processing_timeout"),
        input.mode === "render"
          ? Math.min(this.timeoutMs, 30000)
          : this.timeoutMs,
      );
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) {
        finish("processing_cancelled");
        return;
      }
      child.on("error", () => finish("provider_failed"));
      child.on("exit", () => finish("provider_interrupted"));
      child.on("message", (message: unknown) => {
        if (!message || typeof message !== "object" || !("type" in message))
          return;
        const item = message as {
          type: string;
          page?: unknown;
          bytes?: Uint8Array;
          errors?: string[];
        };
        if (item.type === "page") {
          const page = extractionPageSchema.safeParse(item.page);
          if (
            !page.success ||
            pages.length >= EXTRACTION_LIMITS.pages ||
            pages.reduce((n, p) => n + p.text.length, 0) +
              (page.success ? page.data.text.length : 0) >
              EXTRACTION_LIMITS.totalText
          ) {
            finish("output_limit");
            return;
          }
          pages.push(page.data);
        } else if (item.type === "done")
          finish(undefined, undefined, item.errors);
        else if (item.type === "render") finish(undefined, item.bytes);
        else finish("provider_failed");
      });
      child.send({ ...input, bytes: Uint8Array.from(input.bytes) }, (error) => {
        if (error) finish("provider_failed");
      });
    });
  }
  async extract(
    input: ExtractionInput,
    _onPage?: (page: ExtractionPage) => void,
    signal?: AbortSignal,
  ): Promise<ExtractionResult> {
    void _onPage;
    return this.execute(
      { ...input, mode: "extract" },
      signal,
    ) as Promise<ExtractionResult>;
  }
  async render(input: ExtractionInput, page: number): Promise<Uint8Array> {
    return this.execute({
      ...input,
      page,
      mode: "render",
    }) as Promise<Uint8Array>;
  }
}
