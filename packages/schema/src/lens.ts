import { z } from "zod";
import { EntityId, Slug } from "./primitives.ts";

/** レンズの判定方法。判定ロジックは packages/core に置く */
export const LensPredicate = z.enum([
  "all",
  "hereditary",
  "first-term",
  "female",
  "ex-bureaucrat",
  "age-70-plus",
]);
export type LensPredicate = z.infer<typeof LensPredicate>;

/** 議場レンズ。各レンズに固定URLを与える（/kokkai/shugiin/lens/{slug}/） */
export const Lens = z.strictObject({
  id: EntityId,
  /** 「すべて」は slug を持たず、議場ビューのトップになる */
  slug: Slug.nullable(),
  chamberIds: z.array(EntityId).min(1),
  predicate: LensPredicate,
  /** ボタンの表示名 */
  label: z.string().min(1),
  /** 定義文。画面とレンズページにそのまま表示する */
  definition: z.string().min(1),
  order: z.int().nonnegative(),
  /**
   * 準備中の理由（画面にそのまま表示する）。あるあいだは、議場のレンズの一覧から外し、
   * レンズのページは議席図・人数・一覧を出さずに検索エンジンにも載せず、議員ページのこの条件も「準備中」と出す
   * （世襲を議員ごとに調べている途中。決定事項28）
   */
  pending: z.string().min(1).optional(),
});
export type Lens = z.infer<typeof Lens>;
