/**
 * 最近の変更（docs/plan.md の決定事項36。changes.json）。取り込みで分かった、公式の資料の変更を1件ずつ積み上げる（消さない）。
 * 議会レンズ側の訂正は入れない（docs/corrections/ に文で書く）
 */
import { z } from "zod";
import { EntityId, HttpUrl, IsoDate, PersonId } from "./primitives.ts";
import { LicenseId } from "./source.ts";

/**
 * 変更を確かめた資料。出典の一覧（sources.json）の記録は、資料が新しくなるたびに取得日が進み、委員会がなくなれば消えるので、
 * ID で指さずに、確かめたときの内容を写して残す
 */
export const ChangeSource = z.strictObject({
  url: HttpUrl,
  title: z.string().min(1),
  publisher: z.string().min(1),
  retrievedAt: IsoDate,
  licenseId: LicenseId,
});
export type ChangeSource = z.infer<typeof ChangeSource>;

/** 委員会・会派。データからなくなったあとも読めるように、そのときの名前も残す */
export const ChangeOrg = z.strictObject({ id: EntityId, name: z.string().min(1) });
export type ChangeOrg = z.infer<typeof ChangeOrg>;

const base = {
  /** 取り込みで確かめた日（日本時間）。実際に変わった日ではない */
  date: IsoDate,
  source: ChangeSource,
};

export const Change = z.discriminatedUnion("kind", [
  /** 議員一覧に載った・一覧から外れた */
  z.strictObject({
    kind: z.literal("member"),
    ...base,
    chamberId: EntityId,
    personId: PersonId,
    change: z.enum(["joined", "left"]),
  }),
  /** 会派の異動 */
  z.strictObject({
    kind: z.literal("faction"),
    ...base,
    chamberId: EntityId,
    personId: PersonId,
    from: ChangeOrg,
    to: ChangeOrg,
  }),
  /** 委員会・院・内閣の役職。from が null なら就いた（加わった）、to が null なら外れた、両方あれば役が変わった */
  z.strictObject({
    kind: z.literal("role"),
    ...base,
    /** 委員会・院の役職は、その院。内閣の役職は null */
    chamberId: EntityId.nullable(),
    personId: PersonId,
    roleKind: z.enum(["committee", "chamber", "cabinet"]),
    /** 委員会の役職のときだけ */
    committee: ChangeOrg.nullable(),
    from: z.string().min(1).nullable(),
    to: z.string().min(1).nullable(),
  }),
  /** 委員会・会派ができた・なくなった */
  z.strictObject({
    kind: z.literal("org"),
    ...base,
    chamberId: EntityId,
    orgKind: z.enum(["committee", "faction"]),
    org: ChangeOrg,
    change: z.enum(["added", "removed"]),
  }),
]);
export type Change = z.infer<typeof Change>;
