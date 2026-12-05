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

The institution example in `packages/shared/institution.example.json` contains placeholder regulations from the build spec. Confirm attendance requirements, assessment weights, pass rules, scale, rounding, CGPA mode, credit treatment and the tough threshold before using them as university regulations.

CI typechecks the package and enforces 100% line coverage. Tests include the spec vectors and a seeded exhaustive marks search checking DP optimality and impossible targets.
