import { z } from "zod";
import { HttpUrl, IsoDate, Sha256, SourceId } from "./primitives.ts";

/** データの利用条件の区分（DATA_LICENSE.md の見出しと対応） */
export const LicenseId = z.enum([
  "sample", // 架空のサンプルデータ（CC0）
  "self-reported", // 議員事務所からの本人申告
  "pdl-1.0", // 公共データ利用規約（第1.0版）：総務省・首相官邸・国立国会図書館（国会会議録）・e-Gov など
  "gov-standard-2.0", // 政府標準利用規約（第2.0版）：e-Stat など
  "law", // 法令の条文と市区町村の条例（著作権法第13条により著作権の対象外）
  "cc-by-4.0", // CC BY 4.0：北海道のウェブサイトなど
  "shugiin", // 衆議院ウェブサイト（独自の規約）
  "sangiin", // 参議院ウェブサイト（独自の規約）
  "japanpost-zipcode", // 日本郵便 郵便番号データ
  "member-site", // 議員本人・事務所のウェブサイト。本人が書いているブログ・note、本人の SNS の自己紹介を含む（親族関係・性別などの事実だけを記録し、文章は転載しない）
  "party-site", // 政党の公式サイト（所属しているという事実と党名だけを記録し、文章・写真は転載しない。決定事項33。世襲では、本人が公表している親族関係の事実だけ。決定事項55）
  "prefecture", // 都道府県の選挙管理委員会のサイト（収支報告書の合計の金額という事実だけを記録し、PDF・文章は転載しない。決定事項41）
  "municipality", // 市区町村のサイト（歴代の市区町村長の氏名と任期という事実だけを記録し、文章・写真は転載しない。世襲。決定事項55）
  "interview", // 報道機関などの取材記事（本人が自分の言葉で答えている親族関係の事実だけを記録し、文章は転載しない。世襲。決定事項55）
  "other", // 個別に DATA_LICENSE.md に記載
]);

/** 出典レジストリ（sources.json）の1件 */
export const Source = z.strictObject({
  id: SourceId,
  url: HttpUrl,
  /**
   * 資料が載っているページ。url が PDF などのファイルで、公表した所が、公表ページも示すようすすめているときだけ書く
   * （東京都。資料が差し替わって url が変わっても、ここから探せる）
   */
  pageUrl: HttpUrl.optional(),
  title: z.string().min(1),
  /** 発行者（衆議院、総務省 など） */
  publisher: z.string().min(1),
  retrievedAt: IsoDate,
  /**
   * 原本スナップショット。原本そのものは公開リポジトリに入れず（data/raw/ は .gitignore）、
   * 保存先とハッシュだけを公開する。取得時点の原本と照合できるようにするため
   */
  raw: z
    .strictObject({
      path: z.string().min(1),
      sha256: Sha256,
      /**
       * 原本のうち、使った部分（表など）のハッシュ。ページの飾り（配信元が差し込む、取得のたびに変わるスクリプトなど）
       * に左右されずに「中身が変わったか」を判断するため。ないときは sha256 で判断する
       */
      contentSha256: Sha256.optional(),
    })
    .optional(),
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

/**
 * 「準備中」にできる出典付きの値（#162 の3段目）。pending が true のときは、出典にまだ載っていない（総選挙のあと、
 * 議員個人のページができるまでなど）ので値は null にし、画面では「データなし」と分けて「準備中」と出す。
 * 出典（sourceId）は、載るはずの資料か、いまの在職を確かめた資料にする。
 * 載っているのに書かれていない（資料に記載がない）ときは pending を付けず「データなし」にする
 */
export function pendableSourced<T extends z.ZodType>(value: T) {
  return z
    .strictObject({
      value: value.nullable(),
      ...sourceRefShape,
      // 公開する JSON Schema に、印の意味と「値は null」を書く（refine は JSON Schema に出ないため）
      pending: z
        .literal(true)
        .optional()
        .meta({ description: "準備中（出典にまだ載っていない）。このときは value を null にする" }),
    })
    .refine(
      (s) => {
        // 型引数のままでは value の型が引けないので、見る項目だけの型にする
        const x = s as unknown as { value: unknown; pending?: true };
        return x.pending !== true || x.value === null;
      },
      { message: "準備中（pending）の値は null にする", path: ["value"] },
    );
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
