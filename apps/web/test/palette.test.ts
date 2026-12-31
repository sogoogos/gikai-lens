import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ColorToken } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { labelColor, PALETTE, VACANT_LINE } from "../src/lib/palette.ts";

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
/** 色の見え方が違う人の見え方の近似（Machado ら 2009。1型・2型・3型） */
const SIMULATE = [
  [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
] as const;
const lab = (c: Rgb): Rgb => {
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * c[0] + 0.3576 * c[1] + 0.1805 * c[2]) / 0.95047);
  const y = f(luminance(c));
  const z = f((0.0193 * c[0] + 0.1192 * c[1] + 0.9505 * c[2]) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
/** 色の差（CIE76）。ふつうの見え方・1型・2型・3型のうち、いちばん小さいもの */
const difference = (a: string, b: string) =>
  Math.min(
    ...SIMULATE.map((m) => {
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
/**
 * 色を決めたとき（2026-12-16）の議席図の会派の並び（議員の多い順）。データからは読まない：
 * 並びは議員の異動で変わり、そのたびに色を付け直すことはしないため（決定事項38）
 */
const SEATING: Record<string, ColorToken[]> = {
  衆議院: ["c1", "c2", "c3", "c4", "c5", "c6", "neutral", "c7", "c8"],
  参議院: [
    ...(["c1", "c2", "c3", "c4", "c5", "c6", "c7", "neutral", "c8"] as const),
    ...(["c11", "c10", "c12", "c9"] as const),
  ],
};
const NEIGHBOURS = Object.entries(SEATING).flatMap(([house, order]) =>
  order.slice(1).map((b, i) => [house, order[i], b] as [string, ColorToken, ColorToken]),
);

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

  it("縁（欠員の席の縁も）は、白・薄い灰色・薄い緑の背景との明るさの比が 3:1 以上", () => {
    for (const line of [...tokens.map((t) => PALETTE[t].line), VACANT_LINE])
      for (const bg of ["#ffffff", "#f7f8fa", "#e7f2ee"])
        expect(contrast(line, bg), `${line} と ${bg}`).toBeGreaterThanOrEqual(3);
  });

  it("決めたときの議席図の並びで、となりの会派は明るさの比が 1.4 以上で、色の差も大きい", () => {
    for (const [house, a, b] of NEIGHBOURS) {
      const name = `${house} ${a}×${b}`;
      expect(contrast(PALETTE[a].fill, PALETTE[b].fill), name).toBeGreaterThanOrEqual(1.4);
      expect(difference(PALETTE[a].fill, PALETTE[b].fill), name).toBeGreaterThanOrEqual(20);
    }
  });

  it("並びが変わっても見分けられるように、どの2色も、色の見え方が違っても同じ色に見えない", () => {
    tokens.forEach((a, i) => {
      for (const b of tokens.slice(i + 1))
        expect(difference(PALETTE[a].fill, PALETTE[b].fill), `${a}×${b}`).toBeGreaterThanOrEqual(
          10,
        );
    });
  });

  it("色の上に書く党派の名前が読める（4.5:1 以上）", () => {
    for (const t of tokens)
      expect(contrast(labelColor(t), PALETTE[t].fill), t).toBeGreaterThanOrEqual(4.5);
  });

  it("どの色も、欠員の席の白・非該当の席の薄い灰色と見分けられる", () => {
    for (const t of tokens) {
      expect(contrast(PALETTE[t].fill, "#ffffff"), t).toBeGreaterThanOrEqual(1.4);
      expect(difference(PALETTE[t].fill, "#ffffff"), t).toBeGreaterThanOrEqual(18);
      expect(difference(PALETTE[t].fill, "#eef1f5"), t).toBeGreaterThanOrEqual(13);
    }
  });
});
