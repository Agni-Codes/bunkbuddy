import {
  extractionRunSchema,
  eventCandidateSchema,
  academicEventSchema,
  eventEvidenceSchema,
  deletionPlanSchema,
  reviewRequestSchema,
  type ReviewRequest,
} from "@bunkbuddy/shared";
import { z } from "zod";
import {
  sourceSchema,
  importBatchSchema,
  importRowSchema,
  commitResultSchema,
  type ImportChoice,
  type CommitResult,
} from "@bunkbuddy/shared";
import { supabase } from "../lib/supabase";
const base = import.meta.env.VITE_ACADEMIC_API_URL as string | undefined;
export const academicApiConfigured = !!base;
export async function academicRequest(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  if (!base)
    throw new Error(
      "The academic API is not configured in this environment. No upload or import was saved.",
    );
  const endpoint = new URL(base);
  if (
    endpoint.username ||
    endpoint.password ||
    !(
      endpoint.protocol === "https:" ||
      (endpoint.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname))
    )
  )
    throw new Error(
      "Configure an HTTPS academic API (HTTP is allowed only on localhost).",
    );
  if (!supabase)
    throw new Error("BunkBuddy account storage is not configured.");
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error("Sign in to BunkBuddy again.");
  const response = await fetch(base.replace(/\/$/, "") + path, {
    ...init,
    credentials: "omit",
    cache: "no-store",
    headers: {
      ...init.headers,
      Authorization: "Bearer " + data.session.access_token,
    },
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(
      problem?.message ??
        "Academic data request failed. Your timetable is unchanged.",
    );
  }
  return response;
}
async function json(path: string, init?: RequestInit) {
  return (await academicRequest(path, init)).json();
}
function upload(file: File, id: string) {
  const data = new FormData();
  data.append("file", file);
  return { method: "POST", headers: { "Idempotency-Key": id }, body: data };
}
export const academicApi = {
  runs: async (source: string, signal?: AbortSignal) =>
    z
      .array(extractionRunSchema)
      .parse(await json("/v1/sources/" + source + "/extractions", { signal })),
  extract: async (source: string, revision: number, id: string) =>
    extractionRunSchema.parse(
      await json("/v1/sources/" + source + "/extractions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": id },
        body: JSON.stringify({ revision }),
      }),
    ),
  extraction: async (id: string, signal?: AbortSignal) => {
    const data = await json("/v1/extractions/" + id, { signal });
    return {
      run: extractionRunSchema.parse(data.run),
      candidates: z.array(eventCandidateSchema).parse(data.candidates),
    };
  },
  review: async (id: string, body: ReviewRequest) =>
    json("/v1/extractions/" + id + "/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reviewRequestSchema.parse(body)),
    }),
  events: async (semester: string, signal?: AbortSignal) => {
    const data = await json("/v1/semesters/" + semester + "/events", {
      signal,
    });
    return {
      events: z.array(academicEventSchema).parse(data.events),
      evidence: z.array(eventEvidenceSchema).parse(data.evidence),
    };
  },
  deletionPlan: async (id: string, signal?: AbortSignal) =>
    deletionPlanSchema.parse(
      await json("/v1/sources/" + id + "/deletion-plan", { signal }),
    ),
  page: async (id: string, page: number, signal?: AbortSignal) =>
    (
      await academicRequest("/v1/sources/" + id + "/pages/" + page, { signal })
    ).blob(),

  sources: async (semester: string, signal: AbortSignal) =>
    z
      .array(sourceSchema)
      .parse(await json("/v1/semesters/" + semester + "/sources", { signal })),
  upload: async (semester: string, file: File, id: string) =>
    sourceSchema.parse(
      await json("/v1/semesters/" + semester + "/sources", upload(file, id)),
    ),
  remove: async (
    id: string,
    revision: number,
    options: {
      event_action: "keep" | "delete";
      event_revisions: { id: string; revision: number }[];
      delete_shared_confirmed: boolean;
    } = {
      event_action: "keep",
      event_revisions: [],
      delete_shared_confirmed: false,
    },
  ) =>
    sourceSchema.parse(
      await json("/v1/sources/" + id, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision,
          keep_imported_classes: true,
          ...options,
        }),
      }),
    ),
  view: async (id: string, signal?: AbortSignal) =>
    (await academicRequest("/v1/sources/" + id + "/file", { signal })).blob(),
  stage: async (version: string, file: File, id: string) => {
    const result = await json(
      "/v1/timetables/" + version + "/imports",
      upload(file, id),
    );
    return {
      batch: importBatchSchema.parse(result.batch),
      rows: z.array(importRowSchema).parse(result.rows),
    };
  },
  commit: async (
    id: string,
    revision: number,
    choices: ImportChoice[],
    warnings?: CommitResult["warnings"],
  ) =>
    commitResultSchema.parse(
      await json("/v1/imports/" + id + "/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision,
          choices,
          acknowledge: !!warnings,
          reviewed_warnings: warnings ?? [],
        }),
      }),
    ),
  export: async (version: string) =>
    (await academicRequest("/v1/timetables/" + version + "/export")).blob(),
};
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
