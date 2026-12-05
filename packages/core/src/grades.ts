import { inRange, round, type Rounding } from "./numbers";

export interface GradeBand {
  grade: string;
  minPercent: number;
  points: number;
}
export interface GradingRules {
  mode: "absolute" | "relative";
  scale: readonly GradeBand[];
  passRules: { minExternalPercent: number; minTotalPercent: number };
  rounding: Rounding;
}
export interface Component {
  maxMarks: number;
  weightPercent: number;
  score: number | null;
}
export interface CreditResult {
  credits: number;
  points: number;
}

export function validateGrading(rules: GradingRules): void {
  inRange(rules.passRules.minExternalPercent, 0, 100);
  inRange(rules.passRules.minTotalPercent, 0, 100);
  round(0, rules.rounding);
  const names = new Set<string>();
  let previousMin = 101;
  let previousPoints = 11;
  for (const band of rules.scale) {
    inRange(band.minPercent, 0, 100);
    inRange(band.points, 0, 10);
    if (
      !band.grade ||
      names.has(band.grade) ||
      band.minPercent >= previousMin ||
      band.points >= previousPoints
    ) {
      throw new RangeError(
        "Grade scale must have unique names and strictly descending boundaries and points",
      );
    }
    names.add(band.grade);
    previousMin = band.minPercent;
    previousPoints = band.points;
  }
  if (previousMin !== 0 || previousPoints !== 0)
    throw new RangeError(
      "Grade scale must end in a zero-point band starting at zero",
    );
}

export function gradeForPercent(
  totalPercent: number,
  rules: GradingRules,
  externalPercent?: number,
): GradeBand {
  validateGrading(rules);
  inRange(totalPercent, 0, 100);
  if (externalPercent !== undefined) inRange(externalPercent, 0, 100);
  const rounded = round(totalPercent, rules.rounding);
  if (
    rounded < rules.passRules.minTotalPercent ||
    (externalPercent !== undefined &&
      externalPercent < rules.passRules.minExternalPercent)
  ) {
    return rules.scale[rules.scale.length - 1];
  }
  return rules.scale.find((band) => rounded >= band.minPercent)!;
}

export function marksDistribution(components: readonly Component[]) {
  let earned = 0;
  let lost = 0;
  let available = 0;
  let totalWeight = 0;
  for (const component of components) {
    inRange(component.maxMarks, Number.MIN_VALUE, Number.MAX_VALUE);
    inRange(component.weightPercent, 0, 100);
    totalWeight += component.weightPercent;
    if (component.score === null) {
      available += component.weightPercent;
    } else {
      inRange(component.score, 0, component.maxMarks);
      const contribution =
        (component.score / component.maxMarks) * component.weightPercent;
      earned += contribution;
      lost += component.weightPercent - contribution;
    }
  }
  if (Math.abs(totalWeight - 100) > 1e-8)
    throw new RangeError("Component weights must total 100 percent");
  return { earned, lost, available };
}

export function sgpa(results: readonly CreditResult[]): number | null {
  let credits = 0;
  let creditPoints = 0;
  for (const result of results) {
    inRange(result.credits, 0, Number.MAX_SAFE_INTEGER);
    inRange(result.points, 0, 10);
    credits += result.credits;
    creditPoints += result.credits * result.points;
  }
  return credits === 0 ? null : creditPoints / credits;
}

export function cgpa(
  semesters: readonly (readonly CreditResult[])[],
  mode: "credit_weighted" | "mean_of_sgpa" = "credit_weighted",
): number | null {
  if (mode === "credit_weighted") return sgpa(semesters.flat());
  if (mode !== "mean_of_sgpa") throw new RangeError("Unknown CGPA mode");
  const values = semesters.map(sgpa).filter((value) => value !== null);
  return values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}
