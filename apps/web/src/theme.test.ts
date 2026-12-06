import { expect, test } from "vitest";
import { readFile } from "node:fs/promises";

function luminance(hex: string) {
  const channels = hex
    .match(/[0-9a-f]{2}/gi)!
    .map((pair) => parseInt(pair, 16) / 255);
  const linear = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

test("theme text tokens meet AA contrast on surfaces and accent fills", async () => {
  const css = await readFile(new URL("./styles.css", import.meta.url), "utf8");
  const light = css.split(':root[data-theme="dark"]')[0];
  const dark = css.split(':root[data-theme="dark"]')[1].split("}")[0];
  const tokens = (text: string) =>
    Object.fromEntries(
      [...text.matchAll(/--([\w-]+):\s*(#[\da-f]{6})/gi)].map(
        ([, name, value]) => [name, value],
      ),
    );
  const initial = tokens(light);
  for (const theme of [initial, { ...initial, ...tokens(dark) }]) {
    const pairs = ["paper", "card", "card-2"].flatMap((surface) => [
      ["ink", surface],
      ["muted", surface],
    ]);
    pairs.push(
      ["on-accent", "accent"],
      ["accent", "accent-soft"],
      ["muted", "sidebar"],
      ["positive", "positive-bg"],
      ["risk", "risk-bg"],
      ["caution", "caution-bg"],
    );
    for (const [text, background] of pairs) {
      const values = [
        luminance(theme[text]),
        luminance(theme[background]),
      ].sort((a, b) => a - b);
      expect(
        (values[1] + 0.05) / (values[0] + 0.05),
        `${text} on ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
});
