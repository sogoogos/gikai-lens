import { describe, expect, it } from "vitest";
import { FIELD_COLOR } from "../src/lib/word-fields.ts";

/** 色覚の違いの再現（Machado ほか 2009、程度 1.0）。線形の RGB に掛ける */
const VISION: Record<string, number[] | null> = {
  一般: null,
  "1型": [
    0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998,
  ],
  "2型": [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  "3型": [
    1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039,
  ],
};
type Rgb = [number, number, number];
const linear = (hex: string) =>
  [1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
const seen = (m: number[] | null | undefined, c: Rgb) =>
  m
    ? ([0, 3, 6].map((r) =>
        Math.min(
          1,
          Math.max(
            0,
            c.reduce((n, v, i) => n + v * (m[r + i] ?? 0), 0),
          ),
        ),
      ) as Rgb)
    : c;
/** OKLab（差は 100 倍して比べる） */
const lab = ([r, g, b]: Rgb) => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const colors = Object.entries(FIELD_COLOR);

describe("国会で出た言葉の、分野の色", () => {
  it("白い地に字で書いて読める（4.5:1 以上）", () => {
    for (const [f, hex] of colors) {
      const [r, g, b] = linear(hex);
      expect(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05), f).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(Object.keys(VISION))("%s の色覚で、どの2色も見分けられる（差が 10 以上）", (type) => {
    const at = colors.map(([f, hex]) => [f, lab(seen(VISION[type], linear(hex)))] as const);
    for (const [i, [a, p]] of at.entries())
      for (const [b, q] of at.slice(i + 1))
        expect(
          100 * Math.hypot(...p.map((v, k) => v - (q[k] ?? 0))),
          `${a} と ${b}`,
        ).toBeGreaterThanOrEqual(10);
  });
});
