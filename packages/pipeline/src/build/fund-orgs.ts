/**
 * 議員の資金管理団体（総務省の政治団体名簿「現職国会議員の資金管理団体一覧」。docs/plan.md の決定事項31）を取り込む。
 * 名簿のページからリンクの名前で PDF を見つけて読み、いまの衆議院議員に結び付ける
 */
import type {
  District,
  Membership,
  Person,
  PoliticalOrganization,
  Source,
} from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { buildFundOrgs, type FundOrgs } from "../normalize/fund-orgs.ts";
import { decodePage } from "../sources/soumu-election.ts";
import {
  FUND_ORG_LIST,
  findFundOrgListLink,
  parseFundOrgList,
} from "../sources/soumu-fund-orgs.ts";
import { readPdf } from "../util/pdf.ts";

export const FUND_ORG_SOURCE_ID = "src-soumu-fund-org-list";

export async function buildFundOrgsFromSite(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: { people: Person[]; memberships: Membership[]; districts: District[] },
): Promise<FundOrgs & { sources: Source[]; listTitle: string }> {
  const page = await obtain(fetcher, repoRoot, FUND_ORG_LIST.pageUrl);
  const link = findFundOrgListLink(decodePage(page.body), FUND_ORG_LIST.pageUrl);
  const pdf = await obtain(fetcher, repoRoot, link.url);
  const parsed = parseFundOrgList(readPdf(pdf.body));
  const built = buildFundOrgs({
    rows: parsed.rows,
    people: ctx.people,
    memberships: ctx.memberships,
    districts: ctx.districts,
    sourceId: FUND_ORG_SOURCE_ID,
  });
  const listTitle = `政治団体名簿「${link.label}」`;
  const source: Source = {
    id: FUND_ORG_SOURCE_ID,
    url: link.url,
    title: listTitle,
    publisher: FUND_ORG_LIST.publisher,
    retrievedAt: pdf.retrievedOn,
    raw: pdf.snapshot,
    licenseId: "pdl-1.0",
  };
  return {
    ...built,
    problems: [...parsed.problems, ...built.problems],
    // 結び付いた団体がなければ、出典も載せない（使われていない出典はデータの検証で止まる）
    sources: built.orgs.length > 0 ? [source] : [],
    listTitle,
  };
}

/**
 * 取り込みの結果。fallback があれば、取り込みに失敗して前回のデータのまま進んだ（その理由）。
 * notes は、人が確かめてほしい注意（夜間の取り込みの Pull Request の差分の報告に出す）
 */
export type FundOrgsOutcome = {
  orgs: PoliticalOrganization[];
  sources: Source[];
  notes: string[];
  fallback: string | null;
  summary: string | null;
};

/**
 * 議員の資金管理団体を取り込む。まだ画面に出していないので、取り込みに失敗しても止めず、
 * 前回のデータ（いまの議員の分だけ）と前回の出典のまま進む（議員や役職の更新を止めない）。
 * 失敗は fallback で返す（夜間の取り込みは最後に実行を失敗にする。差分がなく Pull Request ができない晩にも気づけるように）
 */
export async function buildFundOrgsOrKeepPrevious(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: { people: Person[]; memberships: Membership[]; districts: District[] },
  prev: { orgs: PoliticalOrganization[]; sources: Source[] } | null,
): Promise<FundOrgsOutcome> {
  const keepPrevious = (reason: string): FundOrgsOutcome => {
    const currentIds = new Set(ctx.people.map((p) => p.id));
    const orgs = (prev?.orgs ?? []).filter((o) => currentIds.has(o.personId));
    const sources =
      orgs.length > 0 ? (prev?.sources ?? []).filter((s) => s.id === FUND_ORG_SOURCE_ID) : [];
    const message = `議員の資金管理団体の取り込みに失敗したので、前回のデータのまま（${orgs.length}人）にした。名簿のページや PDF の形が変わっていないか確かめる：${reason}`;
    return { orgs, sources, notes: [message], fallback: message, summary: null };
  };
  try {
    const fo = await buildFundOrgsFromSite(fetcher, repoRoot, ctx);
    if (fo.problems.length > 0) return keepPrevious(fo.problems.slice(0, 5).join(" / "));
    const minister = fo.orgs.filter((o) => o.filedWith.kind === "minister").length;
    return {
      orgs: fo.orgs,
      sources: fo.sources,
      notes: fo.warnings.map((w) => `議員の資金管理団体：${w}`),
      fallback: null,
      summary: `議員の資金管理団体（${fo.listTitle}）：衆議院議員 ${fo.orgs.length}人（総務大臣届出 ${minister}・都道府県届出 ${fo.orgs.length - minister}）、名簿にない衆議院議員 ${fo.withoutOrg.length}人、参議院議員の行 ${fo.skippedSangiin}（まだ使わない。政治資金は、まず衆議院議員の資金管理団体から）`,
    };
  } catch (e) {
    return keepPrevious(e instanceof Error ? (e.message.split("\n")[0] ?? "") : String(e));
  }
}
