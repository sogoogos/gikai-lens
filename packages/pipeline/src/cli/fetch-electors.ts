/**
 * 総務省の「選挙人名簿及び在外選挙人名簿登録者数」（選挙区ごと）を取り、data/reference/electors.json に書く（決定事項62）。
 *   pnpm data:fetch:electors
 *
 * 運営者が年に1回ほど行う（夜間の取り込みでは取得しない）。新しい年の表が出たら、sources/soumu-electors.ts の
 * 表の題名・URL・何日現在かを直してから動かす。原本（xlsx）は data/raw/ に保存する（Git には入れない）。
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { obtain } from "../fetch/cached.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import {
  ELECTORS_FILE,
  ELECTORS_SOURCE,
  ElectorsFile,
  parseElectorTables,
} from "../sources/soumu-electors.ts";
import { jstDate } from "../util/date.ts";
import { readXlsx } from "../util/xlsx.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const { host } = new URL(ELECTORS_SOURCE.fileUrl);
const fetcher = new PoliteFetcher({ hostIntervalsMs: { [host]: 3000 }, allowedHosts: [host] });
const today = jstDate();
const o = await obtain(fetcher, repoRoot, ELECTORS_SOURCE.fileUrl, today);
const file = ElectorsFile.parse({
  ...ELECTORS_SOURCE,
  retrievedAt: today,
  sha256: o.snapshot.sha256,
  ...parseElectorTables(readXlsx(o.body), ELECTORS_SOURCE.asOf),
});
// 1つの区を1行に（差分を見やすくするため）
const { single, councillor, ...meta } = file;
const lines = (xs: readonly unknown[]) => xs.map((x) => `    ${JSON.stringify(x)}`).join(",\n");
const body = [
  "{",
  ...Object.entries(meta).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`),
  `  "single": [\n${lines(single)}\n  ],`,
  `  "councillor": [\n${lines(councillor)}\n  ]`,
  "}",
  "",
].join("\n");
await writeFile(join(repoRoot, ELECTORS_FILE), body);
console.log(
  `書き出しました：${ELECTORS_FILE}（${file.asOf} 現在、小選挙区 ${single.length}、参議院の選挙区 ${councillor.length}、合計 ${single.reduce((n, x) => n + x.electors, 0)}人${o.reused ? "。保存済みの原本" : ""}）`,
);
