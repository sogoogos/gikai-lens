import type { Population } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { ageBands, compareAges } from "../src/population.ts";

// 架空の人口：どの年齢も男女計10人・女性6人
const population: Population = {
  asOf: "2025-10-01",
  sourceId: "src-x",
  ages: Array.from({ length: 101 }, (_, age) => ({ age, total: 10, women: 6 })),
};
const REF = "2026-12-01";

describe("国会議員と人口の年代（決定事項61）", () => {
  it("立候補できる年齢から始まる年代に分ける", () => {
    expect(ageBands(25)[0]).toEqual({ from: 25, to: 29 });
    expect(ageBands(30).map((b) => b.from)).toEqual([30, 40, 50, 60, 70, 80]);
    expect(ageBands(30).at(-1)).toEqual({ from: 80, to: null });
  });

  it("年代ごとの人数の合計・データなし・年代が決まらない人を足すと、議員の数になる", () => {
    const births = [
      "2001-12-01", // 25歳になった日
      "1997-01-01", // 29歳
      "1996-12-01", // 30歳になった日
      "1996-12-02", // 29歳（翌日に30歳）
      "1966", // 59〜60歳：年代が決まらない
      "1965", // 60〜61歳：60代
      "1940-05", // 86歳
      null,
    ];
    const r = compareAges(births, REF, population, 25);
    const count = (from: number) => r.bands.find((b) => b.from === from)?.members;
    expect([count(25), count(30), count(50), count(60), count(80)]).toEqual([3, 1, 0, 1, 1]);
    expect([r.noBirth, r.ambiguous]).toEqual([1, 1]);
    expect(r.known + r.noBirth + r.ambiguous).toBe(births.length);
    expect(r.bands.reduce((n, b) => n + b.members, 0)).toBe(r.known);
  });

  it("人口は、立候補できる年齢の人だけを数え、100歳以上も入れる", () => {
    const r = compareAges([], REF, population, 30);
    expect(r.populationTotal).toBe(710);
    expect(r.populationWomen).toBe(426);
    expect(r.bands.at(-1)?.population).toBe(210);
    expect(r.bands.reduce((n, b) => n + b.population, 0)).toBe(r.populationTotal);
  });
});
