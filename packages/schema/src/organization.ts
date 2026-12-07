import { z } from "zod";
import { DistrictKind } from "./assembly.ts";
import {
  ColorToken,
  EntityId,
  HttpUrl,
  IsoDate,
  MunicipalityCode,
  PersonId,
  PrefCode,
  Slug,
  SourceId,
} from "./primitives.ts";
import { SourceRef, sourced } from "./source.ts";

/** 政党（院をまたぐので議会には属さない） */
export const Party = z.strictObject({
  id: EntityId,
  slug: Slug,
  name: z.string().min(1),
  shortName: z.string().min(1),
  colorToken: ColorToken,
  officialUrl: sourced(HttpUrl),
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
  /** 会派名の出典（会派名及び会派別所属議員数など） */
  sourceId: SourceId.optional(),
  /**
   * 会派の女性議員数（院が公表する集計）。議員ごとの性別の公的資料がないときに、
   * 女性のレンズで集計だけを示すのに使う（docs/plan.md の決定事項21）
   */
  womenCount: sourced(z.int().nonnegative()).optional(),
  /** 会派ができた日。出典で分からないときは null */
  validFrom: IsoDate.nullable(),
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
  /** 委員会の名前・種類の出典（委員名簿の一覧など） */
  sourceId: SourceId.optional(),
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
  /**
   * 市区町村コード。区の再編などで今は存在しない区域は null
   * （選挙区は原則として従前の区域のまま。公職選挙法第13条第3項）
   */
  code: MunicipalityCode.nullable(),
  name: z.string().min(1),
  /** 市区町村の一部だけが含まれる */
  partial: z.boolean(),
  /** 一部だけのときの区域（法律の文言）など */
  note: z.string().min(1).optional(),
  /** municipalities の出典のほかに、この市区町村の割り当てに使った出典（北海道の振興局の所管区域など） */
  sourceId: SourceId.optional(),
});
export type DistrictMunicipality = z.infer<typeof DistrictMunicipality>;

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
  /** URL 用（院の中で一意。国会の選挙は回次。例：51） */
  slug: Slug,
  name: z.string().min(1),
  date: IsoDate,
  kind: z.enum(["general", "regular", "by-election"]),
  ...SourceRef.shape,
});
export type Election = z.infer<typeof Election>;

const Count = z.int().nonnegative();

/** 男女別の人数 */
export const SexCounts = z
  .strictObject({ male: Count, female: Count, total: Count })
  .refine((c) => c.male + c.female === c.total, { message: "男女の合計が計と合わない" });

const NewIncumbentFormer = z
  .strictObject({ new: SexCounts, incumbent: SexCounts, former: SexCounts, total: SexCounts })
  .refine((c) => c.new.total + c.incumbent.total + c.former.total === c.total.total, {
    message: "新・前・元の合計が計と合わない",
  });

/**
 * 新・前（現）・元別、男女別の当選人数（総務省の速報結果の表のとおり）。
 * concurrentByElection は、通常選挙と合わせて行われた補欠選挙の当選人数（表の「（ ）書」。外数）
 */
export const ElectedCounts = z
  .strictObject({
    new: SexCounts,
    incumbent: SexCounts,
    former: SexCounts,
    total: SexCounts,
    concurrentByElection: NewIncumbentFormer.optional(),
  })
  .refine((c) => c.new.total + c.incumbent.total + c.former.total === c.total.total, {
    message: "新・前・元の合計が計と合わない",
  });
export type ElectedCounts = z.infer<typeof ElectedCounts>;

/**
 * 選挙の党派別の結果（{院}/election-results.json）。
 * 党派の名前は資料の表記のまま記録し、政党（Party）とはひも付けない（党名の変更・合流があるため）。
 */
export const ElectionPartyResult = z.strictObject({
  electionId: EntityId,
  /** 届出政党等・党派の名前（無所属・諸派を含む） */
  party: z.string().min(1),
  /** 小選挙区・比例代表（衆議院）、選挙区・比例代表（参議院） */
  kind: DistrictKind,
  elected: sourced(ElectedCounts),
  /** 得票数（按分による小数を含む）。候補者がいない、または資料にない場合は null */
  votes: sourced(z.number().nonnegative()),
});
export type ElectionPartyResult = z.infer<typeof ElectionPartyResult>;
