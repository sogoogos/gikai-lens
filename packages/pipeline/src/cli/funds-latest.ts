/**
 * 総務省の政治資金のページで、いちばん新しい定期公表の回を確かめる（#78）。
 * 夜間の取り込みで動かし、まだ読んでいない回が出ていれば Issue で知らせる（読み取りそのものは運営者が起動する）。
 *
 *   pnpm data:funds-latest [--data data/normalized] [--out 結果.json]
 *
 * 結果：{ publication, title, year, publishedOn, indexUrl, ingested }。ingested はその年分の結果がもうあるか
 */
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadDataset } from "@gikai-lens/core/node";
import { PoliteFetcher } from "../fetch/http.ts";
import { latestFundsPublication, publicationIngested } from "../funds/publications.ts";
import { SOURCE_HOSTS } from "../sources/hosts.ts";
import { SOUMU_FUNDS } from "../sources/soumu-funds.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const { values: args } = parseArgs({
  options: {
    data: { type: "string", default: "data/normalized" },
    out: { type: "string" },
  },
});

const ds = await loadDataset(resolve(repoRoot, args.data));
const fetcher = new PoliteFetcher({
  hostIntervalsMs: { "www.soumu.go.jp": SOUMU_FUNDS.minIntervalMs },
  allowedHosts: SOURCE_HOSTS,
});
const latest = await latestFundsPublication(fetcher, repoRoot);
const result = {
  ...latest,
  indexUrl: SOUMU_FUNDS.indexUrl(latest.publication),
  ingested: publicationIngested(ds.fundReports, ds.politicalOrganizations, latest),
};
console.log(
  `いちばん新しい定期公表：${latest.publication}（${latest.title}）。${result.ingested ? "読み取り済み" : "まだ読んでいない"}`,
);
if (args.out) await writeFile(resolve(args.out), `${JSON.stringify(result, null, 2)}\n`);
