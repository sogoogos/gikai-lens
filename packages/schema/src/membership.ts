import { z } from "zod";
import { EntityId, IsoDate, PersonId } from "./primitives.ts";
import { SourceRef, sourced } from "./source.ts";

export const ElectedVia = z.enum([
  "district", // 選挙区で当選
  "pr", // 比例で当選
  "pr-revival", // 比例復活
  "pr-replacement", // 比例の繰上当選
]);
export type ElectedVia = z.infer<typeof ElectedVia>;

/**
 * 会派への所属（期間付き）。出典は衆議院・参議院のサイト（会派だけを載せていて、政党は載せていない）。
 * 政党への所属は出典が違うので、PartyMembership に分けて持つ（決定事項33）
 */
export const Affiliation = z.strictObject({
  factionId: EntityId,
  from: IsoDate,
  to: IsoDate.nullable(),
});
export type Affiliation = z.infer<typeof Affiliation>;

/** ある院での在職 */
export const Membership = z.strictObject({
  id: EntityId,
  personId: PersonId,
  chamberId: EntityId,
  electionId: EntityId.nullable(),
  from: IsoDate,
  /** 議員だった最後の日。在職中なら null */
  to: IsoDate.nullable(),
  /**
   * 終わりの日（to）の出典と、日の決め方。to があるときは必ず書き、在職中は書かない（整合性の検査で確かめる）。
   * 議員一覧から外れたのを確かめただけなら、その日の決め方を note に書く。公式の資料で日を確かめて登録したら、その資料にする。
   * 議員でなくなった理由（辞職・死去など）は記録しない（決定事項35）
   */
  end: SourceRef.optional(),
  districtId: sourced(EntityId),
  electedVia: sourced(ElectedVia),
  /** その院での当選回数（公式の表記どおり） */
  timesElected: sourced(z.int().positive()),
  affiliations: z.array(sourced(Affiliation)).min(1),
});
export type Membership = z.infer<typeof Membership>;

/**
 * 政党への所属（決定事項33）。出典は、政党の公式サイトの所属国会議員の一覧。
 * 入党・離党の日は一覧から分からないので、from・to は一覧で確かめた日（note に書く）
 */
export const PartyMembership = z.strictObject({
  personId: PersonId,
  partyId: EntityId,
  /** 一覧に載っているのを最初に確かめた日（入党した日ではない） */
  from: IsoDate,
  /** 一覧から消えたのを確かめた日。いまも載っていれば null */
  to: IsoDate.nullable(),
  ...SourceRef.shape,
});
export type PartyMembership = z.infer<typeof PartyMembership>;
