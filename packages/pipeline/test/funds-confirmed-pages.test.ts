import { describe, expect, it } from "vitest";
import {
  applyConfirmedPages,
  CONFIRMED_PAGES,
  type ConfirmedPages,
} from "../src/funds/confirmed-pages.ts";
import type { GridResult } from "../src/funds/grid.ts";

const pdfUrl = "https://example.lg.jp/a.pdf";
// 2〜4ページが手書きで訂正した書類、7〜12ページが訂正前の書類
const sha256 = "a".repeat(64);
const file = { pdfUrl, pages: 14, sha256 };
const entry: ConfirmedPages = { ...file, summary: 2, expenditure: 4, unused: [7, 12] };
const grid = (over: Partial<GridResult> = {}): GridResult => ({
  summary: 2,
  expenditure: 4,
  duplicates: [7, 12],
  crossed: [],
  income: [3],
  bands: [],
  refused: [],
  conflicts: [],
  ...over,
});
const left = (g: GridResult, report = file) => applyConfirmedPages(g, report, [entry]).duplicates;

describe("総括表が2組ある報告書の、運営者が決めたページ（決定事項85）", () => {
  it("登録のとおりなら、訂正前の総括表を使わないものとして除く", () => {
    expect(left(grid())).toEqual([]);
    // 解像度によって、訂正前の総括表の一部だけが見つかったとき
    expect(left(grid({ duplicates: [7] }))).toEqual([]);
  });

  it("見分けた結果が登録と違えば、これまでどおり止まる", () => {
    for (const over of [
      { summary: 3 },
      { expenditure: 5 },
      { expenditure: 0 },
      { duplicates: [7, 9, 12] },
      // 訂正前の書類の収入のページが混ざっている
      { income: [3, 8] },
    ])
      expect(left(grid(over)), JSON.stringify(over)).not.toEqual([]);
  });

  it("訂正した書類の総括表を見分けられず、訂正前の書類だけが見つかったときも止まる", () => {
    // ほかの総括表が見つかっていない（duplicates が空）ので、そのままでは訂正前の金額を読んでしまう
    expect(left(grid({ summary: 7, expenditure: 12, duplicates: [], income: [] }))).toEqual([2, 4]);
    expect(left(grid({ expenditure: 12, duplicates: [] }))).toEqual([4, 7]);
    expect(left(grid({ summary: 7, expenditure: 0, duplicates: [], income: [] }))).toEqual([
      2, 4, 12,
    ]);
    expect(left(grid({ duplicates: [], income: [3, 8] }))).toEqual([7, 12]);
  });

  it("まだ見つかっていない総括表があるだけなら、解像度を変えて見分け直せるように、そのまま返す", () => {
    expect(left(grid({ expenditure: 0, duplicates: [] }))).toEqual([]);
    expect(left(grid({ expenditure: 0, duplicates: [7] }))).toEqual([7]);
  });

  it("訂正した書類が収支の総括表だけなら、ほかのページは訂正前の書類のものを使う", () => {
    const only: ConfirmedPages = { ...entry, summary: 2, expenditure: 12, unused: [4] };
    const found = grid({ expenditure: 12, duplicates: [4], income: [5, 6, 7] });
    const r = applyConfirmedPages(found, file, [only]);
    expect(r).toEqual({ ...found, duplicates: [] });
  });

  it("収入の項目をうしろの書類から使う登録では、訂正した書類に収入のページが見つかったら止まる", () => {
    const withIncome: ConfirmedPages = {
      ...entry,
      income: [{ page: 8, section: 6, total: 7_962 }],
    };
    const r = (g: GridResult) => applyConfirmedPages(g, file, [withIncome]);
    expect(r(grid({ income: [] }))).toMatchObject({ duplicates: [] });
    expect(r(grid({ income: [] })).stop).toBeUndefined();
    expect(r(grid({ income: [3] })).stop).toContain("収入の項目のページがある（3）");
  });

  it("登録のない報告書と、中身の変わった（差し替えられた）報告書には使わない", () => {
    expect(left(grid(), { ...file, pdfUrl: "https://example.lg.jp/b.pdf" })).toEqual([7, 12]);
    expect(left(grid(), { ...file, sha256: "b".repeat(64) })).toEqual([7, 12]);
  });

  it("置いてある登録は、訂正した収支の総括表より後ろのページだけを除く", () => {
    expect(new Set(CONFIRMED_PAGES.map((c) => c.pdfUrl)).size).toBe(CONFIRMED_PAGES.length);
    for (const c of CONFIRMED_PAGES) {
      expect(c.sha256, c.pdfUrl).toMatch(/^[0-9a-f]{64}$/);
      expect(c.summary, c.pdfUrl).toBeLessThan(c.expenditure);
      expect(c.unused.length, c.pdfUrl).toBeGreaterThan(0);
      expect(Math.min(...c.unused), c.pdfUrl).toBeGreaterThan(c.summary);
      expect(c.unused, c.pdfUrl).not.toContain(c.expenditure);
      expect(Math.max(...c.unused), c.pdfUrl).toBeLessThanOrEqual(c.pages);
      // 収入の合計は、うしろの書類の、総括表でないページから。1つの項目は1ページだけ
      const income = c.income ?? [];
      expect(new Set(income.map((x) => x.section)).size, c.pdfUrl).toBe(income.length);
      for (const { page, total } of income) {
        expect(page, c.pdfUrl).toBeGreaterThan(c.expenditure);
        expect(page, c.pdfUrl).toBeLessThanOrEqual(c.pages);
        expect(c.unused, c.pdfUrl).not.toContain(page);
        expect(total, c.pdfUrl).toBeGreaterThan(0);
      }
    }
  });
});
