/** 政党交付金の表示（決定事項75）：項目の名前・金額の書き方・並べ方。順位・増減・評価は出さない */
import {
  type Party,
  SUBSIDY_ITEMS,
  type SubsidyItem,
  type SubsidyParty,
  type SubsidySpending,
} from "@gikai-lens/schema";
import { ds } from "./data.ts";
import { formatYen, fundsYearLabel, shareOf } from "./funds.ts";

/** 資料に「不明」と書かれている金額（「データなし」ではなく、資料のとおりに書く） */
export const UNKNOWN_TEXT = "不明";

export const SUBSIDY_LABEL: Readonly<Record<SubsidyItem, string>> = {
  personnel: "人件費",
  utilities: "光熱水費",
  supplies: "備品・消耗品費",
  office: "事務所費",
  organization: "組織活動費",
  election: "選挙関係費",
  publication: "機関紙誌の発行事業費",
  publicity: "宣伝事業費",
  fundraising: "政治資金パーティー開催事業費",
  otherBusiness: "その他の事業費",
  research: "調査研究費",
  donation: "寄附金",
  other: "その他の経費",
};

/** 千円単位の金額を、1万円未満を四捨五入して書く（「131億6,243万円」）。1万円に満たない額は千円のまま */
export function formatThousands(n: number | null): string {
  if (n === null) return UNKNOWN_TEXT;
  if (n < 10) return formatYen(n * 1000);
  return formatYen(Math.round(n / 10) * 10_000);
}

export interface SubsidyItemRow {
  key: SubsidyItem;
  label: string;
  both: number | null;
  headquarters: number | null;
  branches: number | null;
  /** 支出の総額に対する割合（不明なら null） */
  share: number | null;
}

/** 使い道の項目。並びはどの党も資料の順で、支出のない項目は出さない */
export function subsidyItemRows(p: SubsidyParty): SubsidyItemRow[] {
  const at = (s: SubsidySpending, k: SubsidyItem) => s.items[k] ?? null;
  return SUBSIDY_ITEMS.flatMap((key) => {
    const both = at(p.both, key);
    if (both === 0) return [];
    return [
      {
        key,
        label: SUBSIDY_LABEL[key],
        both,
        headquarters: at(p.headquarters, key),
        branches: at(p.branches, key),
        share: both === null || p.both.total === null ? null : shareOf(both, p.both.total),
      },
    ];
  });
}

export const partySubsidies = ds.partySubsidies ?? null;
export const subsidyYearLabel = partySubsidies ? fundsYearLabel(partySubsidies.year) : "";

export const subsidyOf = (party: Party): SubsidyParty | null =>
  partySubsidies?.parties.find((x) => x.partyId === party.id) ?? null;

export interface SubsidyListRow {
  row: SubsidyParty;
  /** いまの政党（一覧にないときは null） */
  party: Party | null;
}

/** 一覧の並び：いまの政党は政党の一覧と同じ五十音順、そのあとに、ほかの団体を資料の順で */
export function subsidyList(): { current: SubsidyListRow[]; others: SubsidyListRow[] } {
  const current = ds.parties.flatMap((party) => {
    const row = subsidyOf(party);
    return row ? [{ row, party }] : [];
  });
  const others = (partySubsidies?.parties ?? [])
    .filter((row) => row.partyId === null)
    .map((row) => ({ row, party: null }));
  return { current, others };
}

/** 資料の表にない、いまの政党 */
export const partiesWithoutSubsidy = (): Party[] =>
  partySubsidies ? ds.parties.filter((p) => subsidyOf(p) === null) : [];
