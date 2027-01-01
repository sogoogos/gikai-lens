/**
 * 総務省の「政党交付金使途等報告書等の概要」と説明資料を取り、data/reference/party-subsidies.json に書く（決定事項75）。
 *   pnpm data:fetch:party-subsidies
 *
 * 運営者が年に1回、公表（9月末）のあとに行う（夜間の取り込みでは取得しない）。新しい年の資料が出たら、
 * sources/soumu-party-subsidies.ts の年・題名・URL を直してから動かす。原本（PDF）は data/raw/ に保存する（Git には入れない）。
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { obtain } from "../fetch/cached.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import {
  joinSubsidyTables,
  PARTY_SUBSIDIES_FILE,
  PARTY_SUBSIDIES_SOURCE,
  PartySubsidiesFile,
  parseSubsidyBreakdown,
  parseSubsidySummary,
} from "../sources/soumu-party-subsidies.ts";
import { jstDate } from "../util/date.ts";
import { readPdf } from "../util/pdf.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const { summary, breakdown, knownGaps, ...meta } = PARTY_SUBSIDIES_SOURCE;
const { host } = new URL(summary.fileUrl);
const fetcher = new PoliteFetcher({ hostIntervalsMs: { [host]: 3000 }, allowedHosts: [host] });
const today = jstDate();
const first = await obtain(fetcher, repoRoot, summary.fileUrl, today);
const second = await obtain(fetcher, repoRoot, breakdown.fileUrl, today);
const file = PartySubsidiesFile.parse({
  ...meta,
  retrievedAt: today,
  summary: { ...summary, sha256: first.snapshot.sha256 },
  breakdown: { ...breakdown, sha256: second.snapshot.sha256 },
  parties: joinSubsidyTables(
    parseSubsidySummary(readPdf(first.body), meta.year, knownGaps),
    parseSubsidyBreakdown(readPdf(second.body)),
  ),
});
// 1つの党を1行に（差分を見やすくするため）
const { parties, ...rest } = file;
const body = [
  "{",
  ...Object.entries(rest).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`),
  `  "parties": [\n${parties.map((p) => `    ${JSON.stringify(p)}`).join(",\n")}\n  ]`,
  "}",
  "",
].join("\n");
await writeFile(join(repoRoot, PARTY_SUBSIDIES_FILE), body);
console.log(
  `書き出しました：${PARTY_SUBSIDIES_FILE}（${file.year}年分、${parties.length}の党・団体）`,
);
