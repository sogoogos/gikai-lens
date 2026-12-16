import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ColorToken } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { PALETTE, VACANT_LINE } from "../src/lib/palette.ts";

const css = readFileSync(join(import.meta.dirname, "../src/styles/global.css"), "utf8");

type Rgb = [number, number, number];
const linear = (hex: string): Rgb =>
  [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** 明るさの比（WCAG のコントラスト比） */
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(linear(a)), luminance(linear(b))].sort((p, q) => q - p) as [
    number,
    number,
  ];
  return (x + 0.05) / (y + 0.05);
};
/** 色の見え方が違う人の見え方の近似（Machado ら 2009。1型と2型） */
const SIMULATE = {
  normal: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
} as const;
const lab = (c: Rgb): Rgb => {
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * c[0] + 0.3576 * c[1] + 0.1805 * c[2]) / 0.95047);
  const y = f(luminance(c));
  const z = f((0.0193 * c[0] + 0.1192 * c[1] + 0.9505 * c[2]) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
/** 色の差（CIE76）。ふつうの見え方・1型・2型のうち、いちばん小さいもの */
const difference = (a: string, b: string) =>
  Math.min(
    ...Object.values(SIMULATE).map((m) => {
      const see = (hex: string) => {
        const v = linear(hex);
        return lab(
          m.map((r) => Math.min(1, Math.max(0, r[0] * v[0] + r[1] * v[1] + r[2] * v[2]))) as Rgb,
        );
      };
      const [p, q] = [see(a), see(b)];
      return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    }),
  );

const tokens = ColorToken.options;
/** となりに並ぶ組（会派は議員の多い順に c1 から割り当てる。無所属は、衆議院・参議院で並ぶ位置が違う） */
const NEIGHBOURS = [
  ...Array.from({ length: 11 }, (_, i) => [`c${i + 1}`, `c${i + 2}`]),
  ["c6", "neutral"],
  ["neutral", "c7"],
  ["neutral", "c8"],
] as [ColorToken, ColorToken][];

describe("会派・党派の色（決定事項38）", () => {
  it("どの色トークンにも色があり、global.css と同じ値", () => {
    expect(Object.keys(PALETTE).sort()).toEqual([...tokens].sort());
    for (const t of tokens) {
      expect(css, t).toContain(`--${t}: ${PALETTE[t].fill};`);
      expect(css, t).toContain(`--${t}-line: ${PALETTE[t].line};`);
      expect(css, t).toContain(
        `.fill-${t} {\n  fill: var(--${t});\n  --line: var(--${t}-line);\n}`,
      );
      expect(css, t).toContain(
        `.bg-${t} {\n  background: var(--${t});\n  border-color: var(--${t}-line);\n}`,
      );
    }
    expect(css).toContain(`--vacant-line: ${VACANT_LINE};`);
  });

  it("縁は、白い背景・薄い灰色の背景・薄い緑の背景との明るさの比が 3:1 以上", () => {
    for (const line of [...tokens.map((t) => PALETTE[t].line), VACANT_LINE])
      for (const bg of ["#ffffff", "#f7f8fa", "#e7f2ee"])
        if (!(line === VACANT_LINE && bg === "#e7f2ee"))
          expect(contrast(line, bg), `${line} と ${bg}`).toBeGreaterThanOrEqual(3);
  });

  it("となりに並ぶ会派は、明るさの比が 1.4 以上で、色の見え方が違っても差がある", () => {
    for (const [a, b] of NEIGHBOURS) {
      expect(contrast(PALETTE[a].fill, PALETTE[b].fill), `${a}×${b}`).toBeGreaterThanOrEqual(1.4);
      expect(difference(PALETTE[a].fill, PALETTE[b].fill), `${a}×${b}`).toBeGreaterThanOrEqual(20);
    }
  });

  it("どの2色も、色の見え方が違っても同じ色に見えない", () => {
    tokens.forEach((a, i) => {
      for (const b of tokens.slice(i + 1))
        expect(difference(PALETTE[a].fill, PALETTE[b].fill), `${a}×${b}`).toBeGreaterThanOrEqual(
          10,
        );
    });
  });
});
