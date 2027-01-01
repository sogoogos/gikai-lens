/** 国会で出た言葉（決定事項78）。サイトでは選び直さず、取り込みで選んだ言葉と件数をそのまま出す */
import type { PickedWord, WordPeriod, WordYear } from "@gikai-lens/schema";
import { ds } from "./data.ts";
import { urls } from "./urls.ts";

export const kokkaiWords = ds.kokkaiWords ?? null;
/** 会議録の本文を調べるところ（検索の結果のページには、決まった URL がない） */
export const NDL_URL = "https://kokkai.ndl.go.jp/";
export const latestWordYear = kokkaiWords?.years.at(-1) ?? null;

export { FIELD_COLOR, FIELD_LABEL } from "./word-fields.ts";

/** 図に出す言葉の数（多いほうから。ほかの言葉は一覧に出す）。詰めこむと、どこを読めばよいか分からなくなる */
export const LENS_WORDS = { wide: 60, phone: 26, small: 20 } as const;

export interface WordPageView {
  /** URL の最後（「2026-03」）。いちばん新しい年のまとめは null */
  slug: string | null;
  year: WordYear;
  /** 「2026年」「2026年3月」 */
  label: string;
  period: WordPeriod;
  /** 月のページなら「2026-03」 */
  month: string | null;
  partial: boolean;
}

export const monthLabel = (month: string) => `${Number(month.slice(5))}月`;

export const wordPages: WordPageView[] = (kokkaiWords?.years ?? []).flatMap((year) => [
  {
    slug: year === latestWordYear ? null : String(year.year),
    year,
    label: `${year.year}年`,
    period: year.whole,
    month: null,
    partial: year.months.some((m) => m.partial),
  },
  ...year.months.map((m) => ({
    slug: m.month,
    year,
    label: `${year.year}年${monthLabel(m.month)}`,
    period: m,
    month: m.month,
    partial: m.partial,
  })),
]);
export const wordPageUrl = (p: WordPageView) => (p.slug ? urls.wordsOf(p.slug) : urls.words());

export interface WordRow extends PickedWord {
  reading: string;
  /** null は、会議録をまだ読んでいない月 */
  monthly: (number | null)[];
}
/** 五十音順 */
export function wordRows(p: WordPageView): WordRow[] {
  const picked = new Map(p.period.words.map((w) => [w.word, w]));
  return p.year.entries.flatMap((e) => {
    const w = picked.get(e.word);
    return w ? [{ ...w, reading: e.reading, monthly: e.monthly }] : [];
  });
}
