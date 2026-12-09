/**
 * 議員の資金管理団体（総務省の政治団体名簿「現職国会議員の資金管理団体一覧」。docs/plan.md の決定事項31）を取り込む。
 * 名簿のページからリンクの名前で PDF を見つけて読み、いまの衆議院議員に結び付ける
 */
import type { District, Membership, Person, Source } from "@gikai-lens/schema";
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
