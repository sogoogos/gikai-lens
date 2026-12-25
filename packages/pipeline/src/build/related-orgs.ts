/**
 * 議員に関係する国会議員関係政治団体（総務省の政治団体名簿。docs/plan.md の決定事項49）を取り込む。
 * 資金管理団体（fund-orgs.ts）と同じ名簿のページから、別の PDF を読む
 */
import type { District, Membership, Person, RelatedOrganization, Source } from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { buildRelatedOrgs } from "../normalize/related-orgs.ts";
import { decodePage } from "../sources/soumu-election.ts";
import { FUND_ORG_LIST, findFundOrgListLink } from "../sources/soumu-fund-orgs.ts";
import { parseRelatedOrgList, RELATED_ORG_LIST } from "../sources/soumu-related-orgs.ts";
import { readPdf } from "../util/pdf.ts";

export const RELATED_ORG_SOURCE_ID = "src-soumu-related-org-list";

export type RelatedOrgsOutcome = {
  orgs: RelatedOrganization[];
  sources: Source[];
  /** 人が確かめてほしい注意（夜間の Pull Request の本文に出す） */
  notes: string[];
  /** 取り込みに失敗して、前回のデータのまま進んだ理由 */
  fallback: string | null;
  summary: string | null;
};

/**
 * 取り込む。失敗しても夜間の取り込み全体は止めず、前回のデータ（いまのデータにいる人の分だけ）のまま進む。
 * 前回より議員の数が半分より少なくなったときも、名簿か結び付けがおかしいとみて、前回のままにする
 */
export async function buildRelatedOrgsOrKeepPrevious(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: { people: Person[]; memberships: Membership[]; districts: District[] },
  prev: { orgs: RelatedOrganization[]; sources: Source[] } | null,
): Promise<RelatedOrgsOutcome> {
  const keepPrevious = (reason: string): RelatedOrgsOutcome => {
    const currentIds = new Set(ctx.people.map((p) => p.id));
    const orgs = (prev?.orgs ?? []).filter((o) => currentIds.has(o.personId));
    const sources =
      orgs.length > 0 ? (prev?.sources ?? []).filter((s) => s.id === RELATED_ORG_SOURCE_ID) : [];
    const message = `議員に関係する政治団体（名簿）の取り込みに失敗したので、前回のデータのまま（${orgs.length}団体）にした。名簿のページや PDF の形が変わっていないか確かめる：${reason}`;
    return { orgs, sources, notes: [message], fallback: message, summary: null };
  };
  try {
    const page = await obtain(fetcher, repoRoot, FUND_ORG_LIST.pageUrl);
    const link = findFundOrgListLink(
      decodePage(page.body),
      FUND_ORG_LIST.pageUrl,
      RELATED_ORG_LIST.linkLabel,
      "国会議員関係政治団体の一覧",
    );
    const pdf = await obtain(fetcher, repoRoot, link.url);
    const parsed = parseRelatedOrgList(readPdf(pdf.body));
    const built = buildRelatedOrgs({
      members: parsed.members,
      ...ctx,
      sourceId: RELATED_ORG_SOURCE_ID,
    });
    const problems = [...parsed.problems, ...built.problems];
    if (problems.length > 0) return keepPrevious(problems.slice(0, 5).join(" / "));
    const before = new Set((prev?.orgs ?? []).map((o) => o.personId)).size;
    if (built.matchedMembers * 2 < before)
      return keepPrevious(`団体のある議員が ${before}人から ${built.matchedMembers}人に減った`);
    const source: Source = {
      id: RELATED_ORG_SOURCE_ID,
      url: link.url,
      title: `政治団体名簿「${link.label}」`,
      publisher: FUND_ORG_LIST.publisher,
      retrievedAt: pdf.retrievedOn,
      raw: pdf.snapshot,
      licenseId: "pdl-1.0",
    };
    const minister = built.orgs.filter((o) => o.filedWith.kind === "minister").length;
    return {
      orgs: built.orgs,
      sources: built.orgs.length > 0 ? [source] : [],
      // 選挙区が合わない結び付けと、補えない外字を本文に出す。結び付かない議員・補えた外字は毎晩同じものが出るので、ログにだけ書く
      // （増えた・減った団体は、差分の報告に出る）
      notes: [...built.mismatches, ...built.unfilled].map((w) => `議員に関係する政治団体：${w}`),
      fallback: null,
      summary: [
        `議員に関係する政治団体（政治団体名簿「${link.label}」）：衆議院議員 ${built.matchedMembers}人・${built.orgs.length}団体（総務大臣届出 ${minister}・都道府県届出 ${built.orgs.length - minister}）、参議院議員 ${built.skippedSangiin}人の分はまだ使わない`,
        ...built.warnings.map((w) => `  ${w}`),
      ].join("\n"),
    };
  } catch (e) {
    return keepPrevious(e instanceof Error ? (e.message.split("\n")[0] ?? "") : String(e));
  }
}
