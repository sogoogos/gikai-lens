/**
 * 総務省の政治資金のページから、いちばん新しい定期公表の回を見つける（#78）。
 * 「政治資金の取り込み」で回を指定しないときと、夜間の取り込みで新しい回が出たかを確かめるときに使う。
 */
import type { FundReport } from "@gikai-lens/schema";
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
 * その回をもう読んだか（その年分の結果が fund-reports.json に1件でもある）。
 * 定期公表は年分ごとに1回なので、年分で決める（一覧の出典は「報告書が見つからない」議員がいるときしか残らないので使わない）
 */
export function publicationIngested(
  fundReports: readonly Pick<FundReport, "year">[],
  publication: Pick<FundsPublication, "year">,
): boolean {
  return fundReports.some((r) => r.year === publication.year);
}
