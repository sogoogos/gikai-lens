import { describe, expect, it } from "vitest";
import { filterHaystack, normalizeForFilter } from "../src/lib/text-filter.ts";

describe("normalizeForFilter（一覧の絞り込みの照合用）", () => {
  const row = filterHaystack("架空 一郎", "かくう いちろう", "甲", "架空県第1区");
  it.each([
    ["かくう いちろう", true],
    ["かくういちろう", true], // 空白なし
    ["カクウ", true], // カタカナ
    ["ｶｸｳ", true], // 半角カナ
    ["架空県第１区", true], // 全角数字
    ["甲", true],
    ["乙", false],
  ])("%s → %s", (q, hit) => {
    expect(row.includes(normalizeForFilter(q))).toBe(hit);
  });
});

describe("filterHaystack（照合先の文字列）", () => {
  it("項目の境目をまたいでは当たらない（読み「…ひろ」＋会派「みらい」が「ひろみ」に当たらない）", () => {
    const row = filterHaystack("見本 浩", "みほん ひろ", "みらい");
    const hit = (q: string) => row.includes(normalizeForFilter(q));
    expect(hit("みほんひろ")).toBe(true);
    expect(hit("みらい")).toBe(true);
    expect(hit("ひろみ")).toBe(false);
  });
});
