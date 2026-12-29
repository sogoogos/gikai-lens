import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  POPULATION_FILE,
  POPULATION_SOURCE,
  PopulationFile,
  parsePopulationTable,
  populationFrom,
} from "../src/sources/stat-population.ts";
import type { Cell } from "../src/util/xlsx.ts";

// 第1表の形の、架空の数の表。総人口（計・男・女）、日本人人口（計・男・女）の順に並ぶ
const AS_OF = "2025-10-01";
const row = (label: string, total: number, women: number): Cell[] => [
  null,
  2025001010,
  "2025年10月1日現在",
  label,
  total + 5,
  total - women + 2,
  women + 3,
  total,
  total - women,
  women,
];
const table = (base = 1_000_000) => {
  const ages = Array.from({ length: 101 }, (_, i) =>
    row(i === 100 ? "100歳以上" : `${i}歳`, base + i, base / 2),
  );
  const total = ages.reduce((n, r) => n + Number(r[7]), 0);
  return [
    [null, "表題：", "年齢 (各歳) 、男女別基準人口"],
    [
      null,
      null,
      null,
      null,
      "総人口",
      "総人口",
      "総人口",
      "日本人人口",
      "日本人人口",
      "日本人人口",
    ],
    [null, null, null, null, "男女計", "男", "女", "男女計", "男", "女"],
    row("総数", total, (base / 2) * 101),
    ...ages,
    [null, "注) 架空の注"],
  ] as Cell[][];
};
const parse = (rows: Cell[][]) => parsePopulationTable([{ name: "第１表", rows }], AS_OF);

describe("人口推計の第1表（決定事項61）", () => {
  it("日本人人口の男女計と女の列を、0歳から100歳以上まで読む", () => {
    const ages = parse(table());
    expect(ages).toHaveLength(101);
    expect(ages[0]).toEqual({ age: 0, total: 1_000_000, women: 500_000 });
    expect(ages[100]).toEqual({ age: 100, total: 1_000_100, women: 500_000 });
  });

  it("時点・行の並び・合計・見出しが違えば止める", () => {
    expect(() => parsePopulationTable([{ name: "x", rows: table() }], "2024-10-01")).toThrow(
      "現在の表でない",
    );
    const missing = table();
    missing.splice(20, 1);
    expect(() => parse(missing)).toThrow("行の並び");
    const wrong = table();
    (wrong[10] as Cell[])[7] = 999;
    expect(() => parse(wrong)).toThrow("男女の計");
    // 千人単位の表（計は合っている）
    expect(() => parse(table(1000))).toThrow("単位を確かめる");
    const noHead = table();
    noHead.splice(1, 1);
    expect(() => parse(noHead)).toThrow("人口推計");
  });

  it("置いてある表（data/reference/population.json）は、形式どおりで、いまの設定の表である", () => {
    const file = PopulationFile.parse(
      JSON.parse(readFileSync(join(import.meta.dirname, "../../..", POPULATION_FILE), "utf8")),
    );
    expect(file.asOf).toBe(POPULATION_SOURCE.asOf);
    // 出典の表の「総数」（日本人人口の男女計・女）
    expect(file.ages.reduce((n, a) => n + a.total, 0)).toBe(119_132_472);
    expect(file.ages.reduce((n, a) => n + a.women, 0)).toBe(61_304_728);
    const { population, source } = populationFrom(file);
    expect(population.sourceId).toBe(source.id);
  });
});
