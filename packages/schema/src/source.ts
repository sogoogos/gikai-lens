import { z } from "zod";
import { IsoDate, Sha256, SourceId } from "./primitives.ts";

/** データの利用条件の区分（DATA_LICENSE.md の見出しと対応） */
export const LicenseId = z.enum([
  "sample", // 架空のサンプルデータ（CC0）
  "self-reported", // 議員事務所からの本人申告
  "gov-standard-2.0", // 政府標準利用規約（第2.0版）
  "shugiin", // 衆議院ウェブサイト
  "sangiin", // 参議院ウェブサイト
  "kokkai-kaigiroku", // 国会会議録検索システム
  "japanpost-zipcode", // 日本郵便 郵便番号データ
  "other", // 個別に DATA_LICENSE.md に記載
]);

/** 出典レジストリ（sources.json）の1件 */
export const Source = z.strictObject({
  id: SourceId,
  url: z.url(),
  title: z.string().min(1),
  /** 発行者（衆議院、総務省 など） */
  publisher: z.string().min(1),
  retrievedAt: IsoDate,
  /** data/raw/ に保存した原本スナップショット */
  raw: z.strictObject({ path: z.string().min(1), sha256: Sha256 }).optional(),
  licenseId: LicenseId,
});
export type Source = z.infer<typeof Source>;

/** 値ごとの出典参照（保存形式） */
const sourceRefShape = {
  sourceId: SourceId,
  /** PDFのページ番号、表の行など。政治資金では必須 */
  locator: z.string().min(1).optional(),
  note: z.string().min(1).optional(),
};

/** エンティティ全体が1つの出典に基づく場合に混ぜ込む */
export const SourceRef = z.strictObject(sourceRefShape);
export type SourceRef = z.infer<typeof SourceRef>;

/**
 * 出典付きの値（保存形式）。value が null のときは「データなし」。
 * 画面ではビルド時に sourceId を解決して ResolvedSourced に展開する。
 */
export function sourced<T extends z.ZodType>(value: T) {
  return z.strictObject({ value: value.nullable(), ...sourceRefShape });
}

export type Sourced<T> = {
  value: T | null;
  sourceId: string;
  locator?: string | undefined;
  note?: string | undefined;
};

/** 画面側の型（仕様 4章の Sourced<T> と同じ形） */
export type ResolvedSourced<T> = {
  value: T | null;
  source: { url: string; title: string; publisher: string; retrievedAt: string };
  locator?: string | undefined;
  note?: string | undefined;
};
