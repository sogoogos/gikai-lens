/**
 * 政治資金の数値が議員ページに出るかどうかの知らせ（決定事項31）。
 * 夜間の取り込みと政治資金の取り込みの Pull Request の報告に書く。運営者がマージの前に確かめる手がかりなので、
 * マージで議員ページに何が起きるかを書く。
 *
 * 太字は、閉じる印（**）の前に句読点を置かない。GitHub は「。**」のすぐ後に字が続くと太字にせず、印がそのまま出る
 */
import { fundsContext } from "@gikai-lens/core";
import type { Dataset } from "@gikai-lens/schema";

type FundsData = Pick<
  Dataset,
  "manifest" | "memberships" | "politicalOrganizations" | "fundReports"
>;

const yearsText = (years: readonly number[]) => years.map((y) => `${y}年分`).join("・");

/** 衆議院議員全員がそろい、公開した年分に記録した年分の知らせ（夜間の取り込みと政治資金の取り込みで同じ文） */
export function fundsPublishNotice(years: readonly number[]): string {
  return `**この Pull Request をマージすると、${yearsText(years)}の政治資金が議員ページに出ます**。衆議院議員全員について、数値か理由つきの「データなし」が決まりました（決定事項31）。`;
}

/**
 * 政治資金の取り込みの報告の先頭に書く文。
 * prev は取り込む前のデータ、next は今回の結果を入れて公開した年分を記録したあとのデータ、year は読んだ年分。
 * 確かめるだけの実行（dryRun）は Pull Request を作らず、データも書き出さないので、マージのことは書かない
 */
export function publicationNotice(
  prev: Pick<Dataset, "manifest">,
  next: FundsData,
  year: number,
  refDate: string,
  opts: { dryRun?: boolean } = {},
): string {
  const before = prev.manifest.fundsPublishedYears ?? [];
  const added = (next.manifest.fundsPublishedYears ?? []).filter((y) => !before.includes(y));
  if (added.length > 0 && !opts.dryRun) return fundsPublishNotice(added);
  const shown = fundsContext(next, refDate).year;
  if (shown === year)
    return opts.dryRun
      ? `${year}年分は、議員ページに出している年分です。`
      : `${year}年分は、議員ページに出している年分です。**マージすると、今回読んだ団体の分が議員ページで変わります**。`;
  // 議員ページに出すのは、全員がそろった年分（公開した年分を含む）のうち、いちばん新しい年分だけ
  if (shown !== null && year < shown)
    return `議員ページには${shown}年分を出しています。${year}年分はそれより前の年分なので、議員ページには出ません（議員ページには、全員がそろった年分のうち、いちばん新しい年分だけを出します）。`;
  if (shown !== null)
    return `議員ページには${shown}年分を出しています。${year}年分は、衆議院議員全員がそろうまで出しません（決定事項31）。`;
  return "画面は、衆議院議員全員がそろうまで準備中のままです（決定事項31）。";
}
