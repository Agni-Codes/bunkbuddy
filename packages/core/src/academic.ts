import { gradeForPercent, marksDistribution, type GradeBand } from "./grades";
import { inRange, round, snapInteger, type Rounding } from "./numbers";

export interface AcademicGrading {
  scale: readonly GradeBand[];
  rounding: Rounding;
}
export interface AssessmentDefinition {
  credits?: number;
  provisional: boolean;
  components:
    | readonly {
        id: string;
        name: string;
        maxMarks: number;
        weightPercent: number;
      }[]
    | null;
}

export interface MoocPolicy {
  certificateWeight: number;
  eseWeight: number;
  allowCertificateOnly: boolean;
}

export const initialMoocPolicy: Readonly<MoocPolicy> = {
  certificateWeight: 0.2,
  eseWeight: 0.8,
  allowCertificateOnly: true,
};

function suppliedGrade(percent: number, grading: AcademicGrading): GradeBand {
  // Apply supplied boundaries only. Additional exam-specific pass rules are unverified.
  return gradeForPercent(percent, {
    mode: "absolute",
    scale: grading.scale,
    rounding: grading.rounding,
    passRules: { minExternalPercent: 0, minTotalPercent: 0 },
  });
}

export function calculateAssessment(
  definition: AssessmentDefinition,
  marks: Readonly<Record<string, number | null | undefined>>,
  grading: AcademicGrading,
) {
  const components = definition.components;
  if (!components || components.length === 0) {
    throw new RangeError(
      "Assessment components await confirmation and configuration",
    );
  }
  const ids = new Set(components.map((component) => component.id));
  if (ids.size !== components.length || ids.has(""))
    throw new RangeError("Component ids must be unique and nonempty");
  for (const id of Object.keys(marks)) {
    if (!ids.has(id))
      throw new RangeError(`Unknown assessment component ${id}`);
  }
  const scores = components.map((component) => ({
    ...component,
    score: marks[component.id] ?? null,
  }));
  const distribution = marksDistribution(scores);
  const complete = scores.every((component) => component.score !== null);
  const rawTotal = complete
    ? Math.min(100, snapInteger(distribution.earned))
    : null;
  // Validate the grade configuration even while marks are incomplete.
  suppliedGrade(0, grading);
  return {
    ...distribution,
    complete,
    rawTotal,
    total: rawTotal === null ? null : round(rawTotal, grading.rounding),
    grade: rawTotal === null ? null : suppliedGrade(rawTotal, grading),
    provisional: definition.provisional,
    additionalPassRulesVerified: false,
  };
}

export function calculateMooc(
  certificatePercent: number | null,
  ese: { score: number | null; maxMarks: number },
  grading: AcademicGrading,
  policy: MoocPolicy = initialMoocPolicy,
) {
  inRange(policy.certificateWeight, 0, 1);
  inRange(policy.eseWeight, 0, 1);
  if (Math.abs(policy.certificateWeight + policy.eseWeight - 1) > 1e-10)
    throw new RangeError("MOOC weights must total one");
  inRange(ese.maxMarks, Number.MIN_VALUE, Number.MAX_VALUE);
  if (certificatePercent !== null) inRange(certificatePercent, 0, 100);
  if (ese.score !== null) inRange(ese.score, 0, ese.maxMarks);
  suppliedGrade(0, grading);
  const esePercent =
    ese.score === null ? null : (ese.score / ese.maxMarks) * 100;
  const blended =
    certificatePercent === null || esePercent === null
      ? null
      : policy.certificateWeight * certificatePercent +
        policy.eseWeight * esePercent;
  const rawTotal =
    blended === null
      ? null
      : Math.min(
          100,
          snapInteger(
            policy.allowCertificateOnly
              ? Math.max(certificatePercent!, blended)
              : blended,
          ),
        );
  return {
    certificatePercent,
    esePercent,
    blended,
    rawTotal,
    total: rawTotal === null ? null : round(rawTotal, grading.rounding),
    grade: rawTotal === null ? null : suppliedGrade(rawTotal, grading),
    complete: rawTotal !== null,
    additionalPassRulesVerified: false,
  };
}
