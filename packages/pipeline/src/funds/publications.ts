/**
 * 総務省の政治資金のページから、いちばん新しい定期公表の回を見つける（#78）。
 * 「政治資金の取り込み」で回を指定しないときと、夜間の取り込みで新しい回が出たかを確かめるときに使う。
 */
import type { FundReport, PoliticalOrganization } from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { decodePage } from "../sources/soumu-election.ts";
import {
  type FundsPublication,
  parseFundsPublications,
  SOUMU_FUNDS,
} from "../sources/soumu-funds.ts";

export async function latestFundsPublication(
  fetcher: PoliteFetcher,
  repoRoot: string,
): Promise<FundsPublication> {
  const got = await obtain(fetcher, repoRoot, SOUMU_FUNDS.listUrl);
  const [latest] = parseFundsPublications(decodePage(got.body));
  if (!latest) throw new Error("政治資金のページに定期公表の回がありません");
  return latest;
}

/**
 * その回をもう読んだか（総務大臣届出の団体の、その年分の結果が fund-reports.json に1件でもある）。
 * 都道府県届出の団体の結果は数えない（都道府県の公表のほうが早い年に、総務省の回を読んだことにしないように）。
 * 定期公表は年分ごとに1回なので、年分で決める（一覧の出典は「報告書が見つからない」議員がいるときしか残らないので使わない）
 */
export function publicationIngested(
  fundReports: readonly Pick<FundReport, "year" | "orgId">[],
  orgs: readonly Pick<PoliticalOrganization, "id" | "filedWith">[],
  publication: Pick<FundsPublication, "year">,
): boolean {
  const minister = new Set(orgs.filter((o) => o.filedWith.kind === "minister").map((o) => o.id));
  return fundReports.some((r) => r.year === publication.year && minister.has(r.orgId));
}
