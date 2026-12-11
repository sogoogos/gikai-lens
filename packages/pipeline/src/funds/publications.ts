/**
 * 総務省の政治資金のページから、いちばん新しい定期公表の回を見つける（#78）。
 * 「政治資金の取り込み」で回を指定しないときと、夜間の取り込みで新しい回が出たかを確かめるときに使う。
 */
import { fundsContext } from "@gikai-lens/core";
import type { Dataset, FundReport } from "@gikai-lens/schema";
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

type FundsData = Pick<
  Dataset,
  "manifest" | "memberships" | "politicalOrganizations" | "fundReports"
>;

/**
 * 政治資金の取り込みの報告の先頭に書く、議員ページへの出方（決定事項31）。
 * prev は取り込む前のデータ、next は今回の結果を入れて公開した年分を記録したあとのデータ、year は読んだ年分。
 * 運営者が Pull Request で数値を確かめるときの手がかりなので、マージで何が起きるかを書く
 */
export function publicationNotice(
  prev: Pick<Dataset, "manifest">,
  next: FundsData,
  year: number,
  refDate: string,
): string {
  const before = prev.manifest.fundsPublishedYears ?? [];
  const added = (next.manifest.fundsPublishedYears ?? []).filter((y) => !before.includes(y));
  if (added.length > 0)
    return `**この Pull Request をマージすると、${added.map((y) => `${y}年分`).join("・")}の政治資金が議員ページに出ます。**衆議院議員全員について、数値か理由つきの「データなし」が決まりました（決定事項31）。`;
  const shown = fundsContext(next, refDate).year;
  if (shown === year)
    return `${year}年分は、議員ページに出している年分です。**マージすると、今回読んだ団体の分が議員ページで変わります。**`;
  if (shown !== null)
    return `議員ページには${shown}年分を出しています。${year}年分は、衆議院議員全員がそろうまで出しません（決定事項31）。`;
  return "画面は、衆議院議員全員がそろうまで準備中のままです（決定事項31）。";
}
