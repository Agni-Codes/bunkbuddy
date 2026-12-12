import { expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { candidatesFromPages } from "./calendar-extraction";
import { compareCalendar, calendarIdentity } from "./calendar-matching";
import {
  academicEventSchema,
  eventCandidateSchema,
  type EventDraft,
  type AcademicEvent,
} from "./calendar-review";
import {
  initialChangeDecision,
  calendarChangeSchema,
  REIMPORT_LIMITS,
} from "./calendar-reimport";
const owner = randomUUID(),
  semester = randomUUID(),
  source = randomUUID(),
  run = randomUUID();
function proposal(text: string) {
  return candidatesFromPages([
    { page: 1, text, method: "pdf_text", confidence: null },
  ]).candidates[0].proposed;
}
function event(
  d: EventDraft,
  extra: Partial<AcademicEvent> = {},
): AcademicEvent {
  return academicEventSchema.parse({
    ...d,
    id: randomUUID(),
    user_id: owner,
    semester_id: semester,
    revision: 1,
    officially_verified: false,
    reviewed_by: owner,
    reviewed_at: "2027-01-01T00:00:00Z",
    exam_date_confirmed_by: null,
    exam_date_confirmed_at: null,
    user_corrected: false,
    created_at: "2027-01-01T00:00:00Z",
    updated_at: "2027-01-01T00:00:00Z",
    ...extra,
  });
}
function candidates(text: string) {
  return candidatesFromPages([
    { page: 1, text, method: "pdf_text", confidence: null },
  ]).candidates.map((c) =>
    eventCandidateSchema.parse({
      id: randomUUID(),
      user_id: owner,
      semester_id: semester,
      source_id: source,
      run_id: run,
      proposed: c.proposed,
      draft: c.proposed,
      page_number: c.page,
      line_number: c.line,
      evidence_quote: c.quote,
      confidence: null,
      method: "pdf_text",
      uncertainty: c.uncertainty,
      status: "pending",
      revision: 1,
      accepted_event_id: null,
      reviewed_by: null,
      reviewed_at: null,
    }),
  );
}
test("semantic identity removes explicit dates while preserving course/semester numbers", () => {
  expect(calendarIdentity("Semester 6 holiday 26 January 2027")).toBe(
    "semester 6 holiday",
  );
  expect(calendarIdentity("Semester 6 holiday 2027-01-27")).toBe(
    "semester 6 holiday",
  );
  expect(calendarIdentity("MSE 03/04/2027 09:00–11:00")).toBe("mse");
});
test("additions, date changes, missing and unchanged events are distinct proposals", () => {
  const prior = [
    "Holiday 2027-01-26",
    "MSE 2027-02-02",
    "Closure 2027-03-01",
  ].map(proposal);
  const baseline = prior.map((previous) => ({
    event: event(previous),
    previous,
  }));
  const rows = compareCalendar({
    baseline,
    candidates: candidates(
      "Holiday 2027-01-26\nMSE 2027-02-03\nOrientation 2027-04-01",
    ),
    catalog: baseline.map((b) => b.event),
    partial: false,
  });
  expect(rows.map((r) => r.kind)).toEqual([
    "unchanged",
    "changed",
    "added",
    "removed",
  ]);
  expect(rows[1].event_id).toBe(baseline[1].event.id);
  expect(rows[1].changed_fields).toContain("starts_on");
});
test("manual corrections are compared against previous proposals, never silently replaced", () => {
  const previous = proposal("Holiday 2027-01-26"),
    accepted = event(
      { ...previous, title: "My corrected holiday" },
      { user_corrected: true },
    );
  const [row] = compareCalendar({
    baseline: [{ event: accepted, previous }],
    candidates: candidates("Holiday 2027-01-26"),
    catalog: [accepted],
    partial: false,
  });
  expect(row.kind).toBe("unchanged");
  expect(row.flags).toContain("preserve_user_corrections");
  const full = calendarChangeSchema.parse({
    ...row,
    id: randomUUID(),
    user_id: owner,
    semester_id: semester,
    batch_id: randomUUID(),
    ordinal: 1,
    before_event: accepted,
    revision: 1,
    decision: null,
    proposed: previous,
    page_number: 1,
    line_number: 1,
    evidence_quote: "quote",
  });
  expect(initialChangeDecision(full)).toMatchObject({
    action: "defer",
    resolution: "retain",
    draft: { title: "My corrected holiday" },
    exam_date_confirmed: false,
  });
});
test("duplicate incoming candidates and many-to-one identities remain ambiguous", () => {
  const previous = proposal("MSE 2027-02-02"),
    accepted = event(previous);
  const rows = compareCalendar({
    baseline: [{ event: accepted, previous }],
    candidates: candidates("MSE 2027-02-03\nMSE 2027-02-03"),
    catalog: [accepted],
    partial: false,
  });
  expect(
    rows
      .slice(0, 2)
      .every((r) => r.kind === "duplicate" && r.event_id === null),
  ).toBe(true);
  expect(rows[2]).toMatchObject({
    kind: "removed",
    flags: ["candidate_may_match_this_event"],
  });
});
test("title/category changes with weak identity need explicit manual matching", () => {
  const previous = proposal("Holiday 2027-01-26"),
    accepted = event(previous);
  const [row] = compareCalendar({
    baseline: [{ event: accepted, previous }],
    candidates: candidates("University closure 2027-01-26"),
    catalog: [accepted],
    partial: false,
  });
  expect(row.kind).toBe("ambiguous");
  expect(row.options[0]).toMatchObject({
    event_id: accepted.id,
    reason: "same_dates_possible_category_change",
  });
});
test("unique explicit exam subject matches preserve identity when labels change", () => {
  const previous = {
      ...proposal("MSE 2027-02-02"),
      subject_label: "Mathematics",
      exam_type: "MSE",
    },
    accepted = event(previous);
  const incoming = candidates("Term examination 2027-02-03");
  incoming[0].proposed = {
    ...incoming[0].proposed!,
    subject_label: "Mathematics",
    exam_type: "MSE",
  };
  expect(
    compareCalendar({
      baseline: [{ event: accepted, previous }],
      candidates: incoming,
      catalog: [accepted],
      partial: false,
    })[0],
  ).toMatchObject({
    kind: "changed",
    event_id: accepted.id,
    reason: "unique_exam_subject_and_type",
  });
});
test("partial extraction, missing evidence and withdrawn events never imply automatic removal/restoration", () => {
  const d = proposal("Holiday 2027-01-26"),
    e = event(d, { calendar_status: "withdrawn" });
  const [absent] = compareCalendar({
    baseline: [{ event: e, previous: null }],
    candidates: [],
    catalog: [e],
    partial: true,
  });
  expect(absent).toMatchObject({
    kind: "unchanged",
    flags: expect.arrayContaining([
      "already_withdrawn",
      "absence_in_partial_extraction",
      "previous_proposal_unavailable",
    ]),
  });
  const [reappeared] = compareCalendar({
    baseline: [{ event: e, previous: d }],
    candidates: candidates("Holiday 2027-01-26"),
    catalog: [e],
    partial: false,
  });
  expect(reappeared.kind).toBe("changed");
  expect(reappeared.flags).toContain("previously_withdrawn");
});
test("outside-family duplicates and operational limits remain explicit", () => {
  const d = proposal("Holiday 2027-01-26"),
    e = event(d);
  expect(
    compareCalendar({
      baseline: [],
      candidates: candidates("Holiday 2027-01-26"),
      catalog: [e],
      partial: false,
    })[0],
  ).toMatchObject({
    kind: "duplicate",
    event_id: null,
    options: [expect.objectContaining({ event_id: e.id })],
  });
  expect(() =>
    compareCalendar({
      baseline: Array(REIMPORT_LIMITS.events + 1).fill({
        event: e,
        previous: d,
      }),
      candidates: [],
      catalog: [],
      partial: false,
    }),
  ).toThrow("comparison_scope_limit");
});
