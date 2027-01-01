/**
 * 総括表（その2・その13）が2組以上ある報告書のうち、運営者が原本を見て、使うページを決めたもの（決定事項85）。
 * 訂正した報告書には、手書きで訂正した書類のうしろに、訂正前の書類が付いていることがある。
 * 見分けた結果が登録と1つでも違えば使わない（差し替えられた PDF や、登録の書き間違いで、別の書類を読まないため）
 */
import type { GridResult } from "./grid.ts";

export interface ConfirmedPages {
  /** 報告書の PDF */
  pdfUrl: string;
  /** PDF の全部のページ数 */
  pages: number;
  /** 使う「収支の総括表」（その2）と「支出の総括表」（その13） */
  summary: number;
  expenditure: number;
  /** 使わない総括表（訂正前の書類） */
  unused: readonly number[];
}

/** どれも、手書きで訂正した書類が先、訂正前の書類がうしろ（運営者が 2027-01-01 に原本を見て確かめた） */
export const CONFIRMED_PAGES: readonly ConfirmedPages[] = [
  // 泉秀会（令和7年分）
  {
    pdfUrl: "https://www.pref.osaka.lg.jp/documents/141852/07se0303.pdf",
    pages: 19,
    summary: 2,
    expenditure: 4,
    unused: [7, 12],
  },
  // 谷川とむ後援会（令和7年分）
  {
    pdfUrl: "https://www.pref.osaka.lg.jp/documents/141852/07ta0380.pdf",
    pages: 15,
    summary: 2,
    expenditure: 4,
    unused: [7, 9],
  },
  // 自由民主党大阪府第十九選挙区支部（令和7年分）
  {
    pdfUrl: "https://www.pref.osaka.lg.jp/documents/141842/07p10329.pdf",
    pages: 47,
    summary: 2,
    expenditure: 5,
    unused: [9, 13, 21],
  },
];

/** 登録のとおりに見分けられていれば、使わない総括表を「ほかにもあるページ」から除く */
export function applyConfirmedPages(
  grid: GridResult,
  report: { pdfUrl: string; pages: number },
  confirmed: readonly ConfirmedPages[] = CONFIRMED_PAGES,
): GridResult {
  const c = confirmed.find((x) => x.pdfUrl === report.pdfUrl);
  const matches =
    c !== undefined &&
    c.pages === report.pages &&
    c.summary === grid.summary &&
    c.expenditure === grid.expenditure &&
    grid.duplicates.every((p) => c.unused.includes(p)) &&
    // 収入のページは、使う2つの総括表のあいだにあるものだけ（訂正前の書類のページが混ざっていない）
    grid.income.every((p) => p > c.summary && p < c.expenditure);
  return matches ? { ...grid, duplicates: [] } : grid;
}
