/**
 * 実データのデータセット（data/normalized/）を組み立てる。
 * 国会・院・都道府県・選挙区・郵便番号・選挙の党派別の結果と、衆議院の議員・会派・委員会・役職。
 * 内閣の役職は首相官邸の名簿から。政党と政党への所属は政党の公式サイトの一覧から（決定事項33。利用条件の問い合わせの返事が
 * そろうまでは空）。政党の役職（代表者）は、まだ取り込んでいないので空。
 */
import type {
  Assembly,
  CabinetHistory,
  Chamber,
  Committee,
  Dataset,
  Electors,
  Faction,
  FundReport,
  KokkaiWords,
  Membership,
  PageLastmod,
  Party,
  PartyMembership,
  PartySubsidies,
  PastElections,
  Person,
  PoliticalOrganization,
  Population,
  RelatedFundReport,
  RelatedOrganization,
  Role,
  Source,
  SpeechStats,
} from "@gikai-lens/schema";
import type { ChamberSeats } from "../sources/koshoku/tables.ts";
import { CHAMBER_IDS, type KokkaiDistricts, type Since, sinceNote } from "./kokkai-districts.ts";
import { kokkaiLenses, PENDING_LENSES } from "./lenses.ts";

export const KOKKAI: Assembly = {
  id: "kokkai",
  kind: "national",
  name: "国会",
  localGovCode: null,
  urlBase: "/kokkai",
};

/** 院。定数は公職選挙法第四条（第一項・第二項）から。任期は日本国憲法第45条・第46条 */
export function kokkaiChambers(
  seats: ChamberSeats,
  since: { shugiin: Since; sangiin: Since },
  lawSourceId: string,
  /** 衆議院が解散していれば、その日と出典（決定事項47） */
  dissolution: Chamber["dissolution"] | null = null,
): Chamber[] {
  return [
    {
      id: CHAMBER_IDS.shugiin,
      assemblyId: KOKKAI.id,
      slug: "shugiin",
      name: "衆議院",
      shortName: "衆院",
      termYears: 4,
      seatCounts: [
        {
          value: {
            from: since.shugiin.applied.from,
            to: null,
            total: seats.shugiin.total,
            breakdown: [
              { kind: "single-member", count: seats.shugiin.singleMember },
              { kind: "pr-block", count: seats.shugiin.pr },
            ],
          },
          sourceId: lawSourceId,
          locator: "第四条第一項",
          note: sinceNote("定数", since.shugiin),
        },
      ],
      ...(dissolution ? { dissolution } : {}),
    },
    {
      id: CHAMBER_IDS.sangiin,
      assemblyId: KOKKAI.id,
      slug: "sangiin",
      name: "参議院",
      shortName: "参院",
      termYears: 6,
      seatCounts: [
        {
          value: {
            from: since.sangiin.applied.from,
            to: null,
            total: seats.sangiin.total,
            breakdown: [
              { kind: "councillor-prefectural", count: seats.sangiin.prefectural },
              { kind: "councillor-national-pr", count: seats.sangiin.pr },
            ],
          },
          sourceId: lawSourceId,
          locator: "第四条第二項",
          note: sinceNote("定数", since.sangiin),
        },
      ],
    },
  ];
}

/**
 * 原本の中身（ハッシュ）が前回と同じ出典は、前回の記録（取得日・保存先）をそのまま使う。
 * 取得し直しただけで取得日が変わり、毎回差分が出るのを避けるため（取得日は「この内容を取得した日」になる）
 */
export function keepUnchangedSources(next: Source[], prev: Source[]): Source[] {
  const before = new Map(prev.map((s) => [s.id, s]));
  return next.map((s) => {
    const p = before.get(s.id);
    return p && sameContent(p, s) ? p : s;
  });
}

/**
 * 同じ出典の中身が同じか（使った部分のハッシュがあればそれで、なければ原本のハッシュで比べる）。
 * 記録に書く題名・発行者・利用条件が変わったときも、同じとしない（議員プロフィールの題名の氏名など、
 * ハッシュに入らない値が、古いまま残らないように。#47）
 */
export function sameContent(a: Source, b: Source): boolean {
  if (
    a.url !== b.url ||
    a.title !== b.title ||
    a.publisher !== b.publisher ||
    a.licenseId !== b.licenseId
  )
    return false;
  // 原本を保存しない出典（運営者が調べて登録したもの）は、記録そのものが同じなら同じ
  if (!a.raw && !b.raw) return JSON.stringify(a) === JSON.stringify(b);
  if (!a.raw || !b.raw) return false;
  const key = (s: NonNullable<Source["raw"]>) => s.contentSha256 ?? s.sha256;
  return key(a.raw) === key(b.raw);
}

