// Synthetic fixtures only. Uses the actual D1 save RPC and P3/P4 HTTP upload,
// extraction and explicit review workflow against the isolated migrated database.
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { alice, type startTimetableBackend } from "./timetable-backend";
type Backend = Awaited<ReturnType<typeof startTimetableBackend>>;
export async function jsonRequest(
  b: Backend,
  path: string,
  body?: unknown,
  who = alice,
) {
  const response = await fetch(b.academicUrl + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + b.token(who),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok)
    throw new Error(response.status + " " + (await response.text()));
  return response.json();
}
export async function seedTimetable(b: Backend, number: number) {
  const scope = await b.setup(number);
  async function save(
    entity: string,
    id: string,
    data: Record<string, unknown>,
    revision = 0,
  ) {
    const r = await fetch(b.storageUrl + "/rest/v1/rpc/m4b_save_timetable", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + b.token(alice),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_entity: entity,
        p_id: id,
        p_expected_revision: revision,
        p_data: data,
        p_acknowledge_conflicts: true,
      }),
    });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }
  await save(
    "timetable_versions",
    scope.version,
    {
      starts_on: "2028-02-01",
      ends_on_exclusive: "2028-03-01",
      status: "active",
    },
    1,
  );
  const ids = { theory: randomUUID(), alias: randomUUID(), lab: randomUUID() };
  for (const [id, label, day, start, end, units] of [
    [ids.theory, "Synthetic forecasting theory", 1, "09:00", "10:00", 1],
    [ids.alias, "Forecasting Using Model Studio alias", 1, "09:00", "10:00", 1],
    [ids.lab, "Synthetic forecasting lab", 2, "10:00", "12:00", 2],
  ] as const)
    await save("timetable_entries", id, {
      semester_id: scope.semester,
      section_id: scope.section,
      version_id: scope.version,
      subject_code: "SYN-FORECAST",
      subject_label: label,
      weekday: day,
      starts_at: start,
      ends_at: end,
      attendance_units: units,
    });
  await save("timetable_exceptions", randomUUID(), {
    semester_id: scope.semester,
    section_id: scope.section,
    version_id: scope.version,
    entry_id: ids.lab,
    kind: "reschedule",
    recurrence_mode: "once",
    starts_on: "2028-02-08",
    ends_on_exclusive: "2028-02-09",
    teaching_effect: "reschedule",
    replacement_on: "2028-02-09",
    replacement_starts_at: "13:00",
    replacement_ends_at: "15:00",
    reason: "Synthetic one-time move",
  });
  return { ...scope, ids };
}
export async function seedAcademic(b: Backend, semester: string) {
  const { PDFDocument, StandardFonts } = createRequire(
    new URL("../../apps/academic-api/package.json", import.meta.url),
  )("pdf-lib");
  const d = await PDFDocument.create(),
    font = await d.embedFont(StandardFonts.Helvetica),
    p = d.addPage([900, 600]);
  const lines = [
    "Synthetic holiday 2028-02-07",
    "Synthetic MSE 2028-02-09",
    "Synthetic semester begins 2028-02-10",
    "Unreviewed holiday 2028-02-11",
  ];
  for (const [i, line] of lines.entries())
    p.drawText(line, { font, size: 20, x: 30, y: 520 - i * 65 });
  const form = new FormData();
  form.append(
    "file",
    new Blob([Uint8Array.from(await d.save())], { type: "application/pdf" }),
    "synthetic-p6.pdf",
  );
  const upload = await fetch(
    b.academicUrl + "/v1/semesters/" + semester + "/sources",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + b.token(alice),
        "Idempotency-Key": randomUUID(),
      },
      body: form,
    },
  );
  if (!upload.ok) throw new Error(await upload.text());
  const source = await upload.json();
  const start = await fetch(
    b.academicUrl + "/v1/sources/" + source.id + "/extractions",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + b.token(alice),
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify({ revision: source.revision }),
    },
  );
  if (!start.ok) throw new Error(await start.text());
  const run = await start.json();
  let extracted;
  for (let i = 0; i < 400; i++) {
    extracted = await jsonRequest(b, "/v1/extractions/" + run.id);
    if (extracted.run.status !== "running") break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (extracted.run.status !== "completed" || extracted.candidates.length !== 4)
    throw new Error("Synthetic extraction incomplete");
  await jsonRequest(b, "/v1/extractions/" + run.id + "/review", {
    run_revision: extracted.run.revision,
    operation_id: randomUUID(),
    decisions: extracted.candidates
      .slice(0, 3)
      .map(
        (c: { id: string; revision: number; draft: { category: string } }) => ({
          candidate_id: c.id,
          expected_revision: c.revision,
          action: "accept",
          draft: c.draft,
          evidence_reviewed: true,
          exam_date_confirmed: c.draft.category.includes("exam"),
          distinct_confirmed: false,
        }),
      ),
  });
  return { source, run };
}
