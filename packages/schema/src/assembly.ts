import { z } from "zod";
import { EntityId, IsoDate, LocalGovCode, PersonId, Slug } from "./primitives.ts";
import { SourceRef, sourced } from "./source.ts";

export const AssemblyKind = z.enum(["national", "prefectural", "municipal"]);
export type AssemblyKind = z.infer<typeof AssemblyKind>;

/** 議会（国会／都道府県議会／市区町村議会） */
export const Assembly = z
  .strictObject({
    id: EntityId,
    kind: AssemblyKind,
    name: z.string().min(1),
    /** 全国地方公共団体コード（地方議会のみ） */
    localGovCode: LocalGovCode.nullable(),
    /** URL の起点（/kokkai, /pref/13, /city/131016） */
    urlBase: z.string().regex(/^\/[a-z0-9]+(\/[a-z0-9]+)*$/),
  })
  .refine((a) => (a.kind === "national") === (a.localGovCode === null), {
    message: "地方議会のみ localGovCode を持つ",
  });
export type Assembly = z.infer<typeof Assembly>;

export const DistrictKind = z.enum([
  "single-member", // 衆院 小選挙区
  "pr-block", // 衆院 比例ブロック
  "councillor-prefectural", // 参院 選挙区（合区を含む）
  "councillor-national-pr", // 参院 全国比例
  "local", // 地方議会の選挙区
]);
export type DistrictKind = z.infer<typeof DistrictKind>;

/** ある期間の定数。区割り・定数の変更に備えて期間付きで持つ */
export const SeatCountPeriod = z
  .strictObject({
    /** 定数がこの人数になった日。条文の施行日ではない（附則の経過措置） */
    from: IsoDate,
    to: IsoDate.nullable(),
    total: z.int().positive(),
    breakdown: z.array(z.strictObject({ kind: DistrictKind, count: z.int().positive() })).min(1),
  })
  .refine((p) => p.breakdown.reduce((s, b) => s + b.count, 0) === p.total, {
    message: "breakdown の合計が total と一致しない",
  });
export type SeatCountPeriod = z.infer<typeof SeatCountPeriod>;

/** 院（衆議院・参議院。一院制の地方議会は slug=null の院を1つ持つ） */
export const Chamber = z.strictObject({
  id: EntityId,
  assemblyId: EntityId,
  /** URL 上の院の名前。null なら URL に院を出さない */
  slug: Slug.nullable(),
  name: z.string().min(1),
  /** 「衆院」「参院」など */
  shortName: z.string().min(1),
  termYears: z.int().positive(),
  seatCounts: z.array(sourced(SeatCountPeriod)).min(1),
  /**
   * 解散している（決定事項47）。解散の日と、その出典（衆議院の「国会会期一覧」）。解散してから、総選挙のあとに議員を
   * 切り替えるまでだけ書く。そのあいだ、解散したときの議員の在職は終わらせずに残す（切り替えるときに解散の日で終える）
   */
  dissolution: SourceRef.extend({ date: IsoDate }).optional(),
});
export type Chamber = z.infer<typeof Chamber>;

/** 首長（Phase 0 では型のみ） */
export const Executive = z.strictObject({
  id: EntityId,
  kind: z.enum(["governor", "mayor"]),
  localGovCode: LocalGovCode,
  personId: PersonId,
  from: IsoDate,
  to: IsoDate.nullable(),
});
export type Executive = z.infer<typeof Executive>;
