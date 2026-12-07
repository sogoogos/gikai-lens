/**
 * 運営者が出典を調べて登録するデータ（data/curated/）。取り込みのときに検証し、データセットに反映する。
 */
import { z } from "zod";
import { HttpUrl, IsoDate, PersonId } from "./primitives.ts";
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
