/**
 * 資金管理団体のほかの国会議員関係政治団体（政党の支部・後援会・政策研究団体）の収支報告書を読む（#197・決定事項50・51）。
 *
 * 読み取りと照合は、資金管理団体と同じもの（build/funds.ts）を使う。違うのは次の点：
 * - 結果は団体ごと（複数の議員が関係する政策研究団体も、1回だけ読む）。出典の ID も団体ごと
 * - 団体名だけでは別の団体と取り違えるおそれがあるものは、報告書の表紙に議員の氏名があるかを確かめてから読む
 */
import { join } from "node:path";
import { type RelatedFundTarget, relatedFundTargets } from "@gikai-lens/core";
import type {
  Dataset,
  FundReport,
  PoliticalOrganization,
  RelatedFundReport,
  Source,
} from "@gikai-lens/schema";
import { ocr, type Psm, type ReportPdf, renderPage } from "../funds/ocr.ts";
import { comparableName } from "../util/japanese-name.ts";
import {
  buildFundReports,
  type FoundReport,
  type FundsContext,
  type FundsOffice,
  type FundsResult,
  type Verified,
} from "./funds.ts";

/** 出典の ID のはじめ（資金管理団体の報告書の出典と分ける） */
const SOURCE_PREFIX = "src-related-";

const asFundReport = (r: RelatedFundReport, personId: string): FundReport => ({ ...r, personId });
const asRelated = ({ personId: _, ...r }: FundReport): RelatedFundReport => ({
  ...r,
  id: `related-${r.id}`,
});

/** 出典の ID を団体ごとにする（探し方は議員ごとの ID を付けるので、1人に複数の団体があると重なる） */
function relatedOffice(office: FundsOffice): FundsOffice {
  return {
    ...office,
    what: office.what.replace("資金管理団体", "政党の支部・後援会など（資金管理団体を除く）"),
    locate: async (org, personName) => {
      const hit = await office.locate(org, personName);
      if (hit.kind === "unresolved") return hit;
      const id =
        hit.kind === "found"
          ? `${SOURCE_PREFIX}fund-report-${office.year}-${org.id}`
          : hit.source.id.replace(/^src-/, SOURCE_PREFIX);
      return { ...hit, source: { ...hit.source, id } };
    },
  };
}

const nameParts = (personName: string) =>
  personName
    .split(/[\s　]+/)
    .map(comparableName)
    .filter((p) => p.length > 0);

/**
 * 団体名から、その議員の団体と分かるか。
 *   full：政党の支部か、氏名の全部が入っている
 *   part：姓か名（2字以上）だけが入っている（同じ姓の別の人の団体かもしれない）
 *   none：入っていない（「○○会」のような一般的な名前。同じ届出先に、同じ名前の別の団体があるかもしれない）
 */
export function nameIdentifies(orgName: string, personName: string): "full" | "part" | "none" {
  if (/支部(?:連合会)?$/.test(orgName)) return "full";
  const org = comparableName(orgName.normalize("NFKC"));
  if (org.includes(comparableName(personName))) return "full";
  return nameParts(personName).some((p) => [...p].length >= 2 && org.includes(p)) ? "part" : "none";
}

/**
 * 表紙の文字に、議員の氏名があるか。
 *   exact：氏名がそのままある。姓と名が離れて読まれたときは、どちらも2字以上で、両方あればよい
 *   near：4字以上の氏名で、1字だけ違う（読み違いか、親子などの別の人。人が確かめる）
 */
export function coverNames(text: string, personName: string): "exact" | "near" | "none" {
  const t = comparableName(text);
  const name = comparableName(personName);
  if (name && t.includes(name)) return "exact";
  const parts = nameParts(personName);
  if (parts.length === 2 && parts.every((p) => [...p].length >= 2 && t.includes(p))) return "exact";
  const [chars, n] = [[...t], [...name]];
  if (n.length < 4) return "none";
  for (let i = 0; i + n.length <= chars.length; i++)
    if (n.filter((c, j) => chars[i + j] !== c).length === 1) return "near";
  return "none";
}

/** 表紙を読む解像度と分け方。氏名が見つかるまで順に試す */
const COVER_LOOKS: readonly [dpi: number, psm: Psm][] = [
  [200, "3"],
  [300, "6"],
  [300, "3"],
  [250, "3"],
];

export type CoverReader = (pdf: ReportPdf, dir: string, dpi: number, psm: Psm) => Promise<string>;

/** 表紙（1ページ目）を手元の OCR で読む。文字は、氏名があるかを見るためだけに使い、保存も出力もしない */
const readCover: CoverReader = async (pdf, dir, dpi, psm) => {
  const png = await renderPage(pdf, 1, dpi, join(dir, `cover-${dpi}`));
  return (await ocr(png, psm)).lines.map((l) => l.text).join("");
};

/**
 * 読む前の確かめ。stop なら読まない（Claude には送らず、記録もしない）。
 * caution なら読むが、Pull Request に書いて人が確かめる
 */
