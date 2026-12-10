/**
 * 総務省の政治資金のページから、いちばん新しい定期公表の回を見つける（#78）。
 * 「政治資金の取り込み」で回を指定しないときと、夜間の取り込みで新しい回が出たかを確かめるときに使う。
 */
import type { Source } from "@gikai-lens/schema";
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

/** その回の一覧をもう読んだか（読んだ回の一覧の出典が sources.json にある） */
export function publicationIngested(sources: readonly Source[], publication: string): boolean {
  const url = SOUMU_FUNDS.indexUrl(publication);
  return sources.some((s) => s.id.startsWith("src-soumu-fund-reports-") && s.url === url);
}
