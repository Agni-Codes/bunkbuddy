import { inRange, snapInteger } from "./numbers";

export interface AttendanceInput {
  attended: number;
  held: number;
  required: number;
  remainingPlanned?: number;
}

export function attendance({
  attended,
  held,
  required,
  remainingPlanned,
}: AttendanceInput) {
  for (const count of [attended, held, remainingPlanned ?? 0]) {
    inRange(count, 0, Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(count))
      throw new RangeError("Class counts must be integers");
  }
  inRange(attended, 0, held);
  inRange(required, Number.MIN_VALUE, 1);
  return {
    percentage: held === 0 ? null : attended / held,
    safeLeaves:
      held === 0
        ? null
        : Math.max(
            0,
            Math.floor(snapInteger((attended - required * held) / required)),
          ),
    classesToAttend:
      required === 1
        ? attended === held
          ? 0
          : null
        : Math.max(
            0,
            Math.ceil(
              snapInteger((required * held - attended) / (1 - required)),
            ),
          ),
    semesterBudget:
      remainingPlanned === undefined
        ? null
        : Math.floor(
            snapInteger(
              attended +
                remainingPlanned -
                required * (held + remainingPlanned),
            ),
          ),
  };
}