/**
 * manifest.json の説明（データに入っているもの）。入っていないものは「準備中（空）」と書く。
 * 参議院の議員のデータは、日本時間の夜間に始まった取り込みで初めて入る（決定事項32）
 */
export function manifestDescription(args: {
  /** ほかの国会議員関係政治団体を議員ページに出しているか（決定事項52） */
  relatedFundsShown?: boolean;
  elections?: Partial<Pick<Dataset, "elections" | "candidateResults" | "electionTurnout">>;
  /** 年に1回ほど運営者が取り込むもの（人口・有権者の数・昔の総選挙・政党交付金）と、国会で出た言葉 */
  population?: Population | undefined;
  electors?: Electors | undefined;
  pastElections?: PastElections | undefined;
  partySubsidies?: PartySubsidies | undefined;
  kokkaiWords?: KokkaiWords | undefined;
  cabinetHistory?: CabinetHistory | undefined;
  members?: {
    memberships: Membership[];
    speechStats?: SpeechStats[];
    politicalOrganizations?: PoliticalOrganization[];
    relatedOrganizations?: RelatedOrganization[];
    fundReports?: FundReport[];
    relatedFundReports?: RelatedFundReport[];
    parties?: Party[];
  };
}): string {
  const m = args.members;
  const notShown = args.relatedFundsShown ? "" : "（サイトにはまだ出していない）";
  const hasSangiin = (m?.memberships ?? []).some((x) => x.chamberId === CHAMBER_IDS.sangiin);
  const roles = "役職（議長・副議長、委員会の役職、内閣の役職）";
  // 政党の役職は、党の代表者だけを載せる（決定事項29・33）
  const hasPartyLeaders = (m?.parties ?? []).some((p) => p.leader.value !== null);
  const chamberOfElection = new Map(
    (args.elections?.elections ?? []).map((e) => [e.id, e.chamberId] as const),
  );
  const hasCandidates = (chamberId: string) =>
    (args.elections?.candidateResults ?? []).some(
      (r) => chamberOfElection.get(r.electionId) === chamberId,
    );
  const pastYears = (args.pastElections?.rounds ?? []).map((r) => r.date.slice(0, 4)).sort();
  const items = [
    "国会の院・都道府県・選挙区・郵便番号",
    "選挙の党派別の結果",
    ...((args.elections?.electionTurnout ?? []).length > 0 ? ["選挙の投票率のもとの数"] : []),
    ...(hasCandidates(CHAMBER_IDS.shugiin) ? ["衆議院議員総選挙の候補者ごとの結果"] : []),
    ...(hasCandidates(CHAMBER_IDS.sangiin) ? ["参議院議員通常選挙の候補者ごとの結果"] : []),
    ...(pastYears.length > 0
      ? [`${pastYears[0]}〜${pastYears.at(-1)}年の総選挙の党派別の当選者数`]
      : []),
    ...(args.electors ? ["選挙区ごとの有権者の数"] : []),
    ...(args.population ? ["日本の人口（年齢・男女別）"] : []),
    ...(m ? [`${hasSangiin ? "衆議院・参議院" : "衆議院"}の議員・会派・委員会・${roles}`] : []),
    ...(args.cabinetHistory ? ["議員の歴代の内閣での役職"] : []),
    ...((m?.speechStats ?? []).length > 0 ? ["国会での発言件数"] : []),
    ...(args.kokkaiWords ? ["国会会議録に出た言葉と発言の数"] : []),
    ...((m?.politicalOrganizations ?? []).length > 0 ? ["議員の資金管理団体"] : []),
    ...((m?.relatedOrganizations ?? []).length > 0
      ? [`議員に関係する国会議員関係政治団体${notShown}`]
      : []),
    ...((m?.fundReports ?? []).length > 0
      ? ["資金管理団体の収支報告書から読み取った区分ごとの合計"]
      : []),
    ...((m?.relatedFundReports ?? []).length > 0
      ? [`ほかの国会議員関係政治団体の収支報告書から読み取った区分ごとの合計${notShown}`]
      : []),
    ...((m?.parties ?? []).length > 0
      ? ["政党と政党への所属（政党の公式サイトの所属国会議員の一覧）"]
      : []),
    ...(hasPartyLeaders ? ["政党の代表者"] : []),
    ...(args.partySubsidies ? ["政党交付金の党ごとの額と使い道"] : []),
  ];
  const pending = [
    ...(m && !hasSangiin ? ["参議院の議員・会派・委員会"] : []),
    ...((m?.parties ?? []).length > 0 ? [] : ["政党"]),
    ...(hasPartyLeaders ? [] : ["政党の役職"]),
  ];
  return `公式の出典から取得した実データ。${items.join("、")}。${
    pending.length > 0 ? `${pending.join("、")}は準備中（空）。` : ""
  }`;
}

