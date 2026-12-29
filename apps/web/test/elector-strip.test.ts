import { describe, expect, it } from "vitest";
import { electorStrip, STRIP } from "../src/lib/elector-strip.ts";

describe("有権者の数の図（決定事項62）", () => {
  it("この選挙区以外の区を1つずつ点にし、同じ場所に重ねない", () => {
    const values = [300_000, 300_100, 300_200, 450_000, 219_000];
    const s = electorStrip(values, 1);
    expect(s.dots).toHaveLength(4);
    const at = [...s.dots, s.own].map((d) => `${d.x},${d.y}`);
    expect(new Set(at).size).toBe(5);
    expect(s.ticks.map((t) => t.label)).toEqual(["20万人", "30万人", "40万人", "50万人"]);
  });

  it("端の区でも、点と字が図からはみ出さない。目盛りは6本まで", () => {
    const values = [305_750, 600_000, 970_779];
    for (const own of [0, 2]) {
      const s = electorStrip(values, own);
      expect(s.labelX).toBeGreaterThanOrEqual(34);
      expect(s.labelX).toBeLessThanOrEqual(STRIP.width - 34);
      expect(s.ticks.length).toBeLessThanOrEqual(6);
      // スマホの字の大きさ（13）の「100万人」（幅およそ50）が、枠に収まる
      for (const t of s.ticks) {
        expect(t.labelX).toBeGreaterThanOrEqual(26);
        expect(t.labelX).toBeLessThanOrEqual(STRIP.width - 26);
      }
      for (const d of [...s.dots, s.own]) {
        expect(d.x).toBeGreaterThan(0);
        expect(d.x).toBeLessThan(STRIP.width);
        expect(d.y).toBeLessThan(s.axisY);
      }
    }
  });
});
