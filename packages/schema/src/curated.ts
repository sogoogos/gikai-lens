/**
 * 運営者が出典を調べて登録するデータ（data/curated/）。取り込みのときに検証し、データセットに反映する。
 */
import { z } from "zod";
import { HttpUrl, IsoDate, PersonId, Sha256 } from "./primitives.ts";
import { LicenseId } from "./source.ts";

/** 調べたときに見た出典 */
export const CuratedSource = z.strictObject({
  url: HttpUrl,
  title: z.string().min(1),
  /** 発行者（衆議院、首相官邸、〇〇事務所 など） */
  publisher: z.string().min(1),
  /** 確かめた日 */
  retrievedAt: IsoDate,
  licenseId: LicenseId,
});
export type CuratedSource = z.infer<typeof CuratedSource>;

/** 公職の経験がある親族1人（docs/plan.md の決定事項22） */
export const CuratedRelative = z.strictObject({
  /** 本人から見た続柄（父、祖父、義父 など） */
  relation: z.string().min(1),
  /** 親等（1〜3） */
  degree: z.int().min(1).max(3),
  name: z.string().min(1),
  /** 経験した公職（国会議員・首長・閣僚だけ） */
  offices: z.array(z.string().min(1)).min(1),
  /** 親族関係が書かれた出典（本人が公表している記述など） */
  relationshipSources: z.array(CuratedSource).min(1),
  /** 親族の公職が書かれた出典（公式の記録） */
  officeSources: z.array(CuratedSource).min(1),
});
export type CuratedRelative = z.infer<typeof CuratedRelative>;

/** 世襲（data/curated/hereditary/{人のID}.json） */
export const CuratedHereditary = z.strictObject({
  personId: PersonId,
  /** 取り違えを防ぐための氏名（データの氏名と空白を除いて同じでなければ止める） */
  name: z.string().min(1),
  relatives: z.array(CuratedRelative).min(1),
  /** 運営者が確かめた日 */
  checkedAt: IsoDate,
});
export type CuratedHereditary = z.infer<typeof CuratedHereditary>;

/** 外字（PDF の私用領域の字）1つ。原本の字形を見て書き起こした字 */
export const CuratedGaiji = z.strictObject({
  /** PDF の中の字の番号（私用領域。例：E043） */
  code: z.string().regex(/^(E[0-9A-F]{3}|F[0-8][0-9A-F]{2}|[0-9A-F]{5,6})$/),
  /** 書き起こした字（1字。Unicode にない異体字は、通用の字体） */
  char: z.string().regex(/^\p{Script=Han}$|^\p{Script=Hiragana}$|^\p{Script=Katakana}$/u),
  /** 字形について（Unicode にない異体字のときは、どう違うか） */
  note: z.string().min(1).optional(),
  /** 確かめた箇所（ページと区・ブロックなど。架空でない人名は書かない） */
  seenAt: z.array(z.string().min(1)).min(1),
});
export type CuratedGaiji = z.infer<typeof CuratedGaiji>;

/** 文字になっていない（図形で描かれた）名前1つ。原本の字形を見て書き起こしたもの */
export const CuratedTranscribedName = z.strictObject({
  /** PDF のページ（Excel は行） */
  page: z.int().positive(),
  /** 区（「東京都第2区」）、または比例代表のブロックと党派（「東京都・自由民主党」） */
  where: z.string().min(1),
  /** 行を決めるもの：小選挙区は得票数、比例代表は名簿の順位 */
  row: z.number().nonnegative(),
  /** 書き起こした届出の名前（姓と名の間は空白1つ） */
  name: z.string().min(1),
  /** 書き起こしたルビ（議員との突き合わせにだけ使う。記録しない） */
  reading: z
    .string()
    .regex(/^[\p{Script=Hiragana}ー ]+$/u)
    .nullable(),
});
export type CuratedTranscribedName = z.infer<typeof CuratedTranscribedName>;

/**
 * 総務省の資料の外字・文字になっていない名前の書き起こし（data/curated/pdf-text/{資料のファイル名}.json。
 * docs/plan.md の決定事項27）。原本が変わったら（sha256 が違えば）取り込みを止める
 */
export const CuratedPdfText = z.strictObject({
  url: HttpUrl,
  /** 書き起こしに使った原本 */
  sha256: Sha256,
  title: z.string().min(1),
  gaiji: z.array(CuratedGaiji),
  names: z.array(CuratedTranscribedName),
  /** 運営者が確かめた日 */
  checkedAt: IsoDate,
});
export type CuratedPdfText = z.infer<typeof CuratedPdfText>;
