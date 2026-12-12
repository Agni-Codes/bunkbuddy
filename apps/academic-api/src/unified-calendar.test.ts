import { afterAll, beforeAll, expect, test } from "vitest";
import { calendarRangeSchema, calendarResponseSchema } from "@bunkbuddy/shared";
import {
  startTimetableBackend,
  alice,
  bob,
} from "../../../e2e/support/timetable-backend";
import {
  seedTimetable,
  seedAcademic,
} from "../../../e2e/support/calendar-fixture";
let backend: Awaited<ReturnType<typeof startTimetableBackend>>;
let scope: Awaited<ReturnType<typeof seedTimetable>>;
let academic: Awaited<ReturnType<typeof seedAcademic>>;
beforeAll(async () => {
  backend = await startTimetableBackend();
  scope = await seedTimetable(backend, 6);
  academic = await seedAcademic(backend, scope.semester);
}, 30_000);
afterAll(async () => {
  await backend?.close();
});
function req(
  query = "start=2028-02-07&end=2028-02-14",
  who = alice,
  semester = scope.semester,
) {
  return fetch(
    backend.academicUrl + "/v1/semesters/" + semester + "/calendar?" + query,
    {
      headers: { Authorization: "Bearer " + backend.token(who) },
    },
  );
}
test("bounded date queries validate missing, ambiguous, excessive and unexpected fields", async () => {
  for (const query of [
    "",
    "start=03/04/2028&end=2028-04-04",
    "start=2028-02-30&end=2028-03-02",
    "start=2028-02-07&end=2028-02-07",
    "start=2028-02-07&end=2028-04-01",
    "start=2028-02-07&end=2028-02-14&owner=" + bob,
  ]) {
    expect((await req(query)).status, query).toBe(400);
  }
  expect(
    calendarRangeSchema.safeParse({ start: "2028-02-29", end: "2028-03-01" })
      .success,
  ).toBe(true);
  expect(
    calendarRangeSchema.safeParse({ start: "2028-02-30", end: "2028-03-01" })
      .success,
  ).toBe(false);
});
test("real accepted events and matching evidence paginate beyond a lower server cap; pending candidates never publish", async () => {
  const response = await req();
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store, private");
  const data = calendarResponseSchema.parse(await response.json());
  expect(data.events).toHaveLength(3); // Test transport caps each requested 500-row page at two.
  expect(data.evidence).toHaveLength(3);
  expect(
    data.events.every(
      (e) =>
        e.user_id === alice &&
        e.semester_id === scope.semester &&
        e.calendar_status === "active",
    ),
  ).toBe(true);
  expect(data.events.some((e) => e.title.includes("Unreviewed"))).toBe(false);
  expect(data.events.find((e) => e.category === "exam")).toMatchObject({
    exam_date_confirmed_by: alice,
    officially_verified: false,
  });
  expect(
    data.evidence.every((e) =>
      data.events.some((event) => event.id === e.event_id),
    ),
  ).toBe(true);
  const exact = await (await req("start=2028-02-08&end=2028-02-09")).json();
  expect(exact).toEqual({ events: [], evidence: [] });
});
test("authenticated service reads recheck semester ownership, including foreign and absent resources", async () => {
  expect((await req(undefined, bob)).status).toBe(404);
  expect(
    (await req(undefined, alice, "00000000-0000-4000-8000-000000000099"))
      .status,
  ).toBe(404);
  expect(
    (
      await fetch(
        backend.academicUrl +
          "/v1/semesters/" +
          scope.semester +
          "/calendar?start=2028-02-07&end=2028-02-14",
      )
    ).status,
  ).toBe(401);
  const privatePage = await fetch(
    backend.academicUrl + "/v1/sources/" + academic.source.id + "/pages/1",
    {
      headers: { Authorization: "Bearer " + backend.token(bob) },
    },
  );
  expect(privatePage.status).toBe(404);
});
test("source deletion retains accepted events and returns only evidence tombstones", async () => {
  const path = backend.academicUrl + "/v1/sources/" + academic.source.id;
  const headers = {
    Authorization: "Bearer " + backend.token(alice),
    "Content-Type": "application/json",
  };
  const plan = await (await fetch(path + "/deletion-plan", { headers })).json();
  const response = await fetch(path, {
    method: "DELETE",
    headers,
    body: JSON.stringify({
      revision: plan.source_revision,
      keep_imported_classes: true,
      event_action: "keep",
      event_revisions: plan.events.map(
        (e: { id: string; revision: number }) => ({
          id: e.id,
          revision: e.revision,
        }),
      ),
    }),
  });
  expect(response.status, await response.clone().text()).toBe(200);
  const data = calendarResponseSchema.parse(await (await req()).json());
  expect(data.events).toHaveLength(3);
  expect(data.evidence.every((e) => e.source_deleted && e.quote === null)).toBe(
    true,
  );
});
