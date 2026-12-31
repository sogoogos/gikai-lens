/** 国会で出た言葉（決定事項78）。サイトでは選び直さず、取り込みで選んだ言葉と件数をそのまま出す */
import type { PickedWord, WordField, WordPeriod, WordYear } from "@gikai-lens/schema";
import { ds } from "./data.ts";
import { urls } from "./urls.ts";

export const kokkaiWords = ds.kokkaiWords ?? null;
/** 会議録の本文を調べるところ（検索の結果のページには、決まった URL がない） */
export const NDL_URL = "https://kokkai.ndl.go.jp/";
export const latestWordYear = kokkaiWords?.years.at(-1) ?? null;

/** 会議の分野。色だけで区別しないよう、言葉を押したときと一覧に、名前も書く */
export const FIELD_LABEL: Record<WordField, string> = {
  foreign: "外交・安全保障",
  economy: "経済・エネルギー",
  living: "暮らし・教育・法務",
  land: "国土・災害・農林水産",
  governance: "地方・行政・国会",
};
/** 白い地に字で書いても読める濃さ（コントラスト 4.5:1 以上） */
export const FIELD_COLOR: Record<WordField, string> = {
  foreign: "#2565a3",
  economy: "#a95b12",
  living: "#93407f",
  land: "#24765a",
  governance: "#46566f",
};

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
  monthly: number[];
}
/** 五十音順 */
export function wordRows(p: WordPageView): WordRow[] {
  const picked = new Map(p.period.words.map((w) => [w.word, w]));
  return p.year.entries.flatMap((e) => {
    const w = picked.get(e.word);
    return w ? [{ ...w, reading: e.reading, monthly: e.monthly }] : [];
  });
}

/** レンズの後ろに薄く敷く言葉：その年に選んだ言葉のうち、このページの図にないもの（なければ図の言葉） */
export function backgroundWords(p: WordPageView): string[] {
  const shown = new Set(p.period.words.map((w) => w.word));
  const rest = p.year.entries.map((e) => e.word).filter((w) => !shown.has(w));
  return rest.length > 0 ? rest : [...shown];
}
