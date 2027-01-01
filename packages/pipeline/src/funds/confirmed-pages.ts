/**
 * 総括表（その2・その13）が2組以上ある報告書のうち、運営者が原本を見て、使うページを決めたもの（決定事項85）。
 * 訂正した報告書には、手書きで訂正した書類のうしろに、訂正前の書類が付いていることがある。
 * 見分けた結果が登録と1つでも違えば、読まずに止める（登録の書き間違いや見分けの誤りで、別の書類を読まないため）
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

/**
 * どれも、手書きで訂正した書類が先、訂正前の書類がうしろ（運営者が 2027-01-01 に原本を見て確かめた）。訂正した書類には2つの形がある。
 * - 2つの総括表がそろっている：訂正前の書類は、どのページも使わない
 * - 表紙と「収支の総括表」だけ：訂正のないほかのページは、訂正前の書類のものを使う。訂正で支出や収入の合計が変わっていれば、
 *   訂正した総括表と合わないので、照合で落ちる（数値は載らない）。合計が同じで分け方だけが変わったものは照合では分からないので、
 *   データの Pull Request で原本と見比べる
 */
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
  // 未来予想図研究会（令和7年分）。訂正した書類は、収支の総括表だけ
  {
    pdfUrl: "https://www.pref.osaka.lg.jp/documents/141852/07cb0189.pdf",
    pages: 28,
    summary: 2,
    expenditure: 16,
    unused: [6],
  },
  // 自由民主党大阪府第十三選挙区支部（令和7年分）。訂正した書類は、収支の総括表だけ
  {
    pdfUrl: "https://www.pref.osaka.lg.jp/documents/141842/07p10349.pdf",
    pages: 36,
    summary: 2,
    expenditure: 12,
    unused: [4],
  },
];

/** その PDF の登録。ページ数が違えば、差し替えられた別の PDF なので使わない */
export const confirmedFor = (
  report: { pdfUrl: string; pages: number },
  confirmed: readonly ConfirmedPages[] = CONFIRMED_PAGES,
): ConfirmedPages | undefined =>
  confirmed.find((x) => x.pdfUrl === report.pdfUrl && x.pages === report.pages);

/**
 * 登録のとおりに見分けられていれば、使わない総括表を「ほかにもあるページ」から除く。
 * 登録と違えば、ほかの総括表が見つかっていなくても「ほかにもある」として止める（訂正した書類の総括表を見分けられず、
 * 訂正前の書類だけが見つかったとき、訂正前の書類どうしは合計が合うので、照合では気づけない）
 */
export function applyConfirmedPages(
  grid: GridResult,
  report: { pdfUrl: string; pages: number },
  confirmed: readonly ConfirmedPages[] = CONFIRMED_PAGES,
): GridResult {
  const c = confirmedFor(report, confirmed);
  if (!c) return grid;
  // 見つかっていない総括表（0）は、解像度を変えて見分け直すので、ここでは止めない
  const agrees =
    (grid.summary === 0 || grid.summary === c.summary) &&
    (grid.expenditure === 0 || grid.expenditure === c.expenditure) &&
    grid.duplicates.every((p) => c.unused.includes(p)) &&
    // 収入のページは、使う2つの総括表のあいだにあるものだけ（2つの総括表がそろっているのに、訂正前の書類のページが混ざっていない）
    grid.income.every((p) => p > c.summary && p < c.expenditure);
  if (!agrees) {
    const others = new Set([...grid.duplicates, c.summary, c.expenditure, ...c.unused]);
    for (const p of [grid.summary, grid.expenditure]) others.delete(p);
    return { ...grid, duplicates: [...others].sort((a, b) => a - b) };
  }
  const found = grid.summary > 0 && grid.expenditure > 0;
  return found ? { ...grid, duplicates: [] } : grid;
}
