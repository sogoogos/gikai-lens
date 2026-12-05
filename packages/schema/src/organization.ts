import { z } from "zod";
import { DistrictKind } from "./assembly.ts";
import { ColorToken, EntityId, IsoDate, PersonId, PrefCode, Slug } from "./primitives.ts";
import { SourceRef, sourced } from "./source.ts";

/** 政党（院をまたぐので議会には属さない） */
export const Party = z.strictObject({
  id: EntityId,
  slug: Slug,
  name: z.string().min(1),
  shortName: z.string().min(1),
  colorToken: ColorToken,
  officialUrl: sourced(z.url()),
});
export type Party = z.infer<typeof Party>;

/** 会派（院ごと） */
export const Faction = z.strictObject({
  id: EntityId,
  chamberId: EntityId,
  slug: Slug,
  name: z.string().min(1),
  shortName: z.string().min(1),
  partyIds: z.array(EntityId),
  colorToken: ColorToken,
  validFrom: IsoDate,
  validTo: IsoDate.nullable(),
});
export type Faction = z.infer<typeof Faction>;

/** 委員会・審査会など */
export const Committee = z.strictObject({
  id: EntityId,
  chamberId: EntityId,
  slug: Slug,
  name: z.string().min(1),
  kind: z.enum(["standing", "special", "council", "other"]),
});
export type Committee = z.infer<typeof Committee>;

/** 役職（内閣・党・委員会・院）。所属委員会も kind=committee の役職（委員）として持つ */
export const Role = z.strictObject({
  id: EntityId,
  personId: PersonId,
  kind: z.enum(["cabinet", "party", "committee", "chamber"]),
  title: z.string().min(1),
  /** 委員会ID・政党ID・院ID など（内閣は null） */
  orgId: EntityId.nullable(),
  from: IsoDate,
  to: IsoDate.nullable(),
  ...SourceRef.shape,
});
export type Role = z.infer<typeof Role>;

/** 区割りに含まれる市区町村 */
export const DistrictMunicipality = z.strictObject({
  code: z.string().regex(/^\d{6}$/),
  name: z.string().min(1),
  /** 市区町村の一部だけが含まれる */
  partial: z.boolean(),
  note: z.string().min(1).optional(),
});

/** 選挙区（小選挙区・比例ブロック・参院選挙区など） */
export const District = z.strictObject({
  id: EntityId,
  chamberId: EntityId,
  slug: Slug,
  kind: DistrictKind,
  name: z.string().min(1),
  /** 含まれる都道府県（合区は2つ、全国比例は空） */
  prefCodes: z.array(PrefCode),
  /** 都道府県内の区の番号（小選挙区のみ） */
  number: z.int().positive().nullable(),
  /** 小選挙区が属する比例ブロック */
  parentId: EntityId.nullable(),
  seats: sourced(z.int().positive()),
  municipalities: sourced(z.array(DistrictMunicipality)),
  validFrom: IsoDate,
  validTo: IsoDate.nullable(),
});
export type District = z.infer<typeof District>;

/** 選挙 */
export const Election = z.strictObject({
  id: EntityId,
  chamberId: EntityId,
  name: z.string().min(1),
  date: IsoDate,
  kind: z.enum(["general", "regular", "by-election"]),
  ...SourceRef.shape,
});
export type Election = z.infer<typeof Election>;
