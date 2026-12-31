import { describe, expect, it } from "vitest";
import { lensCloud } from "../src/lib/word-cloud.ts";

const words = Array.from({ length: 30 }, (_, i) => ({
  word: ["架空税", "見本の道路計画", "NHQ", "サンプル"][i % 4] ?? "",
  speeches: 600 - i * 15,
}));

describe("言葉をレンズの中に並べる", () => {
  const d = 400;
  const placed = lensCloud(words, { diameter: d, min: 11, max: 50, gap: 3 });
  const boxes = placed.map((p) => {
    const long = [...p.item.word].length * p.size * (/[A-Z]/.test(p.item.word) ? 0.84 : 1);
    const [w, h] = p.vertical ? [p.size, long] : [long, p.size];
    return { l: p.x - w / 2, r: p.x + w / 2, t: p.y - h / 2, b: p.y + h / 2 };
  });

  it("全部の言葉が、円の中に、重ならずに入る", () => {
    expect(placed.map((p) => p.item)).toEqual(words);
    for (const [i, a] of boxes.entries()) {
      for (const x of [a.l, a.r])
        for (const y of [a.t, a.b]) expect(Math.hypot(x - d / 2, y - d / 2)).toBeLessThan(d / 2);
      for (const b of boxes.slice(i + 1))
        expect(a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t).toBe(false);
    }
  });

  it("発言の多い言葉ほど大きく、下限より小さくしない。何度作っても同じ並びになる", () => {
    const sizes = placed.map((p) => p.size);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(11);
    expect(lensCloud(words, { diameter: d, min: 11, max: 50, gap: 3 })).toEqual(placed);
  });

  it("入りきらないときは、発言の少ない言葉から載せない", () => {
    const few = lensCloud(words, { diameter: 120, min: 11, max: 20, gap: 3 }).map((p) => p.item);
    expect(few.length).toBeGreaterThan(0);
    expect(few.length).toBeLessThan(words.length);
    expect(few).toEqual(words.slice(0, few.length));
  });
});
