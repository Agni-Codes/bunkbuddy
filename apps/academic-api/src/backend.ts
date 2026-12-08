import {
  calendarRangeSchema,
  extractionRunSchema,
  eventCandidateSchema,
  academicEventSchema,
  eventEvidenceSchema,
} from "@bunkbuddy/shared";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  sourceSchema,
  importBatchSchema,
  importRowSchema,
  timetableVersionRowSchema,
  academicSectionRowSchema,
  timetableEntryRowSchema,
} from "@bunkbuddy/shared";
export function p4EventPayload<T extends { calendar_status?: unknown }>(
  event: T,
): Omit<T, "calendar_status"> {
  const { calendar_status, ...payload } = event;
  void calendar_status;
  return payload;
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code = "invalid_request",
  ) {
    super(message);
  }
}
export function databaseError(
  error: { code?: string; message: string } | null,
) {
  if (!error) return;
  if (["40001", "23505", "40P01"].includes(error.code ?? ""))
    throw new ApiError(
      "Data changed or a matching record exists. Refresh the review before saving.",
      409,
      "revision_conflict",
    );
  if (error.code === "42501")
    throw new ApiError("Resource unavailable.", 404, "not_found");
  if (["42P01", "PGRST202", "PGRST205"].includes(error.code ?? ""))
    throw new ApiError(
      "Academic database foundation is unavailable. No changes were saved.",
      503,
      "foundation_unavailable",
    );
  if (error.code === "55000")
    throw new ApiError(error.message, 409, "lifecycle_conflict");
  throw new ApiError(
    "The database rejected this operation. No changes were saved.",
    422,
    "database_rejected",
  );
}
export function createBackend(url: string, key: string) {
  const client = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          signal: AbortSignal.any([
            ...(init?.signal ? [init.signal] : []),
            AbortSignal.timeout(30000),
          ]),
        }),
    },
  });
  return {
    async identity(token: string) {
      const { data, error } = await client.auth.getUser(token);
      if (error || !data.user)
        throw new ApiError("Sign in to BunkBuddy again.", 401, "unauthorized");
      return z.uuid().parse(data.user.id);
    },
    async rpc(name: string, args: Record<string, unknown>) {
      const { data, error } = await client.rpc(name, args);
      databaseError(error);
      return data;
    },
    async runs(owner: string, source: string) {
      await this.rpc("m4b_extraction_expire", { p_owner: owner });
      const { data, error } = await client
        .from("extraction_runs")
        .select("*")
        .eq("user_id", owner)
        .eq("source_id", source)
        .order("started_at", { ascending: false });
      databaseError(error);
      return z.array(extractionRunSchema).parse(data);
    },
    async extraction(owner: string, id: string) {
      const { data, error } = await client
        .from("extraction_runs")
        .select("*")
        .eq("user_id", owner)
        .eq("id", id)
        .maybeSingle();
      databaseError(error);
      if (!data)
        throw new ApiError("Extraction unavailable.", 404, "not_found");
      const rows = await client
        .from("event_candidates")
        .select("*")
        .eq("user_id", owner)
        .eq("run_id", id)
        .order("page_number")
        .order("line_number");
      databaseError(rows.error);
      return {
        run: extractionRunSchema.parse(data),
        candidates: z.array(eventCandidateSchema).parse(rows.data),
      };
    },
    async calendar(
      owner: string,
      semester: string,
      range: { start: string; end: string },
    ) {
      calendarRangeSchema.parse(range);
      const scope = await client
        .from("semesters")
        .select("id")
        .eq("id", semester)
        .eq("user_id", owner)
        .maybeSingle();
      databaseError(scope.error);
      if (!scope.data)
        throw new ApiError("Semester unavailable.", 404, "not_found");
      const events = [];
      let after = "";
      for (;;) {
        let query = client
          .from("academic_events")
          .select("*")
          .eq("user_id", owner)
          .eq("semester_id", semester)
          .lt("starts_on", range.end)
          .gt("ends_on_exclusive", range.start)
          .order("id")
          .limit(500);
        if (after) query = query.gt("id", after);
        const page = await query;
        databaseError(page.error);
        const rows = z.array(academicEventSchema).parse(page.data);
        if (!rows.length) break;
        if (events.length + rows.length > 5000)
          throw new ApiError(
            "Too many calendar events. Narrow the calendar scope.",
            422,
            "calendar_limit",
          );
        events.push(...rows);
        const next = rows.at(-1)!.id;
        if (next <= after)
          throw new ApiError(
            "Calendar pagination did not advance.",
            503,
            "calendar_read",
          );
        after = next;
      }
      const accepted = events.filter(
        (e) =>
          e.calendar_status === "active" &&
          e.reviewed_by === owner &&
          !!e.reviewed_at,
      );
      const evidence = [];
      for (let offset = 0; offset < accepted.length; offset += 50) {
        const ids = accepted.slice(offset, offset + 50).map((e) => e.id);
        let after = "";
        for (;;) {
          let query = client
            .from("event_evidence")
            .select("*")
            .eq("user_id", owner)
            .eq("semester_id", semester)
            .in("event_id", ids)
            .order("id")
            .limit(500);
          if (after) query = query.gt("id", after);
          const page = await query;
          databaseError(page.error);
          const rows = z.array(eventEvidenceSchema).parse(page.data);
          if (!rows.length) break;
          if (evidence.length + rows.length > 10000)
            throw new ApiError(
              "Too much evidence for this calendar window.",
              422,
              "calendar_limit",
            );
          evidence.push(...rows);
          const next = rows.at(-1)!.id;
          if (next <= after)
            throw new ApiError(
              "Evidence pagination did not advance.",
              503,
              "calendar_read",
            );
          after = next;
        }
      }
      return { events: accepted, evidence };
    },
    async events(owner: string, semester: string) {
      const events = await client
        .from("academic_events")
        .select("*")
        .eq("user_id", owner)
        .eq("semester_id", semester)
        .order("starts_on");
      databaseError(events.error);
      const evidence = await client
        .from("event_evidence")
        .select("*")
        .eq("user_id", owner)
        .eq("semester_id", semester);
      databaseError(evidence.error);
      return {
        events: z
          .array(academicEventSchema)
          .parse(events.data)
          .filter((e) => e.calendar_status === "active")
          .map(p4EventPayload),
        evidence: z.array(eventEvidenceSchema).parse(evidence.data),
      };
    },

    async history(owner: string, semester: string) {
      const { data, error } = await client
        .from("academic_event_history")
        .select("*")
        .eq("user_id", owner)
        .eq("semester_id", semester)
        .order("created_at", { ascending: false });
      databaseError(error);
      return data;
    },
    async cleanupCandidates(after?: string) {
      let query = client
        .from("academic_sources")
        .select("*")
        .in("status", ["deleting", "cleanup_failed", "deleted"])
        .order("id")
        .limit(100);
      if (after) query = query.gt("id", after);
      const { data, error } = await query;
      databaseError(error);
      return z.array(sourceSchema).parse(data);
    },
    async sources(owner: string, semester: string) {
      const { data, error } = await client
        .from("academic_sources")
        .select("*")
        .eq("user_id", owner)
        .eq("semester_id", semester)
        .order("created_at", { ascending: false });
      databaseError(error);
      return z.array(sourceSchema).parse(data);
    },
    async source(owner: string, id: string) {
      const { data, error } = await client
        .from("academic_sources")
        .select("*")
        .eq("user_id", owner)
        .eq("id", id)
        .maybeSingle();
      databaseError(error);
      if (!data) throw new ApiError("Source unavailable.", 404, "not_found");
      return sourceSchema.parse(data);
    },
    async scope(owner: string, id: string) {
      const { data, error } = await client
        .from("timetable_versions")
        .select("*")
        .eq("user_id", owner)
        .eq("id", id)
        .is("deleted_at", null)
        .maybeSingle();
      databaseError(error);
      if (!data) throw new ApiError("Timetable unavailable.", 404, "not_found");
      const version = timetableVersionRowSchema.parse(data);
      const sectionResult = await client
        .from("academic_sections")
        .select("*")
        .eq("user_id", owner)
        .eq("id", version.section_id)
        .is("deleted_at", null)
        .single();
      databaseError(sectionResult.error);
      const section = academicSectionRowSchema.parse(sectionResult.data);
      const entriesResult = await client
        .from("timetable_entries")
        .select("*")
        .eq("user_id", owner)
        .eq("version_id", id)
        .is("deleted_at", null);
      databaseError(entriesResult.error);
      return {
        version,
        section,
        entries: z.array(timetableEntryRowSchema).parse(entriesResult.data),
      };
    },
    async batch(owner: string, id: string) {
      const { data, error } = await client
        .from("timetable_import_batches")
        .select("*")
        .eq("user_id", owner)
        .eq("id", id)
        .maybeSingle();
      databaseError(error);
      if (!data) throw new ApiError("Import unavailable.", 404, "not_found");
      const rows = await client
        .from("timetable_import_rows")
        .select("*")
        .eq("user_id", owner)
        .eq("batch_id", id)
        .order("row_number");
      databaseError(rows.error);
      return {
        batch: importBatchSchema.parse(data),
        rows: z.array(importRowSchema).parse(rows.data),
      };
    },
    async upload(key: string, bytes: Uint8Array, mime: string) {
      const { error } = await client.storage
        .from("academic-sources")
        .upload(key, bytes, {
          contentType: mime,
          upsert: false,
          cacheControl: "0",
        });
      if (error)
        throw new ApiError(
          "Private file storage failed. Retry with a new upload.",
          503,
          "storage_failed",
        );
    },
    async download(key: string) {
      const { data, error } = await client.storage
        .from("academic-sources")
        .download(key);
      if (error || !data)
        throw new ApiError(
          "Private file is unavailable.",
          503,
          "storage_failed",
        );
      return new Uint8Array(await data.arrayBuffer());
    },
    async remove(key: string) {
      const { error } = await client.storage
        .from("academic-sources")
        .remove([key]);
      if (error)
        throw new ApiError(
          "File cleanup failed. Retry deletion; the source is hidden.",
          503,
          "cleanup_failed",
        );
    },
  };
}
export type Backend = ReturnType<typeof createBackend>;
