/**
 * 総務省統計局の人口推計（年齢各歳・男女別の日本人人口）を取り、data/reference/population.json に書く（決定事項61）。
 *   pnpm data:fetch:population
 *
 * 運営者が年に1回ほど行う（夜間の取り込みでは取得しない）。新しい年の表が出たら、sources/stat-population.ts の
 * 表の題名・URL・何日現在かを直してから動かす。原本（xlsx）は data/raw/ に保存する（Git には入れない）。
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { obtain } from "../fetch/cached.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import {
  POPULATION_FILE,
  POPULATION_SOURCE,
  PopulationFile,
  parsePopulationTable,
} from "../sources/stat-population.ts";
import { jstDate } from "../util/date.ts";
import { readXlsx } from "../util/xlsx.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const { host, minIntervalMs, ...meta } = POPULATION_SOURCE;
const fetcher = new PoliteFetcher({
  hostIntervalsMs: { [host]: minIntervalMs },
  allowedHosts: [host],
});
const today = jstDate();
const o = await obtain(fetcher, repoRoot, meta.fileUrl, today);
const file = PopulationFile.parse({
  ...meta,
  retrievedAt: today,
  sha256: o.snapshot.sha256,
  ages: parsePopulationTable(readXlsx(o.body), meta.asOf),
});
// 1歳を1行に（差分を見やすくするため）
const body = [
  "{",
  ...Object.entries(file)
    .filter(([k]) => k !== "ages")
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`),
  '  "ages": [',
  file.ages.map((a) => `    ${JSON.stringify(a)}`).join(",\n"),
  "  ]",
  "}",
  "",
].join("\n");
await writeFile(join(repoRoot, POPULATION_FILE), body);
console.log(
  `書き出しました：${POPULATION_FILE}（${file.asOf} 現在、日本人人口 ${file.ages.reduce((n, a) => n + a.total, 0)}人${o.reused ? "。保存済みの原本" : ""}）`,
);
