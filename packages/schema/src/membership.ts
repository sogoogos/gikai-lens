import { z } from "zod";
import { EntityId, IsoDate, PersonId } from "./primitives.ts";
import { sourced } from "./source.ts";

export const ElectedVia = z.enum([
  "district", // 選挙区で当選
  "pr", // 比例で当選
  "pr-revival", // 比例復活
  "pr-replacement", // 比例の繰上当選
]);
export type ElectedVia = z.infer<typeof ElectedVia>;

/** 会派・政党への所属（期間付き） */
export const Affiliation = z.strictObject({
  factionId: EntityId,
  /**
   * 政党。無所属は null。出典に政党が書かれていない（データなし）ときは省く。
   * 衆議院・参議院のサイトは会派だけを載せていて、政党は載せていない
   */
  partyId: EntityId.nullable().optional(),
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
  to: IsoDate.nullable(),
  districtId: sourced(EntityId),
  electedVia: sourced(ElectedVia),
  /** その院での当選回数（公式の表記どおり） */
  timesElected: sourced(z.int().positive()),
  affiliations: z.array(sourced(Affiliation)).min(1),
});
export type Membership = z.infer<typeof Membership>;
