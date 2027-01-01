import { describe, expect, it } from "vitest";
import {
  applyConfirmedPages,
  CONFIRMED_PAGES,
  type ConfirmedPages,
} from "../src/funds/confirmed-pages.ts";
import type { GridResult } from "../src/funds/grid.ts";

const pdfUrl = "https://example.lg.jp/a.pdf";
// 2〜4ページが手書きで訂正した書類、7〜12ページが訂正前の書類
const entry: ConfirmedPages = { pdfUrl, pages: 14, summary: 2, expenditure: 4, unused: [7, 12] };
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
const left = (g: GridResult, report = { pdfUrl, pages: 14 }) =>
  applyConfirmedPages(g, report, [entry]).duplicates;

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

  it("訂正した書類が収支の総括表だけなら、ほかのページは訂正前の書類のものを使う", () => {
    const only: ConfirmedPages = { ...entry, summary: 2, expenditure: 12, unused: [4] };
    const found = grid({ expenditure: 12, duplicates: [4], income: [5, 6, 7] });
    const r = applyConfirmedPages(found, { pdfUrl, pages: 14 }, [only]);
    expect(r).toEqual({ ...found, duplicates: [] });
  });

  it("登録のない報告書と、ページ数の変わった（差し替えられた）報告書には使わない", () => {
    expect(left(grid(), { pdfUrl: "https://example.lg.jp/b.pdf", pages: 14 })).toEqual([7, 12]);
    expect(left(grid(), { pdfUrl, pages: 15 })).toEqual([7, 12]);
  });

  it("置いてある登録は、訂正した収支の総括表より後ろのページだけを除く", () => {
    expect(new Set(CONFIRMED_PAGES.map((c) => c.pdfUrl)).size).toBe(CONFIRMED_PAGES.length);
    for (const c of CONFIRMED_PAGES) {
      expect(c.summary, c.pdfUrl).toBeLessThan(c.expenditure);
      expect(c.unused.length, c.pdfUrl).toBeGreaterThan(0);
      expect(Math.min(...c.unused), c.pdfUrl).toBeGreaterThan(c.summary);
      expect(c.unused, c.pdfUrl).not.toContain(c.expenditure);
      expect(Math.max(...c.unused), c.pdfUrl).toBeLessThanOrEqual(c.pages);
    }
  });
});
