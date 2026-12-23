/**
 * 議員に関係する国会議員関係政治団体（決定事項49）のうち、収支報告書を読む団体のまとめ方（決定事項50・51）。
 *
 * 名簿は、議員1人と団体1つの組で1行。報告書は団体に1つなので、読み取り結果は団体ごとに持つ。
 * - 政策研究団体（区分3）は、同じ団体が議員の数だけ並ぶので、届出先と名前が同じものを1つにまとめる
 * - ほかの団体はまとめない（総務大臣届出には、同じ名前の別の団体がある）
 * - 資金管理団体は除く（読み取り結果は fundReports にある）
 */
import type {
  Dataset,
  Manifest,
  PoliticalOrganization,
  RelatedFundReport,
  RelatedOrganization,
} from "@gikai-lens/schema";

export interface RelatedFundTarget {
  /** 読み取り結果の orgId。1人の団体は名簿の行の ID、まとめた団体は related-group-… */
  id: string;
  name: string;
  filedWith: RelatedOrganization["filedWith"];
  /** 政策研究団体（区分3）。複数の議員が関係することがある */
  group: boolean;
  /** 関係する議員（名簿の順） */
  personIds: string[];
}

/** 団体名を比べる形。名簿どうしで、長音の書き方（－・−・ー）と空白が違うことがある */
const comparable = (name: string) =>
  name
    .normalize("NFKC")
    .replace(/\s/g, "")
    .replace(/[-‐‑–—―−]/g, "ー");

/**
 * 資金管理団体の名簿と、国会議員関係政治団体の名簿で、名前が違って載っている同じ団体（運営者が報告書で確かめたもの）。
 * 議員の ID → 国会議員関係政治団体の名簿の名前
 */
const SAME_AS_FUND_ORG: Readonly<Record<string, string>> = { m5: "周平懇和会" };

const officeOf = (f: RelatedOrganization["filedWith"]) =>
  f.kind === "minister" ? "minister" : f.prefCode;

const isFundOrg = (o: RelatedOrganization, own: PoliticalOrganization | undefined) =>
  own !== undefined &&
  officeOf(own.filedWith) === officeOf(o.filedWith) &&
  (comparable(own.name) === comparable(o.name) || SAME_AS_FUND_ORG[o.personId] === o.name);

/** 収支報告書を読む団体（資金管理団体を除く） */
export function relatedFundTargets(
  ds: Pick<Dataset, "relatedOrganizations" | "politicalOrganizations">,
): RelatedFundTarget[] {
  const ownOf = new Map(ds.politicalOrganizations.map((o) => [o.personId, o]));
  const out = new Map<string, RelatedFundTarget>();
  for (const o of ds.relatedOrganizations) {
    if (isFundOrg(o, ownOf.get(o.personId))) continue;
    const group = o.categories.includes("3");
    // 名簿の行の ID の終わりは、届出先と団体名から付けたもの（議員が違っても、同じ団体なら同じ）
    const id = group ? `related-group-${o.id.split("-").at(-1)}` : o.id;
    const seen = out.get(id);
    if (seen) {
      if (!seen.personIds.includes(o.personId)) seen.personIds.push(o.personId);
    } else
      out.set(id, { id, name: o.name, filedWith: o.filedWith, group, personIds: [o.personId] });
  }
  return [...out.values()];
}

export interface RelatedFundItem {
  org: RelatedFundTarget;
  /** その年分の読み取り結果。まだ読み取っていなければ null */
  report: RelatedFundReport | null;
}

/** 議員ページの「ほかの国会議員関係政治団体」に出すもの（決定事項50）。議員ごとの合計は持たない */
export interface MemberRelatedFunds {
  year: number;
  /** 政党の支部・後援会など、その議員に関係する団体 */
  own: RelatedFundItem[];
  /** 政策研究団体（区分3。ほかの議員も関係することがある） */
  groups: RelatedFundItem[];
  /** 名簿の出典 */
  rosterSourceId: string;
}

/** 公開した年分の記録（夜間の取り込みで、前回の manifest から引き継ぐもの） */
export function publishedYearsOf(
  prev: Pick<Manifest, "fundsPublishedYears" | "relatedFundsPublishedYears"> | undefined,
): Pick<Manifest, "fundsPublishedYears" | "relatedFundsPublishedYears"> {
  return {
    ...(prev?.fundsPublishedYears ? { fundsPublishedYears: prev.fundsPublishedYears } : {}),
    ...(prev?.relatedFundsPublishedYears
      ? { relatedFundsPublishedYears: prev.relatedFundsPublishedYears }
      : {}),
  };
}

/**
 * 議員ごとに、出す団体と読み取り結果をまとめる。出さないとき（公開した年分として manifest に記録していない・
 * 資金管理団体の欄が準備中）は null。
 * 公開は、読み取りが一通り終わってから運営者が決める（一部の議員だけに数値が出るのを避けるため。
 * 資金管理団体のように全団体がそろうのを待つと、読めない団体が1つあるだけで出せない）
 */
export function relatedFundsByPerson(
  ds: Pick<Dataset, "relatedOrganizations" | "politicalOrganizations" | "relatedFundReports"> & {
    manifest: Pick<Manifest, "relatedFundsPublishedYears">;
  },
  fundsYear: number | null,
): ((personId: string) => MemberRelatedFunds) | null {
  const rosterSourceId = ds.relatedOrganizations[0]?.sourceId;
  // 資金管理団体の欄が次の年分に進んでも、こちらの次の年分を公開するまでは、前の年分を出し続ける
  const year = Math.max(
    0,
    ...(ds.manifest.relatedFundsPublishedYears ?? []).filter((y) => fundsYear && y <= fundsYear),
  );
  if (year === 0 || !rosterSourceId) return null;
  const reports = new Map(
    ds.relatedFundReports.filter((r) => r.year === year).map((r) => [r.orgId, r]),
  );
  const items = new Map<string, RelatedFundItem[]>();
  for (const org of relatedFundTargets(ds))
    for (const id of org.personIds) {
      const list = items.get(id) ?? [];
      list.push({ org, report: reports.get(org.id) ?? null });
      items.set(id, list);
    }
  return (personId) => {
    const mine = items.get(personId) ?? [];
    return {
      year,
      own: mine.filter((x) => !x.org.group),
      groups: mine.filter((x) => x.org.group),
      rosterSourceId,
    };
  };
}
