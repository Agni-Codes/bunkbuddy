import { expect, test } from "vitest";
import initial from "../institution.initial.json";
import { academicConfigSchema, attendanceSchema } from "./index";

test("validates initial rules and arbitrary edits without mutating the template", () => {
  const edited = structuredClone(initial);
  edited.assessments.theory.components[0].maxMarks = 100;
  edited.assessments.mooc.policy = {
    certificateWeight: 0.5,
    eseWeight: 0.5,
    allowCertificateOnly: false,
  };
  edited.assessments.mooc.credits = 3;
  edited.grading.scale[0].minPercent = 95;
  expect(academicConfigSchema.parse(edited).assessments.mooc.credits).toBe(3);
  expect(initial.assessments.mooc.credits).toBe(2);
  expect(academicConfigSchema.parse(initial).grading.scale).toHaveLength(8);
});

test("rejects incoherent edits and false official-verification claims", () => {
  for (const change of [
    {
      ...initial,
      provenance: { ...initial.provenance, officiallyVerified: true },
    },
    {
      ...initial,
      grading: {
        ...initial.grading,
        scale: [...initial.grading.scale].reverse(),
      },
    },
    {
      ...initial,
      assessments: {
        ...initial.assessments,
        theory: {
          ...initial.assessments.theory,
          components: initial.assessments.theory.components.slice(1),
        },
      },
    },
    {
      ...initial,
      assessments: {
        ...initial.assessments,
        segcv: { ...initial.assessments.segcv, provisional: false },
      },
    },
    {
      ...initial,
      assessments: {
        ...initial.assessments,
        mooc: {
          ...initial.assessments.mooc,
          policy: { ...initial.assessments.mooc.policy, eseWeight: 1 },
        },
      },
    },
  ])
    expect(academicConfigSchema.safeParse(change).success).toBe(false);
  expect(attendanceSchema.safeParse({ subject_id: "bad" }).success).toBe(false);
  expect(
    attendanceSchema.safeParse({
      subject_id: "00000000-0000-4000-8000-000000000001",
      user_id: "00000000-0000-4000-8000-000000000002",
      attended: 2,
      held: 1,
      remaining_planned: null,
      source: "manual",
    }).success,
  ).toBe(false);
});
