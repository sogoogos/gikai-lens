/** 国会で出た言葉（決定事項78）の、手で決めたもの（data/curated/）と、選んだ結果（data/reference/） */
import {
  IsoDate,
  type KokkaiWords,
  KokkaiWords as KokkaiWordsSchema,
  type Source,
} from "@gikai-lens/schema";
import { z } from "zod";
import { NDL, NDL_TOP_URL } from "../sources/ndl-speech.ts";
import {
  type Exclusions,
  MIN_SPEECHES,
  MONTHS,
  type MonthCounts,
  type Selection,
  selectWords,
} from "./select.ts";

export const KOKKAI_WORDS_FILE = "data/reference/kokkai-words.json";
export const WORD_RULES_FILE = "data/curated/kokkai-words/rules.json";
const SOURCE_ID = "src-ndl-words";
/** 会議録が出そろうまでの日数（公開には数週間かかる）。月の終わりからこれより前に読んだ月は「途中」とする */
const SETTLED_DAYS = 28;

export const WordRules = z.strictObject({
  /** 手で外した言葉。わけ → 言葉 */
  excluded: z.record(z.string().min(1), z.array(z.string().min(1))),
  /** 漢字・英字の入った言葉の読み（ひらがな） */
  readings: z.record(z.string().min(1), z.string().regex(/^[ぁ-ゖー]+$/)),
});
export type WordRules = z.infer<typeof WordRules>;

export const KokkaiWordsFile = KokkaiWordsSchema.omit({ sourceId: true }).extend({
  retrievedAt: IsoDate,
});
export type KokkaiWordsFile = z.infer<typeof KokkaiWordsFile>;

/** カタカナだけの言葉は、そのままひらがなにする。ほかは登録した読みを使う */
export function readingOf(word: string, rules: WordRules): string | null {
  const known = rules.readings[word];
  if (known) return known;
  if (!/^[ァ-ヴー]+$/.test(word)) return null;
  return word.replace(/[ァ-ヴ]/g, (c) => String.fromCodePoint((c.codePointAt(0) ?? 0) - 0x60));
}

/** その月の会議録が、まだ出そろっていないおそれがあるか */
export function isPartial(month: string, readOn: string): boolean {
  const [y = 0, m = 0] = month.split("-").map(Number);
  // 翌月の1日（Date の月は0から）
  return Date.parse(`${readOn}T00:00:00Z`) < Date.UTC(y, m, 1 + SETTLED_DAYS);
}

/**
 * 数に入れる月だけにする。月が終わってすぐに読み、まだ少ししか公開されていない月は、読んでいない月と同じに扱う
 * （0 や少ない数を出すと、会議がなかったように見えるため）。出そろってから読み直せば入る
 */
export function settledMonths(
  counts: ReadonlyMap<string, MonthCounts>,
  readOn: ReadonlyMap<string, string>,
): Map<string, MonthCounts> {
  return new Map(
    [...counts].filter(
      ([month, c]) => c.speeches >= MIN_SPEECHES || !isPartial(month, readOn.get(month) ?? ""),
    ),
  );
}

/** その年の、読み忘れのおそれがある月（手元に記録のある、いちばん新しい月より前なのに、記録がない月） */
export function missedMonths(year: number, read: ReadonlyMap<string, unknown>): string[] {
  const last = [...read.keys()].sort().at(-1) ?? "";
  return MONTHS.map((m) => `${year}-${m}`).filter((m) => m < last && !read.has(m));
}

