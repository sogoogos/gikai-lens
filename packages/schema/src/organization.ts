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

/** 政党の代表者（党首）。肩書きは党ごとの呼び方（総裁・代表・委員長など） */
export const PartyLeader = z.strictObject({
  title: z.string().min(1),
  name: z.string().min(1),
});
export type PartyLeader = z.infer<typeof PartyLeader>;

/** 政党（院をまたぐので議会には属さない） */
export const Party = z.strictObject({
  id: EntityId,
  slug: Slug,
  name: z.string().min(1),
  shortName: z.string().min(1),
  colorToken: ColorToken,
  officialUrl: sourced(HttpUrl),
  /**
   * 代表者（決定事項33）。党の公式サイトから取る。国会議員でない代表者もいるので、氏名で持つ
   * （国会議員なら、役職（roles.json の kind: "party"）にもなる）
   */
  leader: sourced(PartyLeader),
  /**
   * 所属国会議員の一覧の出典（決定事項33。衆参で別のページなら2つ）。
   * どの政党の一覧にも載らない議員を「載っていません」と書くとき、確かめた一覧として示す
   */
  memberListSourceIds: z.array(SourceId).min(1),
  /**
   * 自動の取り込みで取得できず、運営者が一覧を見て登録した党だけに付ける（決定事項44）。確かめた日は出典の retrievedAt。
   * ほかの党の一覧は毎晩確かめているが、この党の一覧は、その日にしか確かめていない
   */
  listByHand: z.literal(true).optional(),
  /**
   * 前回の取り込みで、一覧か代表者のページを読めず（議員と突き合わせられず）、その前のデータのままにした党だけに付ける
   * （決定事項70）。読めた日は出典の retrievedAt。読めるようになった晩に外れる
   */
  listUnread: z.literal(true).optional(),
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

/** 委員会・調査会・審査会など */
export const Committee = z.strictObject({
  id: EntityId,
  chamberId: EntityId,
  slug: Slug,
  name: z.string().min(1),
  /** 常任委員会・特別委員会・調査会（参議院）・審査会・そのほか */
  kind: z.enum(["standing", "special", "research", "council", "other"]),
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
  /** 区域（廃止された区は、分からないので null） */
  municipalities: sourced(z.array(DistrictMunicipality)),
  /**
   * いまの区割り（参議院は選挙区と議員数）が使われ始めた日。国会では、初めて使われた選挙の期日で、
   * 条文の施行日ではない（附則の経過措置）。別表ごとの日なので、区域が変わらなかった区も同じ日になる。
   * 参議院は半数ずつ選ぶので、seats の全員がそろうのはこの日ではなく、院の定数（SeatCountPeriod）の from の日。
   * 廃止された区は、分からないので null
   */
  validFrom: IsoDate.nullable(),
  validTo: IsoDate.nullable(),
  /**
   * いまの区割りにない（廃止された）区。過去の選挙の結果を載せるためだけに置く（docs/plan.md の決定事項25）。
   * いつまで使われたかは、取り込める法令の版から分からないことがあるので、validTo は null のことがある
   */
  abolished: z.literal(true).optional(),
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

/** 当日の有権者数と投票者数（在外投票を含む計） */
const VoterCounts = z
  .strictObject({ electors: z.int().positive(), voters: Count })
  .refine((c) => c.voters <= c.electors, { message: "投票者数が有権者数より多い" });
export type VoterCounts = z.infer<typeof VoterCounts>;

/**
 * 投票率のもとになる数（{院}/election-turnout.json。1回につき1件。決定事項58）。
 * 小選挙区（衆議院）・選挙区（参議院）の、全国と都道府県ごとの当日有権者数・投票者数。
 * 投票率は記録せず、表示するときに計算する（packages/core の turnoutRate）
 */
export const ElectionTurnout = z.strictObject({
  electionId: EntityId,
  kind: z.enum(["single-member", "councillor-prefectural"]),
  national: VoterCounts,
  /** 都道府県コードの順 */
  prefectures: z.array(z.strictObject({ prefCode: PrefCode, counts: VoterCounts })).min(1),
  ...SourceRef.shape,
});
export type ElectionTurnout = z.infer<typeof ElectionTurnout>;

/**
 * 候補者ごとの選挙の結果（{院}/candidate-results.json。docs/plan.md の決定事項16）。
 * 記録するのは、届出の名前・党派・得票数・当落・新前元と、重複立候補の有無だけ。
 * 本名（通称を使う人の本名）・年齢・職業・惜敗率は記録しない。
 * 小選挙区は候補者全員、比例代表は当選人だけ（名簿の順位は記録しない）
 */
export const CandidateResult = z.strictObject({
  electionId: EntityId,
  /** 小選挙区、または比例代表のブロック */
  districtId: EntityId,
  kind: DistrictKind,
  /** 届出の名前（資料の表記。姓と名の間は空白1つ） */
  name: z.string().min(1),
  /** 届出政党等・党派（資料の表記。括弧書きは、本人届出などの候補者の所属を証明した政治団体） */
  party: z.string().min(1),
  /** 新・前・元。資料に書かれていないとき（比例代表の当選人の表）は null */
  status: z.enum(["new", "incumbent", "former"]).nullable(),
  /**
   * 得票数（小選挙区と、参議院の選挙区・比例代表。按分による小数を含む）。
   * 衆議院の比例代表は政党の得票なので null。参議院の比例代表はその人の名前の得票数で、特定枠の人は null
   */
  votes: z.number().nonnegative().nullable(),
  /** この区分（小選挙区・比例代表）で当選したか */
  elected: z.boolean(),
  /**
   * 同じ資料の党派別の表で、party とは違う党派に数えられているとき、その党派（画面で注を付ける）。
   * 同じ名前の別の団体かどうかなどの理由は、資料からは分からない
   */
  countedAs: z.string().min(1).optional(),
  /** 参議院の選挙区で、欠けた議席を補う補欠として当選した（任期は、前の回に選ばれた議員の残りの分） */
  substitute: z.literal(true).optional(),
  /** 小選挙区と比例代表に重複して立候補したか（比例代表の当選人では、小選挙区で落選した人＝比例復活） */
  dualCandidacy: z.boolean(),
  /** 比例代表の当選人が比例復活のとき、落選した小選挙区（資料で突き合わせた） */
  lostInDistrictId: EntityId.optional(),
  /** 小選挙区の落選者が、比例代表で当選した（比例復活。資料で突き合わせた） */
  prWinner: z.literal(true).optional(),
  /** 議員として載せている人なら、その人（届出の名前・読み・選挙区で突き合わせた） */
  personId: PersonId.nullable(),
  /**
   * 名前の一部か全部を、原本の字形を見て書き起こした（資料で外字や図形として書かれた字。
   * data/curated/pdf-text/。docs/plan.md の決定事項27）
   */
  transcribed: z.literal(true).optional(),
  ...SourceRef.shape,
});
export type CandidateResult = z.infer<typeof CandidateResult>;
