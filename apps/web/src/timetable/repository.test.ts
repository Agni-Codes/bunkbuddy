import { beforeEach, expect, test, vi } from "vitest";
const mock = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  result: { data: [] as unknown, error: null as unknown },
  calls: [] as unknown[][],
}));
vi.mock("../lib/supabase", () => ({
  supabase: { from: mock.from, rpc: mock.rpc },
}));
import {
  timetableRepository as repo,
  TimetableError,
  readableError,
} from "./repository";
const uid = "00000000-0000-4000-8000-000000000001";
const sid = "00000000-0000-4000-8000-000000000002";
beforeEach(() => {
  vi.clearAllMocks();
  mock.calls = [];
  mock.result = { data: [], error: null };
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "insert"])
    chain[method] = (...args: unknown[]) => {
      mock.calls.push([method, ...args]);
      return chain;
    };
  for (const method of ["abortSignal", "single", "maybeSingle"])
    chain[method] = () => Promise.resolve(mock.result);
  mock.from.mockReturnValue(chain);
});
test("scope filters and abort signals are used on real repository queries", async () => {
  const signal = new AbortController().signal;
  await repo.sections(uid, sid, signal);
  expect(mock.from).toHaveBeenCalledWith("academic_sections");
  expect(mock.calls).toContainEqual(["eq", "user_id", uid]);
  expect(mock.calls).toContainEqual(["eq", "semester_id", sid]);
  expect(mock.calls).toContainEqual(["is", "deleted_at", null]);
  await repo.schedule(uid, sid, sid, sid, signal);
  expect(mock.calls).toContainEqual(["eq", "section_id", sid]);
  expect(mock.calls).toContainEqual(["eq", "version_id", sid]);
});
test("validates database responses instead of rendering invented records", async () => {
  mock.result.data = [{ id: "invalid" }];
  await expect(repo.semesters(uid)).rejects.toThrow();
  mock.result = { data: null, error: { code: "42P01", message: "missing" } };
  await expect(repo.sections(uid, sid)).rejects.toMatchObject({
    code: "42P01",
  });
});
test("passes exact revision/conflict acknowledgement to the P1 RPC and rejects invalid requests", async () => {
  const request = {
    p_entity: "academic_sections" as const,
    p_id: sid,
    p_expected_revision: 2,
    p_data: { label: "Section B" },
    p_acknowledge_conflicts: true,
  };
  mock.rpc.mockResolvedValue({
    data: {
      applied: false,
      record: null,
      warnings: [
        { code: "entry_overlap", record_id: uid, requires_resolution: false },
      ],
    },
    error: null,
  });
  const result = await repo.save(request);
  expect(mock.rpc).toHaveBeenCalledWith("m4b_save_timetable", request);
  expect(result.applied).toBe(false);
  mock.rpc.mockResolvedValue({
    data: null,
    error: { message: "stale", code: "40001" },
  });
  await expect(repo.save(request)).rejects.toMatchObject({ code: "40001" });
  await expect(
    repo.save({ ...request, p_expected_revision: -1 }),
  ).rejects.toThrow();
  expect(mock.rpc).toHaveBeenCalledTimes(2);
});
test("latest-record reads stay scoped; semester creation preserves unknown label", async () => {
  mock.result.data = { id: sid, user_id: uid, number: 6, label: null };
  expect((await repo.createSemester(uid, sid, 6, "  ")).label).toBeNull();
  expect(mock.calls).toContainEqual([
    "insert",
    { id: sid, user_id: uid, number: 6, label: null },
  ]);
  mock.result.data = {
    id: sid,
    user_id: uid,
    semester_id: sid,
    label: "A",
    revision: 2,
    created_at: "2027-01-01T00:00:00Z",
    updated_at: "2027-01-01T00:00:00Z",
    deleted_at: null,
  };
  expect((await repo.latest("academic_sections", uid, sid))?.revision).toBe(2);
  expect(mock.calls).toContainEqual(["eq", "id", sid]);
  expect(mock.calls).toContainEqual(["eq", "user_id", uid]);
});
test("actionable errors preserve drafts and distinguish unavailable D1 from session expiry", () => {
  for (const code of ["40001", "23505"])
    expect(readableError(new TimetableError("x", code))).toContain(
      "draft is preserved",
    );
  for (const code of ["42P01", "PGRST205", "PGRST202"])
    expect(readableError(new TimetableError("x", code))).toContain(
      "D1 has not been installed",
    );
  for (const code of ["401", "PGRST301"])
    expect(readableError(new TimetableError("x", code))).toContain("expired");
  expect(readableError(new Error("Offline"))).toBe("Offline");
  expect(readableError(null)).toContain("draft");
});