/** 1年分の結果。読みが登録されていない言葉があれば止める（読みを推測で載せないため） */
export function wordYear(
  year: number,
  selection: Selection,
  counts: ReadonlyMap<string, MonthCounts>,
  readOn: ReadonlyMap<string, string>,
  rules: WordRules,
): KokkaiWords["years"][number] {
  const words = new Set(
    [selection.whole, ...selection.months].flatMap((p) => p.words.map((w) => w.word)),
  );
  const missing = [...words].filter((w) => readingOf(w, rules) === null);
  if (missing.length > 0)
    throw new Error(
      `読みが登録されていない言葉がある（${WORD_RULES_FILE} の readings に足す。人名や言葉の切れ端なら excluded に足す）：${missing.join(" ")}`,
    );
  return {
    year,
    whole: selection.whole,
    months: selection.months.map(({ month, ...rest }) => ({
      ...rest,
      month,
      partial: isPartial(month, readOn.get(month) ?? ""),
    })),
    entries: [...words]
      .map((word) => ({
        word,
        reading: readingOf(word, rules) ?? "",
        monthly: MONTHS.map((m) => {
          const c = counts.get(`${year}-${m}`);
          return c ? (c.words.get(word)?.speeches ?? 0) : null;
        }),
      }))
      .sort((a, b) => a.reading.localeCompare(b.reading, "ja") || (a.word < b.word ? -1 : 1)),
  };
}

const numberedMonths = (y: KokkaiWords["years"][number] | undefined) =>
  MONTHS.filter((_, i) => typeof y?.entries[0]?.monthly[i] === "number").map(
    (m) => `${y?.year}-${m}`,
  );

/**
 * 手元の記録にある年を選び直し、ほかの年は前の結果のまま残す。前に数が入っていた月が入らなくなる年があれば、
 * 止める（手元の記録がそろっていないのに、読んだ月だけの年に置き換えないため）
 */
export function mergeYears(
  /** 月 → 数えた結果（手元の記録の全部の年） */
  read: ReadonlyMap<string, MonthCounts>,
  readOn: ReadonlyMap<string, string>,
  prev: KokkaiWordsFile | null,
  ex: Exclusions,
  rules: WordRules,
): { file: KokkaiWordsFile; warnings: string[] } {
  const warnings: string[] = [];
  const years = new Map((prev?.years ?? []).map((y) => [y.year, y]));
  // 結果に使った月を読んだ日だけを、出典の取得日にする
  const used = prev ? [prev.retrievedAt] : [];
  for (const year of [...new Set([...read.keys()].map((m) => Number(m.slice(0, 4))))].sort()) {
    const mine = new Map([...read].filter(([m]) => m.startsWith(`${year}-`)));
    const counts = settledMonths(mine, readOn);
    const early = [...mine.keys()].filter((m) => !counts.has(m)).sort();
    if (early.length > 0)
      warnings.push(
        `${early.join("・")}：会議録がまだ少ししか公開されていないので、数に入れない。出そろってから、もう一度読む`,
      );
    const missed = missedMonths(year, read);
    if (missed.length > 0)
      warnings.push(`${missed.join("・")}：まだ読んでいない。読み忘れていないか確かめる`);
    const lost = numberedMonths(years.get(year)).filter((m) => !counts.has(m));
    if (lost.length > 0)
      throw new Error(
        `${lost.join("・")}：前に数が入っていたのに、手元の記録から数えられない。その月を読み直してから、もう一度選ぶ`,
      );
    const selection = selectWords(counts, ex);
    if (selection.whole.words.length === 0) {
      warnings.push(
        `${year}年：まだ言葉を選べないので、入れない（ほかの月と比べて選ぶので、発言の多い月が2つほど要る）`,
      );
      continue;
    }
    years.set(year, wordYear(year, selection, counts, readOn, rules));
    used.push(...[...counts.keys()].map((m) => readOn.get(m) ?? ""));
  }
  const file = KokkaiWordsFile.parse({
    retrievedAt: used.sort().at(-1),
    years: [...years.values()].sort((a, b) => a.year - b.year),
    excluded: Object.entries(rules.excluded).map(([reason, words]) => ({ reason, words })),
  });
  return { file, warnings };
}

export function kokkaiWordsFrom(file: KokkaiWordsFile): {
  kokkaiWords: KokkaiWords;
  source: Source;
} {
  const { retrievedAt, ...rest } = file;
  const years = file.years.map((y) => `${y.year}年`).join("・");
  return {
    kokkaiWords: { sourceId: SOURCE_ID, ...rest },
    source: {
      id: SOURCE_ID,
      url: NDL_TOP_URL,
      title: `国会会議録検索システム（${years}の、衆議院・参議院の会議録）`,
      publisher: NDL.publisher,
      retrievedAt,
      licenseId: NDL.licenseId,
    },
  };
}
