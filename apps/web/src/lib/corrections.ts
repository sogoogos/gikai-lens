/**
 * 議会レンズ側の訂正（決定事項36）。文章は docs/corrections/{日付}-{名前}.md に置き、直した Pull Request と一緒に登録する。
 * 公式の資料の変更（changes.json）とは分けて書く
 */
import { z } from "astro/zod";

export const CorrectionFrontmatter = z.strictObject({
  /** 直した内容がサイトに出た日 */
  date: z.iso.date(),
  title: z.string().min(1),
  /** 直した Pull Request の番号 */
  pullRequest: z.int().positive().nullable(),
  /**
   * 直した内容が、次の夜間の取り込みで出るもの（取り込み方の直しなど）は true。データの基準日が訂正の日付になるまで、
   * サイトに出さない（まだ直っていないのに「直しました」と出さないため）。画面だけの直しは false で、すぐに出す
   */
  waitsForData: z.boolean(),
  /** 直したページ（サイトの中のパス） */
  pages: z.array(
    z.strictObject({ label: z.string().min(1), href: z.string().regex(/^\/(?:[^\s/]+\/)*$/) }),
  ),
});
export type CorrectionFrontmatter = z.infer<typeof CorrectionFrontmatter>;

/** 架空の訂正（サンプルデータのサイトだけに出す）のファイル名の始まり */
const SAMPLE_PREFIX = "sample-";

/**
 * サイトに出す訂正（新しい順。同じ日はファイル名の順）。サンプルと実データの訂正は混ぜない。
 * ファイル名の日付と中の日付が違えば止める（並びと、フィードの ID がずれるため）
 */
export function shownCorrections<
  T extends { id: string; data: { date: string; waitsForData: boolean } },
>(
  entries: readonly T[],
  sample: boolean,
  /** データの基準日 */
  refDate: string,
): T[] {
  for (const e of entries) {
    const named = e.id.startsWith(SAMPLE_PREFIX) ? e.id.slice(SAMPLE_PREFIX.length) : e.id;
    if (!named.startsWith(`${e.data.date}-`))
      throw new Error(
        `docs/corrections/${e.id}.md：ファイル名の日付と、中の日付（${e.data.date}）が違う`,
      );
  }
  return entries
    .filter((e) => e.id.startsWith(SAMPLE_PREFIX) === sample)
    .filter((e) => !e.data.waitsForData || e.data.date <= refDate)
    .sort((a, b) =>
      a.data.date !== b.data.date ? (a.data.date < b.data.date ? 1 : -1) : a.id < b.id ? -1 : 1,
    );
}
