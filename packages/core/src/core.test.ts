import { describe, expect, test } from "vitest";
import {
  attendance,
  cgpa,
  gradeForPercent,
  gradeOptions,
  marksDistribution,
  planSgpa,
  round,
  sgpa,
  type GradingRules,
  type PlannerSubject,
} from "./index";
import { snapInteger } from "./numbers";

const rules: GradingRules = {
  mode: "absolute",
  rounding: "none",
  scale: [
    { grade: "O", minPercent: 90, points: 10 },
    { grade: "A+", minPercent: 80, points: 9 },
    { grade: "A", minPercent: 70, points: 8 },
    { grade: "B+", minPercent: 60, points: 7 },
    { grade: "B", minPercent: 50, points: 6 },
    { grade: "C", minPercent: 40, points: 5 },
    { grade: "F", minPercent: 0, points: 0 },
  ],
  passRules: { minExternalPercent: 40, minTotalPercent: 40 },
};
const subject: PlannerSubject = {
  id: "physics",
  credits: 4,
  earnedPercent: 30,
  externalMax: 100,
  externalWeightPercent: 60,
  externalScore: null,
  markStep: 1,
};

describe("attendance", () => {
  test("matches every spec vector", () => {
    expect(
      attendance({ attended: 30, held: 40, required: 0.75 }).safeLeaves,
    ).toBe(0);
    expect(
      attendance({
        attended: 36,
        held: 40,
        required: 0.75,
        remainingPlanned: 20,
      }),
    ).toEqual({
      percentage: 0.9,
      safeLeaves: 8,
      classesToAttend: 0,
      semesterBudget: 11,
    });
    expect(
      attendance({ attended: 27, held: 40, required: 0.75 }).classesToAttend,
    ).toBe(12);
    expect(attendance({ attended: 0, held: 0, required: 0.75 })).toEqual({
      percentage: null,
      safeLeaves: null,
      classesToAttend: 0,
      semesterBudget: null,
    });
    expect(
      attendance({ attended: 39, held: 40, required: 1 }).classesToAttend,
    ).toBeNull();
    expect(
      attendance({ attended: 40, held: 40, required: 1 }).classesToAttend,
    ).toBe(0);
    expect(
      attendance({ attended: 0, held: 40, required: 0.75, remainingPlanned: 1 })
        .semesterBudget,
    ).toBe(-30);
    expect(
      attendance({ attended: 7, held: 10, required: 0.7 }).classesToAttend,
    ).toBe(0);
  });
  test("rejects invalid counts and thresholds", () => {
    for (const input of [
      { attended: 2, held: 1, required: 0.75 },
      { attended: 0.5, held: 1, required: 0.75 },
      { attended: 0, held: -1, required: 0.75 },
      { attended: 0, held: 0, required: 0 },
      { attended: 0, held: 0, required: 1.1 },
      { attended: 0, held: 0, required: NaN },
    ])
      expect(() => attendance(input)).toThrow(RangeError);
  });
});

test("rounding is explicit and stable near floating point boundaries", () => {
  expect(round(74.2)).toBe(74.2);
  expect(round(74.2, "up")).toBe(75);
  expect(round(74.5, "nearest")).toBe(75);
  expect(round(1.005, "nearest", 2)).toBe(1.01);
  expect(round(0.1 + 0.2, "up", 1)).toBe(0.3);
  expect(snapInteger(1.2)).toBe(1.2);
  expect(() => round(Infinity)).toThrow();
  expect(() => round(1, "none", 0.5)).toThrow();
  expect(() => round(1, "bad" as never)).toThrow();
});