export function assembleKokkaiDataset(args: {
  relatedFundsShown?: boolean;
  sources: Source[];
  chambers: Chamber[];
  districts: KokkaiDistricts;
  elections?: Pick<Dataset, "elections" | "electionResults"> &
    Partial<Pick<Dataset, "candidateResults" | "electionTurnout">>;
  members?: {
    /** 発番済みの人の ID の最大の番号 */
    lastPersonNumber: number;
    people: Person[];
    memberships: Membership[];
    factions: Faction[];
    committees: Committee[];
    roles: Role[];
    speechStats?: SpeechStats[];
    /** 議員の政治団体（資金管理団体。決定事項31） */
    politicalOrganizations?: PoliticalOrganization[];
    /** 議員に関係する国会議員関係政治団体（決定事項49） */
    relatedOrganizations?: RelatedOrganization[];
    /** 資金管理団体の収支報告書の読み取り結果（別の手順で取り込み、夜間の取り込みは前回のものを引き継ぐ） */
    fundReports?: FundReport[];
    relatedFundReports?: RelatedFundReport[];
    /** 政党と政党への所属（政党の公式サイトの所属国会議員の一覧。決定事項33） */
    parties?: Party[];
    partyMemberships?: PartyMembership[];
  };
  /** 人口（決定事項61） */
  population?: Population;
  /** 選挙区ごとの有権者の数（決定事項62） */
  electors?: Electors | undefined;
  /** 古い総選挙の党派別の当選者数（決定事項71） */
  pastElections?: PastElections;
  partySubsidies?: PartySubsidies;
  kokkaiWords?: KokkaiWords;
  /** 歴代の内閣での役職（決定事項90） */
  cabinetHistory?: CabinetHistory;
  pageLastmod: PageLastmod;
}): Dataset {
  const { sources, chambers, districts, pageLastmod } = args;
  const parties = args.members?.parties ?? [];
  // 作成日は出典の取得日のうち最も新しい日（出典が変わらなければ変わらない）
  const generatedAt =
    sources
      .map((s) => s.retrievedAt)
      .sort()
      .at(-1) ?? "";
  return {
    manifest: {
      mode: "real",
      schemaVersion: 1,
      generatedAt,
      description: manifestDescription(args),
      lastPersonNumber: args.members?.lastPersonNumber ?? 0,
    },
    sources,
    assemblies: [KOKKAI],
    prefectures: districts.prefectures,
    chambers,
    // 政党への所属は、政党の公式サイトの一覧から（決定事項33。利用条件の問い合わせの返事がそろうまで空）
    parties,
    partyMemberships: args.members?.partyMemberships ?? [],
    elections: args.elections?.elections ?? [],
    electionResults: args.elections?.electionResults ?? [],
    electionTurnout: args.elections?.electionTurnout ?? [],
    candidateResults: args.elections?.candidateResults ?? [],
    lenses: args.members
      ? kokkaiLenses(
          chambers.map((c) => c.id),
          PENDING_LENSES,
        )
      : [],
    factions: args.members?.factions ?? [],
    districts: districts.districts,
    committees: args.members?.committees ?? [],
    memberships: args.members?.memberships ?? [],
    people: args.members?.people ?? [],
    roles: args.members?.roles ?? [],
    speechStats: args.members?.speechStats ?? [],
    politicalOrganizations: args.members?.politicalOrganizations ?? [],
    relatedOrganizations: args.members?.relatedOrganizations ?? [],
    fundReports: args.members?.fundReports ?? [],
    relatedFundReports: args.members?.relatedFundReports ?? [],
    ...(args.population ? { population: args.population } : {}),
    ...(args.electors ? { electors: args.electors } : {}),
    ...(args.pastElections ? { pastElections: args.pastElections } : {}),
    ...(args.partySubsidies ? { partySubsidies: args.partySubsidies } : {}),
    ...(args.kokkaiWords ? { kokkaiWords: args.kokkaiWords } : {}),
    ...(args.cabinetHistory ? { cabinetHistory: args.cabinetHistory } : {}),
    // 最近の変更は、前回のデータと比べてから足す（cli/build.ts。決定事項36）
    changes: [],
    postal: districts.postal,
    pageLastmod,
  };
}
