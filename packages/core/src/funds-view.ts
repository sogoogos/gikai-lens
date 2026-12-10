/**
 * 議員ページの「政治資金」の欄に何を出すかを決める（docs/plan.md の決定事項31）。
 *
 * - 載せるのは、いまは衆議院議員の資金管理団体だけ（まず衆議院議員の資金管理団体から）。
 * - 衆議院議員全員について、数値があるか、理由つきの「データなし」かが決まるまで、全員「準備中」にする
 *   （届出先によって載る人と載らない人が分かれるのを避けるため。決定事項28と同じ考え方）。
 *   決まっているのは、名簿に資金管理団体がない人と、資金管理団体のその年の読み取り結果（ok・mismatch・not-found）がある人。
 *   都道府県に届け出た団体の報告書をまだ取り込んでいないあいだは、決まっていない。
 *
 * 画面（apps/web）と、ページの更新日（page-data.ts）の両方がこれを使う。
 * 準備中のあいだは、読み取り結果が変わっても議員ページの中身は変わらない。
 */
import type {
  Dataset,
  FundReport,
  FundReportValues,
  Membership,
  PoliticalOrganization,
} from "@gikai-lens/schema";
import { currentMemberships } from "./dataset-helpers.ts";

/** 政治資金を載せる院（決定事項31：まず衆議院議員の資金管理団体から） */
export const FUNDS_CHAMBER_IDS: readonly string[] = ["kokkai-shugiin"];

/** 準備中の理由 */
export type FundsPendingWhy =
  /** この院の議員の分は、まだ取り込む対象にしていない */
  | "chamber"
  /** 読み取り結果も議員の政治団体もない */
  | "none"
  /** 衆議院議員のうち、数値か理由つきの「データなし」かが決まっていない人がいる */
  | "incomplete";

export type MemberFunds =
  | { kind: "pending"; why: FundsPendingWhy }
  /** 名簿（現職国会議員の資金管理団体一覧）に、この議員の資金管理団体がない。sourceId は名簿 */
  | { kind: "no-org"; year: number; sourceId: string }
  /** 資金管理団体の、その年の読み取り結果（ok なら数値を載せる。ほかは理由つきの「データなし」） */
  | { kind: "report"; year: number; org: PoliticalOrganization; report: FundReport };

export interface FundsContext {
  /** 載せる年分（読み取り結果のうちいちばん新しい年）。なければ null */
  year: number | null;
  /** 全員を準備中にする理由。載せられるなら null */
  pending: Exclude<FundsPendingWhy, "chamber"> | null;
  /** 決まっていない衆議院議員の数（準備中の理由の説明用） */
  undetermined: number;
  /** そのうち、都道府県の選挙管理委員会に届け出た団体の人 */
  undeterminedPrefecture: number;
  orgByPerson: Map<string, PoliticalOrganization>;
  reportByOrg: Map<string, FundReport>;
  /** 名簿の出典（名簿にない議員の「データなし」の出典） */
  orgListSourceId: string | null;
}

export function fundsContext(
  ds: Pick<Dataset, "memberships" | "politicalOrganizations" | "fundReports">,
  refDate: string,
): FundsContext {
  const years = ds.fundReports.map((r) => r.year);
  const year = years.length > 0 ? Math.max(...years) : null;
  const orgByPerson = new Map(
    ds.politicalOrganizations
      .filter((o) => o.kind === "fund-management")
      .map((o) => [o.personId, o] as const),
  );
  const reportByOrg = new Map(
    ds.fundReports.filter((r) => r.year === year).map((r) => [r.orgId, r] as const),
  );
  const orgListSourceId = ds.politicalOrganizations[0]?.sourceId ?? null;
  const base = { year, orgByPerson, reportByOrg, orgListSourceId };
  if (year === null || ds.politicalOrganizations.length === 0)
    return { ...base, pending: "none", undetermined: 0, undeterminedPrefecture: 0 };
  let undetermined = 0;
  let undeterminedPrefecture = 0;
  for (const chamberId of FUNDS_CHAMBER_IDS) {
    for (const m of currentMemberships(ds, chamberId, refDate)) {
      const org = orgByPerson.get(m.personId);
      if (org && !reportByOrg.has(org.id)) {
        undetermined++;
        if (org.filedWith.kind === "prefecture") undeterminedPrefecture++;
      }
    }
  }
  return {
    ...base,
    pending: undetermined > 0 ? "incomplete" : null,
    undetermined,
    undeterminedPrefecture,
  };
}