describe("marks and grades", () => {
  test("counts pending as available and respects assessment weights", () => {
    expect(
      marksDistribution([
        { maxMarks: 20, weightPercent: 20, score: 10 },
        { maxMarks: 20, weightPercent: 20, score: 0 },
        { maxMarks: 100, weightPercent: 60, score: null },
      ]),
    ).toEqual({ earned: 10, lost: 30, available: 60 });
    expect(
      marksDistribution([
        { maxMarks: 50, weightPercent: 40, score: 25 },
        { maxMarks: 100, weightPercent: 60, score: 50 },
      ]),
    ).toEqual({ earned: 50, lost: 50, available: 0 });
    expect(() => marksDistribution([])).toThrow();
    expect(() =>
      marksDistribution([{ maxMarks: 0, weightPercent: 100, score: 0 }]),
    ).toThrow();
    expect(() =>
      marksDistribution([{ maxMarks: 10, weightPercent: 100, score: 11 }]),
    ).toThrow();
  });
  test("matches exact grade boundaries and pass rules", () => {
    for (const band of rules.scale)
      expect(gradeForPercent(band.minPercent, rules).grade).toBe(band.grade);
    expect(gradeForPercent(89.99, rules).grade).toBe("A+");
    expect(gradeForPercent(90, rules, 39).grade).toBe("F");
    expect(gradeForPercent(39, rules, 100).grade).toBe("F");
    expect(
      gradeForPercent(39.6, { ...rules, rounding: "nearest" }, 40).grade,
    ).toBe("C");
    expect(gradeForPercent(89.1, { ...rules, rounding: "up" }).grade).toBe("O");
    expect(() => gradeForPercent(101, rules)).toThrow();
    expect(() => gradeForPercent(80, rules, 101)).toThrow();
    expect(() => gradeForPercent(80, { ...rules, scale: [] })).toThrow();
    expect(() =>
      gradeForPercent(80, { ...rules, scale: [...rules.scale].reverse() }),
    ).toThrow();
    expect(() =>
      gradeForPercent(80, {
        ...rules,
        scale: [{ grade: "", minPercent: 0, points: 0 }],
      }),
    ).toThrow();
    expect(() =>
      gradeForPercent(80, {
        ...rules,
        scale: [rules.scale[0], rules.scale[0], rules.scale[6]],
      }),
    ).toThrow();
  });
});

test("GPA weights credits, handles empty semesters and exposes both CGPA rules", () => {
  expect(
    sgpa([
      { credits: 4, points: 9 },
      { credits: 3, points: 8 },
      { credits: 3, points: 10 },
    ]),
  ).toBe(9);
  const semesters = [
    [{ credits: 4, points: 10 }],
    [{ credits: 2, points: 4 }],
    [],
  ];
  expect(cgpa(semesters)).toBe(8);
  expect(cgpa(semesters, "mean_of_sgpa")).toBe(7);
  expect(
    sgpa([
      { credits: 0.5, points: 9 },
      { credits: 1.5, points: 7 },
    ]),
  ).toBe(7.5);
  expect(sgpa([{ credits: 0, points: 10 }])).toBeNull();
  expect(cgpa([])).toBeNull();
  expect(cgpa([[]], "mean_of_sgpa")).toBeNull();
  expect(() => cgpa([], "bad" as never)).toThrow();
  expect(() => sgpa([{ credits: -1, points: 10 }])).toThrow();
});

