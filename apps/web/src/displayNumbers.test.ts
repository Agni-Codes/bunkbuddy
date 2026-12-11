import { expect, test } from "vitest";
import { number, percent } from "./displayNumbers";
test("fixed English displays match Intl at decimal, grouping and sign boundaries", () => {
  const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
  const percentage = new Intl.NumberFormat("en", {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const cases = [
    0,
    -0,
    NaN,
    Infinity,
    -Infinity,
    Number.MIN_VALUE,
    Number.MAX_VALUE,
    0.796,
    0.99995,
    1.005,
    1.015,
    9.995,
    -1.005,
    1234.567,
    1e-7,
    -1e-7,
    1e21,
    Number.MAX_SAFE_INTEGER,
    99.995,
    0.0005,
    -0.0005,
    1.2345678901234567e30,
  ];
  for (const value of cases) {
    expect(number.format(value), String(value)).toBe(decimal.format(value));
    expect(percent.format(value), String(value)).toBe(percentage.format(value));
  }
});
test("display formatting matches Intl across reproducible finite magnitudes", () => {
  const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
  const percentage = new Intl.NumberFormat("en", {
    style: "percent",
    maximumFractionDigits: 1,
  });
  let seed = 739;
  for (let i = 0; i < 2000; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const value = ((seed / 0xffffffff) * 2 - 1) * 10 ** ((i % 45) - 22);
    expect(number.format(value), String(value)).toBe(decimal.format(value));
    expect(percent.format(value), String(value)).toBe(percentage.format(value));
  }
});
