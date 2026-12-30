import { test, expect, vi, beforeEach } from "vitest";
const client = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("../lib/supabase", () => ({ supabase: client }));
import {
  attendanceRepo as repo,
  matchingSubjects,
  linkSubject,
} from "./attendance";
const id = "40000000-0000-4000-8000-000000000001",
  sid = id.slice(0, -1) + "2",
  other = id.slice(0, -1) + "3";
const row = {
  id: other,
  user_id: id,
  semester_id: sid,
  subject_code: " cS ",
  revision: 5,
};
const subject = {
  id: sid,
  user_id: id,
  semester_id: sid,
  code: "CS",
  name: "Class",
  source: "manual" as const,
  credits: 2,
};
const save = {
  p_entry_id: other,
  p_original_date: "2026-12-07",
  p_entry_revision: 5,
  p_version_revision: 1,
  p_expected_revision: 0,
  p_status: "present" as const,
};
beforeEach(() => {
  vi.clearAllMocks();
});
test("subject suggestions require owner, semester and exact nonblank code, never name or credits alone", () => {
  const rows = [
    subject,
    { ...subject, code: "CS-L" },
    { ...subject, semester_id: other },
    { ...subject, user_id: other },
  ];
  expect(matchingSubjects(row, rows)).toEqual([subject]);
  expect(matchingSubjects({ ...row, subject_code: null }, rows)).toEqual([]);
  expect(client.rpc).not.toHaveBeenCalled();
});
test("link needs an explicit valid selection and the displayed entry revision", async () => {
  await expect(
    linkSubject(row, { ...subject, semester_id: other }),
  ).rejects.toThrow();
  expect(client.rpc).not.toHaveBeenCalled();
  client.rpc.mockResolvedValueOnce({
    data: { applied: true, record: { id: other }, warnings: [] },
    error: null,
  });
  await linkSubject(row, subject);
  expect(client.rpc).toHaveBeenCalledWith("m4b_save_timetable", {
    p_entity: "timetable_entries",
    p_id: other,
    p_expected_revision: 5,
    p_data: { subject_id: sid },
  });
});
test("D5 writes are RPC-only and stale responses require review", async () => {
  client.rpc.mockResolvedValueOnce({
    error: { code: "40001", message: "stale" },
    data: null,
  });
  await expect(repo.save(id, save)).rejects.toThrow(/refresh/i);
  expect(client.rpc).toHaveBeenCalledWith("m4c_save_attendance", save);
  await expect(
    repo.save(id, { ...save, user_id: id } as typeof save),
  ).rejects.toThrow();
  expect(client.rpc).toHaveBeenCalledTimes(1);
  expect(client.from).not.toHaveBeenCalled();
});
test("countable RPC is scoped to the selected semester and pages until empty", async () => {
  const query = {
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    abortSignal: vi.fn().mockResolvedValue({ data: [], error: null }),
  };
  client.rpc.mockReturnValueOnce(query);
  expect(await repo.countable(id, sid, new AbortController().signal)).toEqual(
    [],
  );
  expect(client.rpc).toHaveBeenCalledWith("m4c_countable_attendance", {
    p_semester_id: sid,
  });
});
test("new subjects require user-entered credits, never a blank default", async () => {
  for (const credits of ["", " ", "2.34", "-1"])
    await expect(repo.createSubject(row, "Theory", credits)).rejects.toThrow();
  expect(client.from).not.toHaveBeenCalled();
});