describe("planner", () => {
  test("handles decimal credits, fractional marks, and rounded grade boundaries", () => {
    expect(
      gradeOptions(
        { ...subject, earnedPercent: 40, externalMax: 0.3, markStep: 0.1 },
        rules,
      )[0].endSemMarks,
    ).toBe(0.3);
    const decimalSubjects = [0.1, 0.2].map((credits, i) => ({
      ...subject,
      id: String(i),
      credits,
    }));
    expect(planSgpa(decimalSubjects, 10, rules, 0.8).sgpa).toBe(10);
    for (const rounding of ["none", "up", "nearest"] as const) {
      const customRules = { ...rules, rounding };
      const customSubject = { ...subject, earnedPercent: 29.7, markStep: 0.1 };
      for (const option of gradeOptions(customSubject, customRules)) {
        expect(
          gradeForPercent(
            29.7 + option.endSemMarks * 0.6,
            customRules,
            option.endSemMarks,
          ).points,
        ).toBe(option.grade.points);
        if (option.endSemMarks > 0) {
          const before = option.endSemMarks - 0.1;
          expect(
            gradeForPercent(29.7 + before * 0.6, customRules, before).points,
          ).toBeLessThan(option.grade.points);
        }
      }
    }
    const decimalRules = {
      ...rules,
      scale: rules.scale.map((band) => ({
        ...band,
        points: band.points === 9 ? 9.25 : band.points,
      })),
    };
    expect(planSgpa([subject], 9.25, decimalRules, 0.8).sgpa).toBe(9.25);
  });
  test("returns minimum external marks including pass requirements", () => {
    const options = gradeOptions(subject, rules);
    expect(options.find((o) => o.grade.points === 10)?.endSemMarks).toBe(100);
    expect(options.find((o) => o.grade.points === 9)?.endSemMarks).toBe(84);
    expect(options.find((o) => o.grade.points === 6)?.endSemMarks).toBe(40);
    expect(options.find((o) => o.grade.points === 0)?.endSemMarks).toBe(0);
    expect(
      gradeOptions({ ...subject, earnedPercent: 0 }, rules).some(
        (o) => o.grade.points === 10,
      ),
    ).toBe(false);
    const fractional = gradeOptions({ ...subject, markStep: 0.5 }, rules);
    expect(fractional.find((o) => o.grade.points === 9)?.endSemMarks).toBe(
      83.5,
    );
    expect(
      gradeOptions({ ...subject, externalScore: 90 }, rules),
    ).toMatchObject([{ endSemMarks: 90, effort: 0, grade: { points: 9 } }]);
    expect(
      gradeOptions(
        { ...subject, externalWeightPercent: 0, earnedPercent: 90 },
        { ...rules, passRules: { minExternalPercent: 0, minTotalPercent: 0 } },
      )[0].endSemMarks,
    ).toBe(0);
  });
  test("reports feasible, tight, impossible, completed and approximate outcomes", () => {
    expect(planSgpa([subject], 6, rules, 0.8)).toMatchObject({
      verdict: "achievable",
      effort: 0.4,
    });
    expect(planSgpa([subject], 10, rules, 0.8)).toMatchObject({
      verdict: "tough",
      sgpa: 10,
    });
    expect(
      planSgpa([{ ...subject, earnedPercent: 0 }], 10, rules, 0.8),
    ).toMatchObject({ verdict: "impossible", maxAchievableSgpa: 7, sgpa: 7 });
    expect(
      planSgpa([{ ...subject, externalScore: 90 }], 9, rules, 0.8),
    ).toMatchObject({ verdict: "achievable", effort: 0 });
    expect(
      planSgpa([subject], 8, { ...rules, mode: "relative" }, 0.8).approximate,
    ).toBe(true);
    expect(
      planSgpa(
        [subject, { ...subject, id: "lab", credits: 0.5 }],
        8.5,
        rules,
        0.8,
      ).sgpa,
    ).toBeGreaterThanOrEqual(8.5);
  });
  test("rejects unsupported inputs", () => {
    expect(() => planSgpa([], 8, rules, 0.8)).toThrow();
    expect(() => planSgpa([subject, subject], 8, rules, 0.8)).toThrow();
    expect(() =>
      planSgpa(
        Array.from({ length: 11 }, (_, i) => ({ ...subject, id: String(i) })),
        8,
        rules,
        0.8,
      ),
    ).toThrow();
    expect(() =>
      planSgpa([{ ...subject, credits: 0 }], 8, rules, 0.8),
    ).toThrow();
    expect(() =>
      planSgpa(
        [subject],
        8,
        {
          ...rules,
          scale: [
            { ...rules.scale[0], points: 9.999 },
            ...rules.scale.slice(1),
          ],
        },
        0.8,
      ),
    ).toThrow();
    expect(() => gradeOptions({ ...subject, credits: 0.25 }, rules)).toThrow();
    expect(() => gradeOptions({ ...subject, markStep: 3 }, rules)).toThrow();
    expect(() =>
      gradeOptions({ ...subject, externalScore: 101 }, rules),
    ).toThrow();
  });
  test("DP matches independent exhaustive marks search on seeded small inputs", () => {
    let seed = 271828;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    for (let trial = 0; trial < 80; trial++) {
      const subjects = Array.from({ length: 3 }, (_, i) => ({
        ...subject,
        id: String(i),
        credits: (1 + Math.floor(random() * 8)) / 2,
        earnedPercent: Math.floor(random() * 41),
        externalMax: 10,
        markStep: 1,
      }));
      const target = Math.floor(random() * 101) / 10;
      const totalCredits = subjects.reduce((sum, s) => sum + s.credits, 0);
      let minEffort = Infinity;
      let maxSgpa = 0;
      for (let a = 0; a <= 10; a++)
        for (let b = 0; b <= 10; b++)
          for (let c = 0; c <= 10; c++) {
            const marks = [a, b, c];
            const points = subjects.map(
              (s, i) =>
                gradeForPercent(
                  s.earnedPercent + marks[i] * 6,
                  rules,
                  marks[i] * 10,
                ).points,
            );
            const value =
              points.reduce((sum, p, i) => sum + p * subjects[i].credits, 0) /
              totalCredits;
            maxSgpa = Math.max(maxSgpa, value);
            if (value >= target - 1e-12)
              minEffort = Math.min(minEffort, (a + b + c) / 10);
          }
      const plan = planSgpa(subjects, target, rules, 0.8);
      expect(plan.maxAchievableSgpa).toBeCloseTo(maxSgpa, 12);
      if (minEffort === Infinity) {
        expect(plan.verdict).toBe("impossible");
        expect(plan.sgpa).toBeCloseTo(maxSgpa, 12);
      } else {
        expect(plan.sgpa).toBeGreaterThanOrEqual(target - 1e-12);
        expect(plan.effort).toBeCloseTo(minEffort, 12);
      }
    }
  });
});
