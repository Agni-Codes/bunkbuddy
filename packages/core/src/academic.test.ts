import { describe, expect, test } from "vitest";
import initial from "../../shared/institution.initial.json";
import {
  calculateAssessment,
  calculateMooc,
  cgpa,
  sgpa,
  type AcademicGrading,
} from "./index";

const grading = initial.grading as AcademicGrading;
const { theory, practical, segcv, mooc } = initial.assessments;

describe("user-provided academic configuration", () => {
  test("records provenance and leaves unresolved rules unset", () => {
    expect(initial.provenance.officiallyVerified).toBe(false);
    expect(initial.provenance.additionalPassRules).toBeNull();
    expect(mooc.credits).toBe(2);
    expect(mooc.eseRawMaximum).toBeNull();
    expect(segcv).toEqual({ credits: 1, provisional: true, components: null });
  });

  test.each([
    [theory, { cie1: 40, mse: 60, cie2: 30, ese: 45 }, 71],
    [practical, { cie1: 120, mse: 60, cie2: 30, ese: 32 }, 74],
    [theory, { cie1: 80, mse: 80, cie2: 40, ese: 60 }, 100],
    [practical, { cie1: 120, mse: 120, cie2: 60, ese: 40 }, 100],
  ])(
    "scales raw marks with the supplied component maxima and weights",
    (definition, marks, expected) => {
      expect(calculateAssessment(definition, marks, grading)).toMatchObject({
        complete: true,
        rawTotal: expected,
        total: expected,
        available: 0,
        additionalPassRulesVerified: false,
      });
    },
  );

  test("missing marks remain pending, while published zero marks are final", () => {
    expect(
      calculateAssessment(theory, { cie1: 40, mse: null }, grading),
    ).toMatchObject({
      complete: false,
      earned: 8,
      lost: 8,
      available: 84,
      total: null,
      grade: null,
    });
    expect(calculateAssessment(practical, {}, grading)).toMatchObject({
      earned: 0,
      lost: 0,
      available: 100,
      rawTotal: null,
    });
    expect(
      calculateAssessment(
        theory,
        { cie1: 0, mse: 0, cie2: 0, ese: 0 },
        grading,
      ),
    ).toMatchObject({
      complete: true,
      total: 0,
      grade: { grade: "F", points: 0 },
    });
    expect(
      calculateAssessment(theory, { cie1: undefined }, grading).complete,
    ).toBe(false);
  });

  test.each([
    [100, "O", 10],
    [90, "O", 10],
    [89.9, "A+", 9],
    [80, "A+", 9],
    [70, "A", 8],
    [60, "B+", 7],
    [50, "B", 6],
    [40, "C", 5],
    [39.9, "P", 4],
    [35, "P", 4],
    [34.9, "F", 0],
  ])(
    "grades %s using configurable lower boundaries",
    (score, grade, points) => {
      const definition = {
        provisional: false,
        components: [
          { id: "total", name: "Total", maxMarks: 100, weightPercent: 100 },
        ],
      };
      expect(
        calculateAssessment(definition, { total: score }, grading).grade,
      ).toEqual({
        grade,
        points,
        minPercent: grading.scale.find((band) => band.grade === grade)!
          .minPercent,
      });
    },
  );

  test("rounds only the total using the configured policy", () => {
    const marks = { cie1: 80, mse: 80, cie2: 40, ese: 49.6 };
    expect(calculateAssessment(theory, marks, grading)).toMatchObject({
      total: 89.6,
      grade: { grade: "A+" },
    });
    for (const rounding of ["up", "nearest"] as const)
      expect(
        calculateAssessment(theory, marks, { ...grading, rounding }),
      ).toMatchObject({ rawTotal: 89.6, total: 90, grade: { grade: "O" } });
    const custom = {
      ...grading,
      scale: grading.scale.map((band) =>
        band.grade === "O" ? { ...band, minPercent: 95 } : band,
      ),
    };
    expect(
      calculateAssessment(theory, { ...marks, ese: 52 }, custom).grade?.grade,
    ).toBe("A+");
    expect(
      calculateAssessment(
        theory,
        { cie1: 0.1, mse: 0.2, cie2: 0.3, ese: 0.4 },
        grading,
      ).rawTotal,
    ).toBeCloseTo(0.52, 12);
  });

  test("rejects invalid marks and malformed definitions", () => {
    for (const value of [-1, 81, NaN, Infinity, "40"])
      expect(() =>
        calculateAssessment(theory, { cie1: value as number }, grading),
      ).toThrow(RangeError);
    expect(() =>
      calculateAssessment(practical, { ese: 41 }, grading),
    ).toThrow();
    expect(() => calculateAssessment(theory, { typo: 20 }, grading)).toThrow();
    expect(() =>
      calculateAssessment({ ...theory, components: [] }, {}, grading),
    ).toThrow();
    expect(() =>
      calculateAssessment(
        { ...theory, components: [theory.components[0], theory.components[0]] },
        {},
        grading,
      ),
    ).toThrow();
    expect(() =>
      calculateAssessment(
        { ...theory, components: [{ ...theory.components[0], id: "" }] },
        {},
        grading,
      ),
    ).toThrow();
    expect(() =>
      calculateAssessment(
        {
          ...theory,
          components: [
            { ...theory.components[0], weightPercent: 100, maxMarks: 0 },
          ],
        },
        {},
        grading,
      ),
    ).toThrow();
    expect(() =>
      calculateAssessment(
        theory,
        {},
        { ...grading, rounding: "invalid" as never },
      ),
    ).toThrow();
    expect(() =>
      calculateAssessment(theory, {}, { ...grading, scale: [] }),
    ).toThrow();
  });

  test("keeps SEGC-V provisional and evaluates only supplied revised components", () => {
    expect(() => calculateAssessment(segcv, {}, grading)).toThrow(
      /await confirmation/,
    );
    const revised = {
      ...segcv,
      components: [
        {
          id: "revised",
          name: "Provisional revised assessment",
          maxMarks: 50,
          weightPercent: 100,
        },
      ],
    };
    expect(
      calculateAssessment(revised, { revised: 40 }, grading),
    ).toMatchObject({ total: 80, provisional: true, grade: { points: 9 } });
    expect(segcv.components).toBeNull();
  });

  test("retains credit-weighted SGPA and cumulative CGPA including special courses", () => {
    const first = [
      { credits: 4, points: 8 },
      { credits: mooc.credits, points: 9 },
      { credits: segcv.credits, points: 4 },
    ];
    const second = [{ credits: 3, points: 10 }];
    expect(sgpa(first)).toBe(54 / 7);
    expect(cgpa([first, second], initial.cgpaMode as "credit_weighted")).toBe(
      8.4,
    );
  });
});

