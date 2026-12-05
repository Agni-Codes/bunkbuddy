import {
  gradeForPercent,
  validateGrading,
  type GradeBand,
  type GradingRules,
} from "./grades";
import { inRange, snapInteger } from "./numbers";

/** Internal/practical contributions must be finalized before planning external marks. */
export interface PlannerSubject {
  id: string;
  credits: number;
  earnedPercent: number;
  externalMax: number;
  externalWeightPercent: number;
  externalScore: number | null;
  markStep: number;
}
export interface GradeOption {
  subjectId: string;
  grade: GradeBand;
  endSemMarks: number;
  effort: number;
}

export function gradeOptions(
  subject: PlannerSubject,
  rules: GradingRules,
): GradeOption[] {
  validateGrading(rules);
  inRange(subject.credits, 0, 99.9);
  inRange(subject.externalWeightPercent, 0, 100);
  inRange(subject.earnedPercent, 0, 100 - subject.externalWeightPercent);
  inRange(subject.externalMax, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER);
  inRange(subject.markStep, Number.MIN_VALUE, subject.externalMax);
  const steps = snapInteger(subject.externalMax / subject.markStep);
  if (
    !Number.isSafeInteger(steps) ||
    !Number.isInteger(snapInteger(subject.credits * 10))
  ) {
    throw new RangeError(
      "Credits support one decimal place and markStep must divide externalMax",
    );
  }
  if (subject.externalScore !== null)
    inRange(subject.externalScore, 0, subject.externalMax);
  const atMarks = (marks: number) =>
    gradeForPercent(
      snapInteger(
        subject.earnedPercent +
          (marks / subject.externalMax) * subject.externalWeightPercent,
      ),
      rules,
      snapInteger((marks / subject.externalMax) * 100),
    );
  if (subject.externalScore !== null) {
    return [
      {
        subjectId: subject.id,
        grade: atMarks(subject.externalScore),
        endSemMarks: subject.externalScore,
        effort: 0,
      },
    ];
  }
  const options: GradeOption[] = [];
  for (const desired of rules.scale) {
    if (atMarks(subject.externalMax).points < desired.points) continue;
    let low = 0;
    let high = steps;
    // Search the configured marks grid so rounding and pass rules share the grading path.
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      if (atMarks(middle * subject.markStep).points >= desired.points)
        high = middle;
      else low = middle + 1;
    }
    const marks = Math.min(subject.externalMax, low * subject.markStep);
    options.push({
      subjectId: subject.id,
      grade: atMarks(marks),
      endSemMarks: marks,
      effort: marks / subject.externalMax,
    });
  }
  return options;
}

interface PlanState {
  effort: number;
  assignments: GradeOption[];
}

export function planSgpa(
  subjects: readonly PlannerSubject[],
  target: number,
  rules: GradingRules,
  toughEffortFraction: number,
) {
  inRange(target, 0, 10);
  inRange(toughEffortFraction, 0, 1);
  validateGrading(rules);
  if (new Set(subjects.map((subject) => subject.id)).size !== subjects.length)
    throw new RangeError("Subject ids must be unique");
  const totalCredits =
    subjects.reduce(
      (sum, subject) => sum + Math.round(subject.credits * 10),
      0,
    ) / 10;
  if (subjects.length > 10 || totalCredits <= 0)
    throw new RangeError(
      "Planner requires 1–10 subjects and positive total credits",
    );
  for (const band of rules.scale) {
    if (!Number.isInteger(snapInteger(band.points * 100)))
      throw new RangeError(
        "Planner supports grade points to two decimal places",
      );
  }
  let states = new Map<number, PlanState>([
    [0, { effort: 0, assignments: [] }],
  ]);
  for (const subject of subjects) {
    const options = gradeOptions(subject, rules);
    const next = new Map<number, PlanState>();
    for (const [points, state] of states) {
      for (const option of options) {
        const nextPoints =
          points +
          Math.round(subject.credits * 10) *
            Math.round(option.grade.points * 100);
        const effort = state.effort + option.effort;
        const existing = next.get(nextPoints);
        if (!existing || effort < existing.effort) {
          next.set(nextPoints, {
            effort,
            assignments: [...state.assignments, option],
          });
        }
      }
    }
    states = next;
  }
  let maxPoints = 0;
  for (const points of states.keys()) maxPoints = Math.max(maxPoints, points);
  const requiredPoints = Math.ceil(snapInteger(target * totalCredits * 1000));
  let chosenPoints = maxPoints;
  let chosen = states.get(maxPoints)!;
  for (const [points, state] of states) {
    if (
      points >= requiredPoints &&
      (chosenPoints < requiredPoints || state.effort < chosen.effort)
    ) {
      chosenPoints = points;
      chosen = state;
    }
  }
  const pendingCount = subjects.filter(
    (subject) => subject.externalScore === null,
  ).length;
  const averageEffort = pendingCount === 0 ? 0 : chosen.effort / pendingCount;
  const verdict =
    chosenPoints < requiredPoints
      ? "impossible"
      : averageEffort >= toughEffortFraction
        ? "tough"
        : "achievable";
  return {
    verdict,
    sgpa: chosenPoints / (totalCredits * 1000),
    maxAchievableSgpa: maxPoints / (totalCredits * 1000),
    effort: chosen.effort,
    assignments: chosen.assignments,
    approximate: rules.mode === "relative",
  };
}
