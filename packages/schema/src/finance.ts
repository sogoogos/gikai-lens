import { z } from "zod";
import { EntityId, HttpUrl, IsoDate, PersonId, PrefCode, SourceId } from "./primitives.ts";
import { sourced } from "./source.ts";

/** 政治団体の届出先（総務大臣か、都道府県の選挙管理委員会か） */
export const FiledWith = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("minister") }),
  z.strictObject({ kind: z.literal("prefecture"), prefCode: PrefCode }),
]);
export type FiledWith = z.infer<typeof FiledWith>;

/**
 * 議員の政治団体。いまは資金管理団体（議員1人に1つ）だけ（docs/plan.md の決定事項31）。
 * 出典は総務省の政治団体名簿（現職国会議員の資金管理団体一覧）。画面には、政治資金の数値と一緒に出す（それまでは出さない）
 */
export const PoliticalOrganization = z.strictObject({
  id: EntityId,
  personId: PersonId,
  kind: z.enum(["fund-management"]),
  name: z.string().min(1),
  filedWith: FiledWith,
  sourceId: SourceId,
  /** 名簿の団体名の外字を、議員の氏名の字で補ったときなど（決定事項27の例外） */
  note: z.string().min(1).optional(),
});
export type PoliticalOrganization = z.infer<typeof PoliticalOrganization>;

/**
 * 相手方。個人には名前のフィールド自体がない（strictObject なので name を付けると検証で落ちる）。
 * 個人寄附者名は抽出段階で破棄し、保存もしない。
 */
export const Counterparty = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("organization"), name: z.string().min(1) }),
  z.strictObject({ kind: z.literal("individual") }),
  z.strictObject({ kind: z.literal("none") }),
]);
export type Counterparty = z.infer<typeof Counterparty>;

export const FinanceItem = z.strictObject({
  orgId: EntityId,
  category: z.string().min(1),
  /** 円。locator に原本PDFのページを入れる */
  amount: sourced(z.int().nonnegative()),
  counterparty: Counterparty,
});
export type FinanceItem = z.infer<typeof FinanceItem>;

/** 関係政治団体間の資金移動（集計時に二重計上を除くため） */
export const FinanceTransfer = z.strictObject({
  fromOrgId: EntityId,
  toOrgId: EntityId,
  amount: sourced(z.int().nonnegative()),
});

/** 政治資金（Phase 2。型のみ先に用意） */
export const FinanceReport = z.strictObject({
  id: EntityId,
  personId: PersonId,
  year: z.int().min(1989),
  organizations: z
    .array(
      z.strictObject({
        id: EntityId,
        name: z.string().min(1),
        kind: z.enum(["fund-management", "party-branch", "other"]),
        pdf: z.strictObject({ url: HttpUrl, retrievedAt: IsoDate }),
        /** 報告書に記載された合計（団体ごと） */
        statedTotals: z.strictObject({
          income: sourced(z.int().nonnegative()),
          expenditure: sourced(z.int().nonnegative()),
        }),
      }),
    )
    .min(1),
  income: z.array(FinanceItem),
  expenditure: z.array(FinanceItem),
  transfers: z.array(FinanceTransfer),
  /** 合計値の照合結果。ok 以外は公開しない */
  reconciliation: z.strictObject({
    status: z.enum(["ok", "mismatch", "unchecked"]),
    checkedAt: IsoDate.nullable(),
  }),
});
export type FinanceReport = z.infer<typeof FinanceReport>;
