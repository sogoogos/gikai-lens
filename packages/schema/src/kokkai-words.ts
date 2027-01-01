import { z } from "zod";
import { SourceRef } from "./source.ts";

/** 言葉がよく出た会議の分野（会議の名前から決める。言葉の意味からは決めない） */
export const WORD_FIELDS = ["foreign", "economy", "living", "land", "governance"] as const;
export type WordField = (typeof WORD_FIELDS)[number];

const Count = z.int().nonnegative();

const PickedWord = z.strictObject({
  word: z.string().min(2),
  /** その言葉が出た発言の数（1つの発言に何度出ても1と数える） */
  speeches: Count,
  /** その言葉が出た会議の数 */
  meetings: Count,
  field: z.enum(WORD_FIELDS),
});
export type PickedWord = z.infer<typeof PickedWord>;

const WordPeriod = z.strictObject({
  /** 数えた発言（議事進行の発言を除く）と、会議の数 */
  speeches: Count,
  meetings: Count,
  /** 発言の数の多い順 */
  words: z.array(PickedWord).min(1),
});
export type WordPeriod = z.infer<typeof WordPeriod>;

const WordYear = z.strictObject({
  year: z.int().min(1947),
  /** 1年分のまとめ */
  whole: WordPeriod,
  /** 発言が少ない月は入れない。古い順 */
  months: z.array(
    WordPeriod.extend({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      /** 会議録がまだ出そろっていないおそれがある月 */
      partial: z.boolean(),
    }),
  ),
  /**
   * 選んだ言葉の読み（ひらがな）と、1月から12月までの月ごとの発言の数。
   * null は、会議録をまだ読んでいない月か、まだ少ししか公開されていない月（0 は、読んで、出なかった月）
   */
  entries: z.array(
    z.strictObject({
      word: z.string().min(2),
      reading: z.string().regex(/^[ぁ-ゖー]+$/),
      monthly: z.array(Count.nullable()).length(12),
    }),
  ),
});
export type WordYear = z.infer<typeof WordYear>;

/**
 * 国会で出た言葉（国会会議録検索システムの API。決定事項78）。
 * 発言の本文は持たず、規則で選んだ言葉と件数だけを持つ
 */
export const KokkaiWords = SourceRef.extend({
  /** 古い順 */
  years: z.array(WordYear).min(1),
  /** 規則だけでは外せず、手で外した言葉。わけごと（公開する） */
  excluded: z.array(
    z.object({ reason: z.string().min(1), words: z.array(z.string().min(1)).min(1) }),
  ),
});
export type KokkaiWords = z.infer<typeof KokkaiWords>;