describe("MOOC higher-of policy", () => {
  test("accepts edited weights and selection policy without changing defaults", () => {
    const edited = {
      certificateWeight: 0.5,
      eseWeight: 0.5,
      allowCertificateOnly: false,
    };
    expect(
      calculateMooc(90, { score: 50, maxMarks: 100 }, grading, edited).total,
    ).toBe(70);
    expect(
      calculateMooc(90, { score: 50, maxMarks: 100 }, grading, {
        ...edited,
        allowCertificateOnly: true,
      }).total,
    ).toBe(90);
    expect(
      calculateMooc(60, { score: 90, maxMarks: 100 }, grading, mooc.policy)
        .total,
    ).toBe(84);
    expect(() =>
      calculateMooc(60, { score: 90, maxMarks: 100 }, grading, {
        ...edited,
        eseWeight: 0.8,
      }),
    ).toThrow();
    expect(() =>
      calculateMooc(60, { score: 90, maxMarks: 100 }, grading, {
        ...edited,
        certificateWeight: -1,
      }),
    ).toThrow();
  });
  test("chooses the better path after normalizing ESE raw marks", () => {
    expect(
      calculateMooc(60, { score: 54, maxMarks: 60 }, grading),
    ).toMatchObject({
      blended: 84,
      total: 84,
      grade: { points: 9 },
      complete: true,
    });
    expect(
      calculateMooc(90, { score: 20, maxMarks: 40 }, grading),
    ).toMatchObject({ blended: 58, total: 90, grade: { points: 10 } });
    expect(calculateMooc(0, { score: 0, maxMarks: 100 }, grading).total).toBe(
      0,
    );
    expect(
      calculateMooc(100, { score: 100, maxMarks: 100 }, grading).total,
    ).toBe(100);
  });

  test("keeps missing inputs pending and validates each supplied input", () => {
    expect(
      calculateMooc(null, { score: 60, maxMarks: 60 }, grading),
    ).toMatchObject({
      esePercent: 100,
      total: null,
      grade: null,
      complete: false,
    });
    expect(
      calculateMooc(90, { score: null, maxMarks: 60 }, grading),
    ).toMatchObject({
      certificatePercent: 90,
      blended: null,
      total: null,
      grade: null,
    });
    expect(
      calculateMooc(null, { score: null, maxMarks: 60 }, grading).complete,
    ).toBe(false);
    for (const bad of [-1, 101, NaN, Infinity])
      expect(() =>
        calculateMooc(bad, { score: 20, maxMarks: 60 }, grading),
      ).toThrow();
    for (const score of [-1, 61, NaN])
      expect(() =>
        calculateMooc(80, { score, maxMarks: 60 }, grading),
      ).toThrow();
    for (const maxMarks of [0, -1, NaN])
      expect(() =>
        calculateMooc(80, { score: null, maxMarks }, grading),
      ).toThrow();
    expect(
      calculateMooc(
        89.6,
        { score: 0, maxMarks: 60 },
        { ...grading, rounding: "nearest" },
      ),
    ).toMatchObject({ rawTotal: 89.6, total: 90, grade: { points: 10 } });
  });
});
