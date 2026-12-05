# Calculation engine

Pure TypeScript exports from `@bunkbuddy/core`. All inputs are supplied by callers.

- `attendance` takes integer class counts and a required fraction in `(0, 1]`. Percentages are fractions. No classes produces `null`; impossible recovery at a 100% requirement also produces `null`. Semester budget can be negative. Class calculations use the unrounded requirement.
- `round` supports `none`, `up`, and `nearest` with configurable decimal places. Nearest ties round toward positive infinity, matching JavaScript. Callers choose the institution's rounding policy.
- `marksDistribution` takes components whose weights total 100. Each contribution is `score / maxMarks * weightPercent`. A null score is pending and contributes to available marks. Returned values are percentage points.
- `gradeForPercent` takes a descending scale ending at a zero-point, zero-percent fail band. Total marks use the supplied rounding policy. External pass rules use the raw external percentage when supplied.
- `sgpa` and `cgpa` consume final grade points and credits. Zero-credit totals return null. Mean-of-SGPA excludes semesters with no graded credits. Repeats and backlogs must be resolved by the caller using confirmed university rules.
- `gradeOptions` computes minimum external marks on the configured `markStep` grid, including total and external pass rules. Published external scores are fixed and have zero remaining effort. Non-external contributions must be finalized before planning. A pending internal score must remain pending in marks tracking until finalized.
- `planSgpa` minimizes the sum of external marks divided by their maxima. It uses integer credit-point states, supports up to ten subjects, credits to one decimal place, and grade points to two decimal places. Impossible targets return a maximum-SGPA assignment. Relative grading returns `approximate: true`.

`toughEffortFraction` is required. A feasible plan is tough when its mean required external fraction across pending exams meets that threshold. The spec does not define this threshold. The example config uses 0.8 as an owner-reviewable placeholder. Subjects with completed externals do not enter that average.

The institution example in `packages/shared/institution.example.json` retains the original build-spec placeholders for M1 compatibility. The initial academic configuration is `packages/shared/institution.initial.json`, which records the user's December 5, 2026 evaluation rules and `officiallyVerified: false`. Load that configuration explicitly when calling the academic functions. It supplies course assessment definitions, grade boundaries, MOOC credits, SEGC-V credits, and credit-weighted CGPA. Official regulations have not been independently verified.

## Initial academic rules

| Course        | CIE-I contribution | MSE contribution | CIE-II contribution | ESE contribution |
| ------------- | ------------------ | ---------------- | ------------------- | ---------------- |
| Theory        | raw / 80 × 16      | raw / 80 × 16    | raw / 40 × 8        | raw / 60 × 60    |
| Practical/Lab | raw / 120 × 24     | raw / 120 × 24   | raw / 60 × 12       | raw / 40 × 40    |

`calculateAssessment(definition, marks, grading)` applies these definitions through M1's weighted component engine. Marks use the configured component ids `cie1`, `mse`, `cie2`, and `ese`. Absent, undefined, or null marks stay pending. Published zeros remain zeros. Final total and grade are null until all assessments are published. Invalid marks, unknown ids, duplicate definitions, and weights that do not total 100 are rejected. Outputs preserve the earned/lost/available distribution and flag provisional definitions.

The configured grade lower bounds are 90/O/10, 80/A+/9, 70/A/8, 60/B+/7, 50/B/6, 40/C/5, 35/P/4, and 0/F/0. Fractional totals use continuous lower bounds, so 89.9 remains A+ with rounding off. The grade scale remains editable. Rounding is applied once to the final sum, without rounding individual components. `none` is the initial precision-preserving setting because the university's rounding policy is unconfirmed. `up` and `nearest` remain available.

Grades from these functions apply the supplied boundaries only and return `additionalPassRulesVerified: false`. No separate external-exam pass minimum has been supplied. The initial configuration records that as null. These grades cannot establish official exam eligibility or pass status. The existing M1 grading and planner APIs still accept explicitly configured pass rules.

`calculateMooc(certificatePercent, { score, maxMarks }, grading)` normalizes university ESE marks to a percentage, then takes the higher of the certificate percentage and `0.2 × certificatePercent + 0.8 × esePercent`. Its fourth argument accepts editable certificate/ESE weights and the certificate-only selection toggle. The optional default preserves the initial 20/80 higher-of policy for existing callers. The initial MOOC credit value is 2. ESE's raw maximum must be supplied by the caller because it was not specified for MOOC. Both inputs must be published for a final result. Rounding follows selection of the higher raw score.

SEGC-V has 1 credit, `provisional: true`, and null components. Calling `calculateAssessment` before supplying a revised component definition raises a configuration error. A caller can supply provisional replacement components with maxima and weights totaling 100. The cancelled MSE/ESE arrangement is absent from its initial configuration.

Use M1's `sgpa` for credit-weighted semester grades and `cgpa` with the initial `credit_weighted` mode for cumulative grades. Pending course grades require an incomplete-result indication at the calling layer. Do not convert them into failed grades or publish a final GPA until all required grades are available.

TODO(owner) Confirm official regulations, rounding, additional pass/eligibility rules, MOOC ESE raw maximum, revised SEGC-V assessments, attendance requirements, credits for other courses, and repeats/backlogs. A course's `provisional: false` means its supplied assessment formula is fully configured. The configuration's provenance still marks it as user-provided and unofficially verified.

CI typechecks the package and enforces 100% line coverage. Tests include the spec vectors and a seeded exhaustive marks search checking DP optimality and impossible targets.
