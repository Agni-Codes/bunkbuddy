// Fixed English presentation only; academic calculation/rounding stays in core.
// Avoid loading ICU locale data synchronously during initial module evaluation.
export function displayNumber(
  value: number,
  digits: number,
  percentage = false,
): string {
  const suffix = percentage ? "%" : "";
  if (Number.isNaN(value)) return "NaN" + suffix;
  const sign = value < 0 || Object.is(value, -0) ? "-" : "";
  if (!Number.isFinite(value)) return sign + "∞" + suffix;
  const [mantissa, exponent = "0"] = Math.abs(value).toString().split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const coefficient = BigInt(whole + fraction);
  const shift =
    Number(exponent) - fraction.length + digits + (percentage ? 2 : 0);
  const factor = 10n ** BigInt(Math.abs(shift));
  // Intl's default halfExpand rounding, using decimal digits rather than float multiplication.
  const rounded =
    shift >= 0 ? coefficient * factor : (coefficient + factor / 2n) / factor;
  const text = rounded.toString().padStart(digits + 1, "0");
  const integer = (digits ? text.slice(0, -digits) : text).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ",",
  );
  const decimal = digits ? text.slice(-digits).replace(/0+$/, "") : "";
  return sign + integer + (decimal ? "." + decimal : "") + suffix;
}
export const percent = {
  format: (value: number) => displayNumber(value, 1, true),
};
export const number = { format: (value: number) => displayNumber(value, 2) };
