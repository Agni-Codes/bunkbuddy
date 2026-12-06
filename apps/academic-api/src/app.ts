import { ExtractionJobs } from "./extraction/jobs";
import { IsolatedLocalProvider } from "./extraction/isolated";
import type { ExtractionProvider } from "./extraction/provider";
import {
  EXTRACTION_LIMITS,
  extractionRunSchema,
  reviewRequestSchema,
  deletionPlanSchema,
  sourceDeleteRequestSchema,
} from "@bunkbuddy/shared";
import Fastify, { type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { Buffer } from "node:buffer";
import { z } from "zod";
import {
  MAX_SOURCE_BYTES,
  parseTimetableCsv,
  sourceSchema,
  commitSchema,
  commitResultSchema,
  exportTimetableCsv,
} from "@bunkbuddy/shared";
import { ApiError, type Backend } from "./backend";
import {
  validateDocument,
  validateFilename,
  validateSize,
  sha256,
} from "./files";

export async function createAcademicApi(
  backend: Backend,
  origins: string[],
  limits = { uploadsPerMinute: 10, requestsPerMinute: 120 },
  provider: ExtractionProvider = new IsolatedLocalProvider(),
) {
  const app = Fastify({
    logger: false,
    bodyLimit: MAX_SOURCE_BYTES + 65536,
    requestTimeout: 60000,
  });
  await app.register(cors, {
    origin: (origin, callback) =>
      callback(null, !origin || origins.includes(origin)),
    allowedHeaders: ["Authorization", "Content-Type", "Idempotency-Key"],
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    exposedHeaders: ["Content-Disposition"],
    credentials: false,
  });
  await app.register(rateLimit, {
    max: limits.requestsPerMinute,
    timeWindow: "1 minute",
  });
  await app.register(multipart, {
    limits: {
      fileSize: MAX_SOURCE_BYTES,
      files: 1,
      fields: 0,
      parts: 1,
      headerPairs: 50,
    },
  });
  let uploadsInFlight = 0;
  async function limited<T>(work: () => Promise<T>): Promise<T> {
    if (uploadsInFlight >= 2)
      throw new ApiError(
        "Upload processing is busy. Please retry shortly.",
        503,
        "upload_busy",
      );
    uploadsInFlight++;
    try {
      return await work();
    } finally {
      uploadsInFlight--;
    }
  }
  const owners = new WeakMap<FastifyRequest, string>();
  app.addHook("onRequest", async (request) => {
    if (request.method === "OPTIONS" || request.url === "/healthz") return;
    const match = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "");
    if (!match)
      throw new ApiError(
        "BunkBuddy authentication required.",
        401,
        "unauthorized",
      );
    owners.set(request, await backend.identity(match[1]));
  });
  app.addHook("onSend", async (_request, reply, payload) => {
    reply
      .header("Cache-Control", "no-store, private")
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "no-referrer");
    return payload;
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      void reply
        .code(error.status)
        .send({ error: error.code, message: error.message });
      return;
    }
    const problem = error as { code?: string; statusCode?: number };
    const tooLarge =
      problem.code === "FST_REQ_FILE_TOO_LARGE" || problem.statusCode === 413;
    void reply
      .code(tooLarge ? 413 : problem.statusCode === 429 ? 429 : 400)
      .send({
        error: tooLarge ? "file_too_large" : "invalid_request",
        message: tooLarge
          ? "Maximum file size is 15,000,000 bytes (15 MB)."
          : "Request rejected. Check the file and selected scope; existing timetable data is unchanged.",
      });
  });
  const owner = (r: FastifyRequest) => owners.get(r)!;
  const param = (r: FastifyRequest, key: string) =>
    z.uuid().parse((r.params as Record<string, string>)[key]);
  async function file(request: FastifyRequest) {
    const files = request.files();
    let item: Awaited<ReturnType<FastifyRequest["file"]>>,
      bytes: Buffer | undefined;
    for await (const part of files) {
      item = part;
      bytes = await part.toBuffer();
      if (part.file.truncated)
        throw new ApiError(
          "Maximum file size is 15 MB.",
          413,
          "file_too_large",
        );
    }
    if (!item || !bytes) throw new ApiError("Choose one file.");
    validateSize(bytes);
    validateFilename(item.filename);
    return { bytes, name: item.filename, mime: item.mimetype };
  }
  async function store(
    request: FastifyRequest,
    semester: string,
    kind: string,
    upload: { bytes: Buffer; name: string },
    mime: string,
  ) {
    const id = z.uuid().parse(request.headers["idempotency-key"]);
    const raw = await backend.rpc("m4b_source_begin", {
      p_owner: owner(request),
      p_id: id,
      p_semester: semester,
      p_kind: kind,
      p_filename: upload.name,
      p_mime: mime,
      p_size: upload.bytes.byteLength,
      p_sha: sha256(upload.bytes),
    });
    const source = sourceSchema.parse(raw);
    if (!raw.created) {
      if (source.status !== "ready")
        throw new ApiError(
          "Upload is pending, failed or retired. Use a new upload or retry cleanup.",
          409,
          "upload_pending",
        );
      return source;
    }
    try {
      await backend.upload(source.object_key, upload.bytes, mime);
      const saved = sourceSchema.parse(
        await backend.rpc("m4b_source_uploaded", {
          p_owner: owner(request),
          p_id: id,
          p_success: true,
        }),
      );
      if (saved.status !== "ready") {
        await backend.remove(source.object_key);
        throw new ApiError(
          "Upload was cancelled by deletion.",
          409,
          "upload_cancelled",
        );
      }
      return saved;
    } catch (error) {
      // A lost finalize response may already have committed Ready. Never erase that original.
      let current = await backend.source(owner(request), id).catch(() => null);
      if (!current) throw error; // Preserve private bytes for reconciliation while the DB is unavailable.
      if (current.status === "ready") return current;
      current = sourceSchema.parse(
        await backend.rpc("m4b_source_uploaded", {
          p_owner: owner(request),
          p_id: id,
          p_success: false,
        }),
      );
      if (current.status === "ready") return current;
      await backend.remove(source.object_key).catch(() => undefined);
      throw error;
    }
  }
  app.get("/healthz", async () => ({ status: "ok", service: "academic-api" }));
  app.get("/v1/semesters/:semester/sources", async (r) =>
    backend.sources(owner(r), param(r, "semester")),
  );
  app.post(
    "/v1/semesters/:semester/sources",
    {
      config: {
        rateLimit: { max: limits.uploadsPerMinute, timeWindow: "1 minute" },
      },
    },
    async (r) =>
      limited(async () => {
        const upload = await file(r);
        let mime: string;
        try {
          mime = await validateDocument(upload.bytes, upload.name, upload.mime);
        } catch {
          throw new ApiError(
            "Invalid, damaged or unsupported document. Use PDF, PNG, JPG or JPEG within 15 MB and the documented page/pixel limits.",
            422,
            "invalid_document",
          );
        }
        return store(r, param(r, "semester"), "document", upload, mime);
      }),
  );
  app.get("/v1/sources/:source/file", async (r, reply) => {
    const source = await backend.source(owner(r), param(r, "source"));
    if (source.status !== "ready")
      throw new ApiError(
        "This source cannot be viewed.",
        409,
        "source_unavailable",
      );
    const bytes = await backend.download(source.object_key);
    // Recheck after the Storage read so concurrent deletion never returns a newly retired original.
    const latest = await backend.source(owner(r), source.id);
    if (latest.status !== "ready")
      throw new ApiError(
        "This source has been retired.",
        409,
        "source_unavailable",
      );
    reply
      .type(source.mime_type!)
      .header("Content-Security-Policy", "sandbox; default-src 'none'")
      .header(
        "Content-Disposition",
        "attachment; filename*=UTF-8''" +
          encodeURIComponent(source.original_filename!),
      );
    return Buffer.from(bytes);
  });
  app.delete("/v1/sources/:source", async (r, reply) => {
    const id = param(r, "source"),
      body = sourceDeleteRequestSchema.parse(r.body);
    let source = sourceSchema.parse(
      await backend.rpc("m4b_retire_source", {
        p_owner: owner(r),
        p_id: id,
        p_revision: body.revision,
        p_phase: "request",
        p_event_action: body.event_action,
        p_event_revisions: body.event_revisions,
        p_delete_shared: body.delete_shared_confirmed,
      }),
    );
    jobs.cancelSource(id);
    try {
      await backend.remove(source.object_key);
    } catch (error) {
      if (source.status !== "deleted")
        await backend.rpc("m4b_source_delete", {
          p_owner: owner(r),
          p_id: id,
          p_revision: source.revision,
          p_phase: "failed",
        });
      throw error;
    }
    source = sourceSchema.parse(
      await backend.rpc("m4b_source_delete", {
        p_owner: owner(r),
        p_id: id,
        p_revision: source.revision,
        p_phase: "complete",
      }),
    );
    return reply.code(source.status === "deleted" ? 200 : 202).send(source);
  });
  app.post(
    "/v1/timetables/:version/imports",
    {
      config: {
        rateLimit: { max: limits.uploadsPerMinute, timeWindow: "1 minute" },
      },
    },
    async (r) =>
      limited(async () => {
        const scope = await backend.scope(owner(r), param(r, "version")),
          upload = await file(r);
        if (!/\.csv$/i.test(upload.name))
          throw new ApiError("Choose a UTF-8 .csv file.", 422, "invalid_csv");
        let rows;
        try {
          rows = parseTimetableCsv(upload.bytes, {
            semester_id: scope.version.semester_id,
            section_id: scope.version.section_id,
            version_id: scope.version.id,
            section_label: scope.section.label,
          });
        } catch (error) {
          throw new ApiError(
            error instanceof Error ? error.message : "Invalid CSV",
            422,
            "invalid_csv",
          );
        }
        const source = await store(
          r,
          scope.version.semester_id,
          "timetable_csv",
          upload,
          "text/csv",
        );
        const staged = await backend.rpc("m4b_import_stage", {
          p_owner: owner(r),
          p_id: source.id,
          p_source: source.id,
          p_version: scope.version.id,
          p_rows: rows,
        });
        return backend.batch(owner(r), staged.id);
      }),
  );
  app.get("/v1/imports/:batch", async (r) =>
    backend.batch(owner(r), param(r, "batch")),
  );
  app.post("/v1/imports/:batch/commit", async (r) => {
    const body = commitSchema.parse(r.body);
    return commitResultSchema.parse(
      await backend.rpc("m4b_import_commit", {
        p_owner: owner(r),
        p_batch: param(r, "batch"),
        p_revision: body.revision,
        p_choices: body.choices,
        p_acknowledge: body.acknowledge,
        p_reviewed_warnings: body.reviewed_warnings,
      }),
    );
  });
  app.get("/v1/timetables/:version/export", async (r, reply) => {
    const scope = await backend.scope(owner(r), param(r, "version"));
    return reply
      .type("text/csv; charset=utf-8")
      .header(
        "Content-Disposition",
        'attachment; filename="bunkbuddy-timetable-v1.csv"',
      )
      .send(
        exportTimetableCsv(scope.entries, {
          semester_id: scope.version.semester_id,
          section_id: scope.version.section_id,
          version_id: scope.version.id,
          section_label: scope.section.label,
        }),
      );
  });

  const jobs = new ExtractionJobs(backend, provider);
  app.addHook("onClose", async () => jobs.close());
  app.get("/v1/sources/:source/extractions", async (r) => {
    await backend.source(owner(r), param(r, "source"));
    return backend.runs(owner(r), param(r, "source"));
  });
  app.post(
    "/v1/sources/:source/extractions",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (r, reply) => {
      const body = z
        .object({ revision: z.number().int().positive() })
        .strict()
        .parse(r.body);
      const run = await jobs.start(
        owner(r),
        param(r, "source"),
        body.revision,
        z.uuid().parse(r.headers["idempotency-key"]),
      );
      return reply.code(202).send(extractionRunSchema.parse(run));
    },
  );
  app.get("/v1/extractions/:run", async (r) => {
    await backend.rpc("m4b_extraction_expire", { p_owner: owner(r) });
    return backend.extraction(owner(r), param(r, "run"));
  });
  app.post("/v1/extractions/:run/review", async (r) => {
    const body = reviewRequestSchema.parse(r.body);
    return backend.rpc("m4b_review_candidates", {
      p_owner: owner(r),
      p_run: param(r, "run"),
      p_revision: body.run_revision,
      p_operation: body.operation_id,
      p_decisions: body.decisions,
    });
  });
  app.get("/v1/semesters/:semester/events", async (r) =>
    backend.events(owner(r), param(r, "semester")),
  );
  app.get("/v1/sources/:source/deletion-plan", async (r) =>
    deletionPlanSchema.parse(
      await backend.rpc("m4b_source_deletion_plan", {
        p_owner: owner(r),
        p_source: param(r, "source"),
      }),
    ),
  );
  let rendering = false;
  app.get("/v1/sources/:source/pages/:page", async (r, reply) => {
    if (rendering)
      throw new ApiError(
        "Page rendering is busy. Retry shortly.",
        503,
        "render_busy",
      );
    rendering = true;
    try {
      const source = await backend.source(owner(r), param(r, "source"));
      if (source.status !== "ready" || source.source_kind !== "document")
        throw new ApiError(
          "Original is unavailable.",
          409,
          "source_unavailable",
        );
      const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(EXTRACTION_LIMITS.pages)
        .parse((r.params as Record<string, string>).page);
      const bytes = await backend.download(source.object_key);
      if (sha256(bytes) !== source.sha256)
        throw new ApiError(
          "Source checksum mismatch. Re-upload the original.",
          409,
          "source_integrity_failed",
        );
      let rendered: Uint8Array;
      try {
        rendered = await provider.render(
          { bytes, mime: source.mime_type! },
          page,
        );
      } catch {
        throw new ApiError(
          "Page could not be rendered within the processing limits. Download the private original instead.",
          422,
          "render_failed",
        );
      }
      if ((await backend.source(owner(r), source.id)).status !== "ready")
        throw new ApiError("Source was retired.", 409, "source_unavailable");
      return reply.type("image/png").send(Buffer.from(rendered));
    } finally {
      rendering = false;
    }
  });

  await app.ready();
  return app;
}
