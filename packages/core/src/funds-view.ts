/**
 * 議員ページの「政治資金」の欄に何を出すかを決める（docs/plan.md の決定事項31）。
 *
 * - 載せるのは、いまは衆議院議員の資金管理団体だけ（まず衆議院議員の資金管理団体から）。
 * - 衆議院議員全員について、数値があるか、理由つきの「データなし」かが決まるまで、全員「準備中」にする
 *   （届出先によって載る人と載らない人が分かれるのを避けるため。決定事項28と同じ考え方）。
 *   決まっているのは、名簿に資金管理団体がない人と、資金管理団体のその年の読み取り結果
 *   （ok・mismatch・not-found・not-collected）がある人。
 *   都道府県に届け出た団体の報告書をまだ取り込んでいないあいだは、決まっていない。
 * - 載せる年分は、全員が決まっている年分か、一度公開した年分（manifest の fundsPublishedYears）のうち、いちばん新しい年。
 *   次の年分は、全員がそろうまで前の年分を出し続ける
 *   （総務省と都道府県の公表は時期がそろわないので、次の年分が一部だけ入っても、全員を準備中に戻さない）。
 * - 一度公開した年分は、あとから資金管理団体が増えても（名簿が新しくなった・繰り上げ当選など）全員を準備中に戻さず、
 *   その年分の読み取り結果がまだない団体の議員だけを「まだ読み取っていない」（理由つきの「データなし」）にする。
 *   公開した年分は、全員がそろったときに取り込みが記録する（recordFundsPublication）。
 *
 * 画面（apps/web）と、ページの更新日（page-data.ts）の両方がこれを使う。
 * 準備中のあいだは、読み取り結果が変わっても議員ページの中身は変わらない。
 */
import type {
  Dataset,
  FundReport,
  FundReportValues,
  Manifest,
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
  | { kind: "report"; year: number; org: PoliticalOrganization; report: FundReport }
  /** 公開した年分のあとに増えた団体などで、その年の読み取り結果がまだない（理由つきの「データなし」） */
  | { kind: "unread"; year: number; org: PoliticalOrganization };

export interface FundsContext {
  /** 載せる年分（全員が決まっている年分か、公開した年分のうち、いちばん新しい年）。載せられなければ null */
  year: number | null;
  /** 全員を準備中にする理由。載せられるなら null */
  pending: Exclude<FundsPendingWhy, "chamber"> | null;
  /** 準備中のとき、いちばん新しい年分で決まっていない衆議院議員の数（準備中の理由の説明用） */
  undetermined: number;
  /** そのうち、都道府県の選挙管理委員会に届け出た団体の人 */
  undeterminedPrefecture: number;
  orgByPerson: Map<string, PoliticalOrganization>;
  /** 載せる年分の読み取り結果（団体の ID → 結果） */
  reportByOrg: Map<string, FundReport>;
  /** 名簿の出典（名簿にない議員の「データなし」の出典） */
  orgListSourceId: string | null;
}

type FundsInput = Pick<Dataset, "memberships" | "politicalOrganizations" | "fundReports"> & {
  manifest?: Pick<Manifest, "fundsPublishedYears">;
};

export function fundsContext(ds: FundsInput, refDate: string): FundsContext {
  const orgByPerson = new Map(
    ds.politicalOrganizations
      .filter((o) => o.kind === "fund-management")
      .map((o) => [o.personId, o] as const),
  );
  const orgListSourceId = ds.politicalOrganizations[0]?.sourceId ?? null;
  const base = { orgByPerson, orgListSourceId };
  const pendingNone = {
    ...base,
    year: null,
    reportByOrg: new Map<string, FundReport>(),
    pending: "none" as const,
    undetermined: 0,
    undeterminedPrefecture: 0,
  };
  const years = [...new Set(ds.fundReports.map((r) => r.year))].sort((a, b) => b - a);
  if (years.length === 0 || ds.politicalOrganizations.length === 0) return pendingNone;
  const current = FUNDS_CHAMBER_IDS.flatMap((c) => currentMemberships(ds, c, refDate));
  /** その年分の読み取り結果と、決まっていない人の数 */
  const tally = (year: number) => {
    const reportByOrg = new Map(
      ds.fundReports.filter((r) => r.year === year).map((r) => [r.orgId, r] as const),
    );
    let undetermined = 0;
    let undeterminedPrefecture = 0;
    for (const m of current) {
      const org = orgByPerson.get(m.personId);
      if (org && !reportByOrg.has(org.id)) {
        undetermined++;
        if (org.filedWith.kind === "prefecture") undeterminedPrefecture++;
      }
    }
    return { reportByOrg, undetermined, undeterminedPrefecture };
  };
  const published = new Set(ds.manifest?.fundsPublishedYears ?? []);
  for (const year of years) {
    const t = tally(year);
    if (t.undetermined === 0 || published.has(year)) return { ...base, ...t, year, pending: null };
  }
  // どの年分もそろっていない：いちばん新しい年分で、決まっていない人を数える
  const latest = tally(years[0] ?? 0);
  return {
    ...base,
    year: null,
    reportByOrg: new Map(),
    pending: "incomplete",
    undetermined: latest.undetermined,
    undeterminedPrefecture: latest.undeterminedPrefecture,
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
  // 公開した年分のあとに増えた団体と、元議員で読み取り結果のない人
  if (!report) return { kind: "unread", year: ctx.year, org };
  return { kind: "report", year: ctx.year, org, report };
}

/**
 * 公開した年分の記録を更新する：いま数値を出せる年分（全員がそろった年分）が記録になければ足す。
 * 取り込み（夜間の取り込み・政治資金の取り込み）が書き出す前に使う。変わらなければ、渡したものをそのまま返す
 */
export function recordFundsPublication<T extends FundsInput & { manifest: Manifest }>(
  ds: T,
  refDate: string,
): T {
  const prev = ds.manifest.fundsPublishedYears ?? [];
  const { year } = fundsContext(ds, refDate);
  if (year === null || prev.includes(year)) return ds;
  return {
    ...ds,
    manifest: { ...ds.manifest, fundsPublishedYears: [...prev, year].sort((a, b) => a - b) },
  };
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
