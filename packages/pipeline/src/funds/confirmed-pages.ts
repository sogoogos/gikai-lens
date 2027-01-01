/**
 * 総括表（その2・その13）が2組以上ある報告書のうち、運営者が原本を見て、使うページを決めたもの（決定事項85）。
 * 訂正した報告書には、手書きで訂正した書類のうしろに、訂正前の書類が付いていることがある。
 * 見分けた結果が登録と1つでも違えば、読まずに止める（登録の書き間違いや見分けの誤りで、別の書類を読まないため）
 */
import type { GridResult } from "./grid.ts";
import type { IncomeSection } from "./pages.ts";

export interface ConfirmedPages {
  /** 報告書の PDF */
  pdfUrl: string;
  /** PDF の全部のページ数 */
  pages: number;
  /** 運営者が見た PDF のハッシュ。違えば、差し替えられた別の PDF なので、登録を使わない（登録した金額は読み直さないため） */
  sha256: string;
  /** 使う「収支の総括表」（その2）と「支出の総括表」（その13） */
  summary: number;
  expenditure: number;
  /** 使わない総括表（訂正前の書類） */
  unused: readonly number[];
  /**
   * 訂正した書類に収入の項目（その3〜その6）のページがないとき、うしろの書類のそのページと、運営者が原本で読んだ合計（円）。
   * 手書きの訂正が合計の行の外に書かれていることがあり、切り出した帯では読めないので、AI には読ませない。
   * 金額が違えば「本年の収入 = 党費 + 寄附 + (3)〜(6)」が合わず、数値は載らない
   */
  income?: readonly { page: number; section: IncomeSection; total: number }[];
}

/**
 * どれも、手書きで訂正した書類が先、訂正前の書類がうしろ（運営者が 2027-01-01 に原本を見て確かめた）。訂正した書類には2つの形がある。
 * - 直したページだけ（2つの総括表はそろっている）：直していない収入の項目のページは、うしろの書類のものを使う（income）
 * - 表紙と「収支の総括表」だけ：訂正のないほかのページは、訂正前の書類のものを使う。訂正で支出や収入の合計が変わっていれば、
 *   訂正した総括表と合わないので、照合で落ちる（数値は載らない）。合計が同じで分け方だけが変わったものは照合では分からないので、
 *   データの Pull Request で原本と見比べる
 */
export const CONFIRMED_PAGES: readonly ConfirmedPages[] = [
  // 泉秀会（令和7年分）
  {
    pdfUrl: "https://www.pref.osaka.lg.jp/documents/141852/07se0303.pdf",
    pages: 19,
    sha256: "997a18f1ef18baab0e6ceed928d2dd775e41c07d969345c55dc7f13220506e3e",
    summary: 2,
    expenditure: 4,
    unused: [7, 12],
    income: [{ page: 8, section: 6, total: 7_962 }],
  },
  // 谷川とむ後援会（令和7年分）
  {
    pdfUrl: "https://www.pref.osaka.lg.jp/documents/141852/07ta0380.pdf",
    pages: 15,
    sha256: "5054e0c8e840317d4f4b91f0496e3f8df3a9dbcf54d7be140add388af051cd4c",
    summary: 2,
    expenditure: 4,
    unused: [7, 9],
    income: [{ page: 8, section: 6, total: 2_500_072 }],
  },
  // 自由民主党大阪府第十九選挙区支部（令和7年分）。書類が3組あり、交付金は2組めの手書きの訂正（10ページ）が新しい
  {
    pdfUrl: "https://www.pref.osaka.lg.jp/documents/141842/07p10329.pdf",
    pages: 47,
    sha256: "46888ea02e0f2775d95e9d43ca74874c9e91412f5ab5215a8ef2c80f0eb52f6b",
    summary: 2,
    expenditure: 5,
    unused: [9, 13, 21],
    income: [
      { page: 10, section: 5, total: 13_150_000 },
      { page: 15, section: 6, total: 9_785 },
    ],
  },
  // 未来予想図研究会（令和7年分）。訂正した書類は、収支の総括表だけ
  {
    pdfUrl: "https://www.pref.osaka.lg.jp/documents/141852/07cb0189.pdf",
    pages: 28,
    sha256: "2c265a614bba962f8057ce9af8c3b31646bdfb0cf344760be41ec62b465f7a10",
    summary: 2,
    expenditure: 16,
    unused: [6],
  },
  // 自由民主党大阪府第十三選挙区支部（令和7年分）。訂正した書類は、収支の総括表だけ
  {
    pdfUrl: "https://www.pref.osaka.lg.jp/documents/141842/07p10349.pdf",
    pages: 36,
    sha256: "ffeb007918d922a68f61bd08ccabd7f9e1609a77a821971ec3743c6adb9a9f8f",
    summary: 2,
    expenditure: 12,
    unused: [4],
  },
];

/** 報告書の PDF。登録を探すのに使う */
export interface ReportFile {
  pdfUrl: string;
  pages: number;
  sha256: string;
}

/** その PDF の登録。中身が違えば、差し替えられた別の PDF なので使わない */
export const confirmedFor = (
  report: ReportFile,
  confirmed: readonly ConfirmedPages[] = CONFIRMED_PAGES,
): ConfirmedPages | undefined =>
  confirmed.find((x) => x.pdfUrl === report.pdfUrl && x.sha256 === report.sha256);

/**
 * 登録のとおりに見分けられていれば、使わない総括表を「ほかにもあるページ」から除く。
 * 登録と違えば、ほかの総括表が見つかっていなくても「ほかにもある」として止める（訂正した書類の総括表を見分けられず、
 * 訂正前の書類だけが見つかったとき、訂正前の書類どうしは合計が合うので、照合では気づけない）
 */
export function applyConfirmedPages(
  grid: GridResult,
  report: ReportFile,
  confirmed: readonly ConfirmedPages[] = CONFIRMED_PAGES,
): GridResult {
  const c = confirmedFor(report, confirmed);
  if (!c) return grid;
  // 見つかっていない総括表（0）だけでは、食い違いとしない（ほかの総括表も見つかっていなければ、解像度を変えて見分け直す）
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
  // 収入の項目をうしろの書類から使う登録なのに、訂正した書類にも収入の項目のページがある（同じ項目を2度数えてしまう）
  if (c.income && grid.income.length > 0)
    return {
      ...grid,
      stop: `収入の合計を登録した報告書で、訂正した書類にも収入の項目のページがある（${grid.income.join("、")}）`,
    };
  const found = grid.summary > 0 && grid.expenditure > 0;
  return found ? { ...grid, duplicates: [] } : grid;
}
