/**
 * 実データのデータセット（data/normalized/）を組み立てる。
 * 国会・院・都道府県・選挙区・郵便番号・選挙の党派別の結果と、衆議院の議員・会派・委員会・役職。
 * 内閣の役職は衆議院議員の分だけ（首相官邸の名簿）。参議院の議員・会派・委員会、政党、政党の役職は、出典の利用条件や出典が決まるまで空。
 */
import type {
  Assembly,
  Chamber,
  Committee,
  Dataset,
  Faction,
  FundReport,
  Membership,
  PageLastmod,
  Person,
  PoliticalOrganization,
  Role,
  Source,
  SpeechStats,
} from "@gikai-lens/schema";
import type { ChamberSeats } from "../sources/koshoku/tables.ts";
import { CHAMBER_IDS, type KokkaiDistricts, type Since } from "./kokkai-districts.ts";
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
            from: since.shugiin.date,
            to: null,
            total: seats.shugiin.total,
            breakdown: [
              { kind: "single-member", count: seats.shugiin.singleMember },
              { kind: "pr-block", count: seats.shugiin.pr },
            ],
          },
          sourceId: lawSourceId,
          locator: "第四条第一項",
        },
      ],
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
            from: since.sangiin.date,
            to: null,
            total: seats.sangiin.total,
            breakdown: [
              { kind: "councillor-prefectural", count: seats.sangiin.prefectural },
              { kind: "councillor-national-pr", count: seats.sangiin.pr },
            ],
          },
          sourceId: lawSourceId,
          locator: "第四条第二項",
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

/** 同じ出典の中身が同じか（使った部分のハッシュがあればそれで、なければ原本のハッシュで比べる） */
export function sameContent(a: Source, b: Source): boolean {
  if (a.url !== b.url) return false;
  // 原本を保存しない出典（運営者が調べて登録したもの）は、記録そのものが同じなら同じ
  if (!a.raw && !b.raw) return JSON.stringify(a) === JSON.stringify(b);
  if (!a.raw || !b.raw) return false;
  const key = (s: NonNullable<Source["raw"]>) => s.contentSha256 ?? s.sha256;
  return key(a.raw) === key(b.raw);
}

export function assembleKokkaiDataset(args: {
  sources: Source[];
  chambers: Chamber[];
  districts: KokkaiDistricts;
  elections?: Pick<Dataset, "elections" | "electionResults"> &
    Partial<Pick<Dataset, "candidateResults">>;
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
    /** 資金管理団体の収支報告書の読み取り結果（別の手順で取り込み、夜間の取り込みは前回のものを引き継ぐ） */
    fundReports?: FundReport[];
  };
  pageLastmod: PageLastmod;
}): Dataset {
  const { sources, chambers, districts, pageLastmod } = args;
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
      // 参議院の議員のデータは、日本時間の夜間に始まった取り込みで初めて入る（決定事項32）。入るまでは準備中と書く
      description: `公式の出典から取得した実データ。国会の院・都道府県・選挙区・郵便番号、選挙の党派別の結果、直近の衆議院議員総選挙の候補者ごとの結果、${
        (args.members?.memberships ?? []).some((m) => m.chamberId === CHAMBER_IDS.sangiin)
          ? "衆議院・参議院の議員・会派・委員会・役職（議長・副議長、委員会の役職、内閣の役職）。政党、政党の役職は準備中（空）。"
          : "衆議院の議員・会派・委員会・役職（議長・副議長、委員会の役職、内閣の役職）。参議院の議員・会派・委員会、政党、政党の役職は準備中（空）。"
      }`,
      lastPersonNumber: args.members?.lastPersonNumber ?? 0,
    },
    sources,
    assemblies: [KOKKAI],
    prefectures: districts.prefectures,
    chambers,
    parties: [],
    // 政党への所属は、政党の公式サイトから別の手順で取り込む（決定事項33。各党の返事が来るまで取り込まない）
    partyMemberships: [],
    elections: args.elections?.elections ?? [],
    electionResults: args.elections?.electionResults ?? [],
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
    fundReports: args.members?.fundReports ?? [],
    postal: districts.postal,
    pageLastmod,
  };
}
