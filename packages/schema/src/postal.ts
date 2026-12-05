import { z } from "zod";
import { EntityId, PostalCode, PrefCode } from "./primitives.ts";
import { SourceRef } from "./source.ts";

/**
 * 郵便番号の1区域（町域）と、それを含む選挙区。
 * 同じ種類の選挙区が複数あるときは「候補が複数」として表示する。
 */
export const PostalArea = z.strictObject({
  postalCode: PostalCode,
  prefCode: PrefCode,
  municipalityCode: z.string().regex(/^\d{6}$/),
  municipalityName: z.string().min(1),
  townName: z.string(),
  districtIds: z.array(EntityId).min(1),
});
export type PostalArea = z.infer<typeof PostalArea>;

export const PostalTable = z.strictObject({
  ...SourceRef.shape,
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
