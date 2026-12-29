import { z } from "zod";

/** YYYY-MM-DD */
export const IsoDate = z.iso.date();

/** 経歴などは年だけ・年月だけのことが多いので部分日付を許す（YYYY / YYYY-MM / YYYY-MM-DD） */
export const PartialDate = z
  .string()
  .regex(
    /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/,
    "YYYY, YYYY-MM, YYYY-MM-DD のいずれか",
  );

/** 汎用ID（小文字英数字とハイフン） */
export const EntityId = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "小文字英数字とハイフン");

/** URL に使う slug */
export const Slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "小文字英数字とハイフン");

/** 人のID：全議会で一意な連番。桁数は固定しない（例: m1, m123） */
export const PersonId = z.string().regex(/^m[1-9]\d*$/, "m + 連番（先頭ゼロなし）");

/** 出典ID。サンプルデータは必ず src-sample- で始める */
export const SourceId = z.string().regex(/^src-[a-z0-9]+(-[a-z0-9]+)*$/, "src- で始まる");

/** 都道府県コード（JIS X 0401、2桁） */
export const PrefCode = z.string().regex(/^(0[1-9]|[1-3]\d|4[0-7])$/, "01〜47");

/**
 * 市区町村コード（全国地方公共団体コードの先頭5桁。検査数字なし）。
 * 郵便番号データと同じ形。指定都市は区ごとのコード（例: 01101 札幌市中央区）
 */
export const MunicipalityCode = z.string().regex(/^\d{5}$/, "5桁");

/** 全国地方公共団体コード（6桁、検査数字つき。議会・首長の自治体を表す） */
export const LocalGovCode = z.string().regex(/^\d{6}$/, "6桁");

/** 郵便番号（ハイフンなし7桁） */
export const PostalCode = z.string().regex(/^\d{7}$/, "7桁の数字");

/** new URL() で読めるか */
const canParseUrl = (s: string) => {
  try {
    new URL(s);
    return true;
  } catch {
    return false;
  }
};

/**
 * 画面でリンクにする URL：http・https だけ（z.url() は javascript: や data: も通す）。
 * ホスト名の形は絞らない（IP アドレスや国際化ドメインの出典も通す）。
 *
 * 書いてあるとおりの文字で確かめる（スキームは小文字。前後にも途中にも空白を入れない）。
 * z.url() は前後の空白を取り除いてから確かめるので、公開する JSON Schema の pattern と結果が食い違う。
 * 同じ正規表現を zod と JSON Schema の両方で使い、どちらで確かめても同じ結果にする
 */
export const HttpUrl = z
  .string()
  .regex(/^https?:\/\/\S+$/, "小文字の http:// か https:// で始め、空白を含めない")
  .refine(canParseUrl, "URL として読めない")
  .meta({ format: "uri" });

/** SHA-256（16進小文字） */
export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * 政党・会派の表示色トークン。実際の色は apps/web の tokens.css で定義する。
 * 政党のブランドカラーは使わず、低彩度のパレットから割り当てる。
 */
export const ColorToken = z.enum([
  "c1",
  "c2",
  "c3",
  "c4",
  "c5",
  "c6",
  "c7",
  "c8",
  "c9",
  "c10",
  "c11",
  "c12",
  "c13",
  "neutral",
]);
export type ColorToken = z.infer<typeof ColorToken>;
