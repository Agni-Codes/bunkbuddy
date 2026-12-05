export type Rounding = "none" | "up" | "nearest";

export function inRange(value: number, min: number, max: number): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`Expected a finite number between ${min} and ${max}`);
  }
}

// Remove arithmetic noise only when a result is within a few ULPs of an integer.
export function snapInteger(value: number): number {
  const nearest = Math.round(value);
  return Math.abs(value - nearest) <=
    Number.EPSILON * Math.max(1, Math.abs(value)) * 8
    ? nearest
    : value;
}

export function round(
  value: number,
  mode: Rounding = "none",
  places = 0,
): number {
  inRange(value, -Number.MAX_VALUE, Number.MAX_VALUE);
  inRange(places, 0, 10);
  if (!Number.isInteger(places))
    throw new RangeError("Decimal places must be an integer");
  const factor = 10 ** places;
  switch (mode) {
    case "none":
      return value;
    case "up":
      return Math.ceil(snapInteger(value * factor)) / factor;
    case "nearest":
      return Math.round(snapInteger(value * factor * 2) / 2) / factor;
    default:
      throw new RangeError("Unknown rounding mode");
  }
}