export async function checkCover(
  args: {
    target: Pick<RelatedFundTarget, "group" | "name" | "filedWith">;
    personName: string;
    hit: Pick<FoundReport, "picked">;
    pdf: ReportPdf;
    dir: string;
  },
  read: CoverReader = readCover,
): Promise<Verified | null> {
  const { target, personName, hit } = args;
  // 総務省の一覧は議員の氏名でも照合している。政策研究団体は議員1人の団体ではない。運営者が確かめたものは確かめ直さない
  if (target.filedWith.kind === "minister" || target.group || hit.picked) return null;
  const byName = nameIdentifies(target.name, personName);
  if (byName === "full") return null;
  let near = false;
  for (const [dpi, psm] of COVER_LOOKS) {
    // 1つの読み方で道具が落ちても、次の読み方で試す
    const seen = coverNames(await read(args.pdf, args.dir, dpi, psm).catch(() => ""), personName);
    if (seen === "exact") return null;
    near ||= seen === "near";
  }
  if (near) return { caution: "表紙の氏名が、議員の氏名と1字違って読めた" };
  if (byName === "part")
    return { caution: "団体名に姓か名だけが入っていて、表紙に議員の氏名を確かめられなかった" };
  return {
    stop: "報告書の表紙に議員の氏名を確かめられない（同じ名前の別の団体かもしれない。人が報告書を見て、合っていれば sources/pref-funds.ts の picks に足す）",
  };
}

export interface RelatedFundsResult extends Omit<FundsResult, "reports"> {
  reports: RelatedFundReport[];
}

/**
 * ほかの国会議員関係政治団体と読み取り結果を、資金管理団体と同じ形にする（読み取りと、差し替えの確かめに使う）。
 * 団体に議員を1人あてるのは、氏名での照合・--only・知らせの文のためで、結果には残さない
 */
export function relatedAsFunds(
  ds: Pick<
    Dataset,
    "memberships" | "relatedOrganizations" | "politicalOrganizations" | "relatedFundReports"
  >,
  only?: ReadonlySet<string>,
): {
  targets: Map<string, RelatedFundTarget>;
  orgs: PoliticalOrganization[];
  reports: FundReport[];
} {
  const current = new Set(ds.memberships.filter((m) => m.to === null).map((m) => m.personId));
  const targets = new Map(relatedFundTargets(ds).map((t) => [t.id, t]));
  // いま在職の人（--only があれば、その中の人）
  const personOf = (t: RelatedFundTarget) =>
    t.personIds.find((p) => only?.has(p) && current.has(p)) ??
    t.personIds.find((p) => current.has(p)) ??
    t.personIds[0] ??
    "";
  return {
    targets,
    orgs: [...targets.values()].map((t) => ({
      id: t.id,
      personId: personOf(t),
      kind: "fund-management",
      name: t.name,
      filedWith: t.filedWith,
      sourceId: "",
    })),
    reports: ds.relatedFundReports.map((r) => {
      const t = targets.get(r.orgId);
      return asFundReport(r, t ? personOf(t) : "");
    }),
  };
}

/** relatedAsFunds の団体か（資金管理団体の ID と見分ける） */
export const isRelatedOrgId = (orgId: string) => orgId.startsWith("related-");

export async function buildRelatedFundReports(
  ds: Dataset,
  ctx: Omit<FundsContext, "verify">,
  read?: CoverReader,
): Promise<RelatedFundsResult> {
  const { targets, orgs, reports } = relatedAsFunds(ds, ctx.only);
  const people = new Map(ds.people.map((p) => [p.id, p.name.value ?? ""]));
  const result = await buildFundReports(
    {
      ...ds,
      politicalOrganizations: orgs,
      // 資金管理団体の報告書も渡す（同じ PDF に当たったら、取り違えとして止まる）
      fundReports: [...ds.fundReports, ...reports],
    },
    {
      ...ctx,
      office: relatedOffice(ctx.office),
      verify: async ({ org, hit, pdf, dir }) => {
        const target = targets.get(org.id);
        if (!target) throw new Error(`団体がない：${org.id}`);
        const personName = people.get(org.personId) ?? "";
        return checkCover({ target, personName, hit, pdf, dir }, read);
      },
    },
  );
  return { ...result, reports: result.reports.map(asRelated) };
}

/** 読み取った結果を、前の結果と合わせる。使われなくなった出典は除く */
export function mergeRelatedFundReports(
  prev: Pick<Dataset, "relatedFundReports" | "sources">,
  result: Pick<RelatedFundsResult, "reports" | "sources">,
): Pick<Dataset, "relatedFundReports" | "sources"> {
  const replaced = new Set(result.reports.map((r) => r.id));
  const relatedFundReports = [
    ...prev.relatedFundReports.filter((r) => !replaced.has(r.id)),
    ...result.reports,
  ].sort((a, b) => (a.id < b.id ? -1 : 1));
  return { relatedFundReports, sources: relatedSources(prev, relatedFundReports, result.sources) };
}

/** 夜間の取り込み：団体がなくなった（名簿から消えた・資金管理団体になった）結果を除いて引き継ぐ */
export function keepRelatedFundReports(
  prev: Pick<Dataset, "relatedFundReports" | "sources"> | null,
  now: Pick<Dataset, "relatedOrganizations" | "politicalOrganizations">,
): { reports: RelatedFundReport[]; sources: Source[]; dropped: number } {
  const ids = new Set(relatedFundTargets(now).map((t) => t.id));
  const all = prev?.relatedFundReports ?? [];
  const reports = all.filter((r) => ids.has(r.orgId));
  const used = new Set(reports.map((r) => r.sourceId));
  return {
    reports,
    sources: (prev?.sources ?? []).filter((s) => used.has(s.id)),
    dropped: all.length - reports.length,
  };
}

function relatedSources(
  prev: Pick<Dataset, "sources">,
  reports: readonly RelatedFundReport[],
  fresh: readonly Source[],
): Source[] {
  const used = new Set(reports.map((r) => r.sourceId));
  const add = [...new Map(fresh.map((s) => [s.id, s])).values()].filter((s) => used.has(s.id));
  const replaced = new Set(add.map((s) => s.id));
  return [...prev.sources.filter((s) => !replaced.has(s.id)), ...add].filter(
    (s) => !s.id.startsWith(SOURCE_PREFIX) || used.has(s.id),
  );
}
