import { z } from "zod";
import { Assembly, Chamber } from "./assembly.ts";
import { CabinetHistory } from "./cabinet-history.ts";
import { Change } from "./changes.ts";
import { Electors } from "./electors.ts";
import {
  FundReport,
  PoliticalOrganization,
  RelatedFundReport,
  RelatedOrganization,
} from "./finance.ts";
import { KokkaiWords } from "./kokkai-words.ts";
import { Lens } from "./lens.ts";
import { Membership, PartyMembership } from "./membership.ts";
import {
  CandidateResult,
  Committee,
  District,
  Election,
  ElectionPartyResult,
  ElectionTurnout,
  Faction,
  Party,
  Role,
} from "./organization.ts";
import { PartySubsidies } from "./party-subsidies.ts";
import { PastElections } from "./past-elections.ts";
import { Person } from "./person.ts";
import { Population } from "./population.ts";
import { PostalTable, Prefecture } from "./postal.ts";
import { IsoDate, Sha256 } from "./primitives.ts";
import { Source } from "./source.ts";
import { SpeechStats } from "./speech.ts";

export const SCHEMA_VERSION = 1;

/** データセットの種別。sample と real を混ぜないための目印 */
export const Manifest = z.strictObject({
  mode: z.enum(["real", "sample"]),
  schemaVersion: z.literal(SCHEMA_VERSION),
  generatedAt: IsoDate,
  description: z.string().min(1),
  /**
   * 発番済みの人の ID（m123）の最大の番号。人の ID は議員ページの URL に入るので、
   * データから消えた人の ID を別の人に使い回さないよう、次の ID はこの番号の次から付ける
   */
  lastPersonNumber: z.number().int().nonnegative(),
  /**
   * 政治資金の数値を議員ページに出した年分（衆議院議員全員について、数値か理由つきの「データなし」が決まった年分。決定事項31）。
   * 取り込みが記録し、晩をまたいで引き継ぐ。一度出した年分は、あとから資金管理団体が増えても全員を準備中に戻さず、
   * 増えた団体の議員だけを「まだ読み取っていない」とする
   */
  fundsPublishedYears: z.array(z.int().min(1989)).optional(),
  /**
   * ほかの国会議員関係政治団体（政党の支部・後援会など）の数値を議員ページに出した年分（決定事項50・52）。
   * 読み取りが一通り終わってから、運営者が Pull Request で足す。夜間の取り込みは引き継ぐ
   */
  relatedFundsPublishedYears: z.array(z.int().min(1989)).optional(),
});
export type Manifest = z.infer<typeof Manifest>;

/**
 * ページごとのデータ更新日（sitemap の lastmod と「データ更新日」に使う）。
 * hash はそのページが表示するデータの内容ハッシュで、変わったときだけ updatedAt を更新する。
 */
export const PageLastmod = z.record(
  z.string().min(1),
  z.strictObject({ hash: Sha256, updatedAt: IsoDate }),
);
export type PageLastmod = z.infer<typeof PageLastmod>;

/** data/{normalized|sample}/ 全体を読み込んだもの */
export type Dataset = {
  manifest: Manifest;
  sources: Source[];
  assemblies: Assembly[];
  prefectures: Prefecture[];
  chambers: Chamber[];
  parties: Party[];
  /** 政党への所属（政党の公式サイトの一覧による。ファイルがないときは空。決定事項33） */
  partyMemberships: PartyMembership[];
  elections: Election[];
  /** 選挙の党派別の結果（院ごとのファイル） */
  electionResults: ElectionPartyResult[];
  /** 投票率のもとになる有権者数・投票者数（院ごとのファイル。ないときは空） */
  electionTurnout: ElectionTurnout[];
  /** 候補者ごとの選挙の結果（院ごとのファイル。ないときは空） */
  candidateResults: CandidateResult[];
  lenses: Lens[];
  factions: Faction[];
  districts: District[];
  committees: Committee[];
  memberships: Membership[];
  people: Person[];
  roles: Role[];
  /** 国会での発言件数（院ごとのファイル。ないときは空） */
  speechStats: SpeechStats[];
  /** 議員の政治団体（いまは資金管理団体だけ。ファイルがないときは空） */
  politicalOrganizations: PoliticalOrganization[];
  /** 議員に関係する国会議員関係政治団体（ファイルがないときは空。決定事項49） */
  relatedOrganizations: RelatedOrganization[];
  /** 資金管理団体の収支報告書の読み取り結果（ファイルがないときは空。決定事項31） */
  fundReports: FundReport[];
  /** ほかの国会議員関係政治団体の収支報告書の読み取り結果（ファイルがないときは空。決定事項50・51） */
  relatedFundReports: RelatedFundReport[];
  /** 人口（国会議員の年代・女性の割合と並べる。ファイルがないときは入れない。決定事項61） */
  population?: Population | undefined;
  /** 選挙区ごとの有権者の数（ファイルがないときは入れない。決定事項62） */
  electors?: Electors | undefined;
  /** 古い総選挙の党派別の当選者数（ファイルがないときは入れない。決定事項71） */
  pastElections?: PastElections | undefined;
  /** 政党交付金の使い道（ファイルがないときは入れない。決定事項75） */
  partySubsidies?: PartySubsidies | undefined;
  /** 国会で出た言葉（ファイルがないときは入れない。決定事項78） */
  kokkaiWords?: KokkaiWords | undefined;
  /** 議員の、歴代の内閣での役職（ファイルがないときは入れない。決定事項90） */
  cabinetHistory?: CabinetHistory | undefined;
  /** 最近の変更（取り込みで分かった公式の資料の変更。古い順。ファイルがないときは空。決定事項36） */
  changes: Change[];
  /** 都道府県ごとの郵便番号の表（prefectures の順） */
  postal: PostalTable[];
  pageLastmod: PageLastmod;
};

/** ファイル名とスキーマの対応（ローダーと JSON Schema 出力で共有） */
export const FILE_SCHEMAS = {
  "manifest.json": Manifest,
  "sources.json": z.array(Source),
  "assemblies.json": z.array(Assembly),
  "prefectures.json": z.array(Prefecture),
  "chambers.json": z.array(Chamber),
  "parties.json": z.array(Party),
  "party-memberships.json": z.array(PartyMembership),
  "elections.json": z.array(Election),
  "lenses.json": z.array(Lens),
  "roles.json": z.array(Role),
  "political-organizations.json": z.array(PoliticalOrganization),
  "related-organizations.json": z.array(RelatedOrganization),
  "fund-reports.json": z.array(FundReport),
  "related-fund-reports.json": z.array(RelatedFundReport),
  "population.json": Population,
  "electors.json": Electors,
  "past-elections.json": PastElections,
  "party-subsidies.json": PartySubsidies,
  "kokkai-words.json": KokkaiWords,
  "cabinet-history.json": CabinetHistory,
  "changes.json": z.array(Change),
  "page-lastmod.json": PageLastmod,
  "postal/{prefCode}.json": PostalTable,
  // 院ごとのディレクトリ（kokkai/shugiin/ など。一院制の地方議会は pref/13/ など）
  "{chamber}/factions.json": z.array(Faction),
  "{chamber}/districts.json": z.array(District),
  "{chamber}/committees.json": z.array(Committee),
  "{chamber}/memberships.json": z.array(Membership),
  "{chamber}/election-results.json": z.array(ElectionPartyResult),
  "{chamber}/election-turnout.json": z.array(ElectionTurnout),
  "{chamber}/candidate-results.json": z.array(CandidateResult),
  "{chamber}/speech-stats.json": z.array(SpeechStats),
  "people/{id}.json": Person,
} as const;