/** 議員ページの政治資金の欄。chamberId は議員ページを置く院（いちばん新しい在職先） */
export function memberFunds(ctx: FundsContext, personId: string, chamberId: string): MemberFunds {
  if (!FUNDS_CHAMBER_IDS.includes(chamberId)) return { kind: "pending", why: "chamber" };
  if (ctx.pending !== null || ctx.year === null)
    return { kind: "pending", why: ctx.pending ?? "none" };
  const org = ctx.orgByPerson.get(personId);
  if (!org) {
    return ctx.orgListSourceId
      ? { kind: "no-org", year: ctx.year, sourceId: ctx.orgListSourceId }
      : { kind: "pending", why: "none" };
  }
  const report = ctx.reportByOrg.get(org.id);
  // いまの議員は全員決まっている（そうでなければ全員準備中）。元議員で読み取り結果のない人だけ、ここに来る
  if (!report) return { kind: "pending", why: "incomplete" };
  return { kind: "report", year: ctx.year, org, report };
}

/** 議員ページを置く院（いちばん新しい在職先。apps/web の primaryMembership と同じ決め方） */
export function primaryChamberOf(memberships: Membership[]): string | null {
  const latest = [...memberships].sort((a, b) => (a.from < b.from ? 1 : -1))[0];
  return latest?.chamberId ?? null;
}

/**
 * 載せる数値の内訳が、報告書の合計と合っているか（合わない式の名前を返す）。
 * 取り込みの照合（pipeline の funds/reconcile.ts）と同じ式を、保存した形で確かめ直す
 * （画面の内訳の図の合計が、報告書に書かれた合計と食い違わないように）
 */
export function fundValuesProblems(v: FundReportValues): string[] {
  const out: string[] = [];
  const eq = (label: string, stated: number, computed: number) => {
    if (stated !== computed) out.push(`${label}（${stated} ≠ ${computed}）`);
  };
  const s = v.summary;
  eq(
    "収入総額 = 前年からの繰越 + 本年の収入",
    s.incomeTotal,
    s.carriedFromLastYear + s.incomeThisYear,
  );
  eq("翌年への繰越 = 収入総額 − 支出総額", s.carriedToNextYear, s.incomeTotal - s.expenditureTotal);
  const d = v.income.donations;
  eq(
    "寄附の小計 = 個人 + 法人その他の団体 + 政治団体",
    d.subtotal,
    d.individual + d.corporate + d.politicalOrg,
  );
  eq("寄附の合計 = 小計 + 政党匿名寄附", d.total, d.subtotal + d.partyAnonymous);
  const i = v.income;
  eq(
    "本年の収入 = 党費・会費 + 寄附 + 事業 + 借入金 + 交付金 + その他",
    s.incomeThisYear,
    i.membershipFees + d.total + i.business + i.loans + i.grants + i.other,
  );
  const o = v.expenditure.ordinary;
  eq("経常経費の小計 = 4項目の和", o.subtotal, o.personnel + o.utilities + o.supplies + o.office);
  const p = v.expenditure.political;
  const b = p.business;
  eq("事業費 = 4項目の和", b.total, b.publication + b.advertising + b.fundraisingParty + b.other);
  eq(
    "政治活動費の小計 = 6項目の和",
    p.subtotal,
    p.organization + p.election + b.total + p.research + p.donationsGrants + p.other,
  );
  eq("支出の合計 = 経常経費 + 政治活動費", v.expenditure.total, o.subtotal + p.subtotal);
  eq("収支の総括表の支出総額 = 支出の合計", s.expenditureTotal, v.expenditure.total);
  return out;
}
