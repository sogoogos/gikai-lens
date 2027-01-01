import { z } from "zod";
import { EntityId, MunicipalityCode, PostalCode, PrefCode, SourceId } from "./primitives.ts";
import { SourceRef } from "./source.ts";

/**
 * 同じ種類の選挙区の候補が複数ある理由（郵便番号だけでは1つに決まらない理由）。
 * 推測で1つに決めず、理由を添えて候補を並べる。
 */
export const PostalAmbiguity = z.enum([
  "split-by-chome", // 丁目・番地で区が分かれている
  "split-by-office", // 市区町村の本庁・支所・出張所の管轄で区が分かれている
  "renamed-area", // 区の再編などで、法律の区域の名前と今の名前が合わない（区域は従前のまま）
  "unnamed-town", // 郵便番号データに町名がない行（「以下に掲載がない場合」など）
  "unlisted-town", // 法律の区域の書き方から、町名で判別できない
  "bureau-unresolved", // 振興局・支庁の管内のどこか判別できない
]);
export type PostalAmbiguity = z.infer<typeof PostalAmbiguity>;

/**
 * 区を1つに決めたときの決め方のうち、画面で断るもの。
 * census-town：法律の区域（別表第一）に名前のない町域を、令和2年国勢調査の町丁・字の一覧にある別の町として、
 * 「第N区に属しない区域」の区にした（別表の町名がすべて国勢調査の一覧にある市区町村だけ。決定事項30）
 * office-town・office-rest：別表が「〇〇支所管内」で区を分けている市区町村で、条例の支所の受け持ちの町名から決めた
 * （office-town は受け持つ支所の区、office-rest はどの支所の受け持ちでもない町なので本庁の区。決定事項86）
 */
export const PostalBasis = z.enum(["census-town", "office-town", "office-rest"]);
export type PostalBasis = z.infer<typeof PostalBasis>;

/** 郵便番号の1区域（町域）と、それを含む選挙区 */
export const PostalArea = z.strictObject({
  postalCode: PostalCode,
  municipalityCode: MunicipalityCode,
  municipalityName: z.string().min(1),
  /** 町域名。空なら市区町村全体（郵便番号データの「以下に掲載がない場合」など） */
  townName: z.string(),
  districtIds: z.array(EntityId).min(1),
  /** 同じ種類の選挙区が複数あるときの理由 */
  ambiguity: z.array(PostalAmbiguity).min(1).optional(),
  /** 小選挙区を1つに決めたときの決め方（画面で断るものだけ） */
  basis: z.array(PostalBasis).min(1).optional(),
});
export type PostalArea = z.infer<typeof PostalArea>;

/** 都道府県ごとの郵便番号の表（postal/{都道府県コード}.json） */
export const PostalTable = z.strictObject({
  prefCode: PrefCode,
  /** 郵便番号・市区町村名・町域名の出典 */
  ...SourceRef.shape,
  /** 選挙区の割り当てに使った出典（公職選挙法の別表など） */
  districtSourceIds: z.array(SourceId).min(1),
  areas: z.array(PostalArea),
});
export type PostalTable = z.infer<typeof PostalTable>;

/** 都道府県（サンプルでは架空の県） */
export const Prefecture = z.strictObject({
  code: PrefCode,
  name: z.string().min(1),
  ...SourceRef.shape,
});
export type Prefecture = z.infer<typeof Prefecture>;
