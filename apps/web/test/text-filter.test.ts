import { describe, expect, it } from "vitest";
import { normalizeForFilter } from "../src/lib/text-filter.ts";

describe("normalizeForFilter（一覧の絞り込みの照合用）", () => {
  const row = normalizeForFilter("架空 一郎 かくう いちろう 甲 架空県第1区");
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
