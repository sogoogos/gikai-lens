/**
 * 資金管理団体の収支報告書を読み取り、data/normalized の fund-reports.json に書く（#78・決定事項31）。
 * 夜間の取り込みとは別に、総務省の定期公表のあとに動かす（GitHub Actions の「政治資金の取り込み」、または手元）。
 *
 *   pnpm data:funds [--publication SS20261127] [--limit 3] [--only m1,m5] [--redo | --retry-mismatch] [--dry-run] [--report 報告.md]
 *                   [--publication-out 回.txt]
 *
 * --publication を書かなければ、総務省の政治資金のページでいちばん新しい定期公表の回を読む
 * （読んだ回は --publication-out のファイルに書く。ワークフローが Pull Request の題に使う）
 * --dry-run：Claude に送らず、ページの見分けと帯の確かめだけを行う（何も書かない）
 * --retry-mismatch：同じ年分の結果が「合わない」ものだけ読み直す（--redo は、結果があるものをすべて読み直す）
 * Claude の API の認証は、GitHub Actions では ID 連携（funds/client.ts）、手元では ant auth login か ANTHROPIC_API_KEY。
 * 必要な道具：pdftoppm・pdfinfo（poppler-utils）、tesseract（日本語のデータ jpn）
 */
import { appendFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkIntegrity, recordFundsPublication } from "@gikai-lens/core";
import { loadDataset, updatePageLastmod, writeDataset } from "@gikai-lens/core/node";
import type { FundReport, Source } from "@gikai-lens/schema";
import { buildFundReports, type FundLog, type FundsResult } from "../build/funds.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import { createFundsClient } from "../funds/client.ts";
import { FUNDS_MODEL } from "../funds/extract.ts";
import { latestFundsPublication } from "../funds/publications.ts";
import { SOURCE_HOSTS } from "../sources/hosts.ts";
import { SOUMU_FUNDS } from "../sources/soumu-funds.ts";
import { jstDate } from "../util/date.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const { values: args } = parseArgs({
  options: {
    data: { type: "string", default: "data/normalized" },
    publication: { type: "string" },
    "publication-out": { type: "string" },
    limit: { type: "string" },
    only: { type: "string" },
    redo: { type: "boolean", default: false },
    "retry-mismatch": { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    report: { type: "string" },
  },
});
if (args.publication !== undefined && !/^SS\d{8}$/.test(args.publication))
  throw new Error(`公表の回の書き方が違います：${args.publication}`);
if (args.limit !== undefined && !/^\d+$/.test(args.limit))
  throw new Error(`上限は数で書いてください：${args.limit}`);
if (args.redo && args["retry-mismatch"])
  throw new Error("--redo と --retry-mismatch は、どちらか一方だけを使ってください");
if (args.only !== undefined && !/^m\d+(,m\d+)*$/.test(args.only))
  throw new Error(`--only は議員の ID をコンマでつないで書いてください（m1,m5）：${args.only}`);

const dir = resolve(repoRoot, args.data);
const ds = await loadDataset(dir);
const today = jstDate();
const fetcher = new PoliteFetcher({
  hostIntervalsMs: { "www.soumu.go.jp": SOUMU_FUNDS.minIntervalMs },
  allowedHosts: SOURCE_HOSTS,
});
// 認証を先に確かめる（断られれば、総務省から何も取得しないで止める）
const client = args["dry-run"] ? null : await createFundsClient();
const publication =
  args.publication ?? (await latestFundsPublication(fetcher, repoRoot)).publication;
console.log(`定期公表の回：${publication}`);
if (args["publication-out"]) await writeFile(resolve(args["publication-out"]), `${publication}\n`);
const result = await buildFundReports(ds, {
  fetcher,
  repoRoot,
  publication,
  today,
  client,
  ...(args.limit ? { limit: Number(args.limit) } : {}),
  ...(args.only ? { only: new Set(args.only.split(",")) } : {}),
  redo: args.redo,
  retryMismatch: args["retry-mismatch"],
});

const report = reportMarkdown(result);
console.log(report);
if (args.report) await writeFile(resolve(args.report), report);
if (args["dry-run"]) process.exit(0);
// どの団体も読めずに失敗だけなら、成功の扱いで終わらせない（Pull Request ができないまま緑になるのを防ぐ）
if (result.reports.length === 0 && result.logs.some((l) => l.status === "error")) {
  console.error("どの団体も読めませんでした（上の error を見てください）");
  process.exit(1);
}
// 認証を断られて途中で止めたときも、それまでに読めた分は書き出して Pull Request にする（報告の先頭に書く）
if (result.stopped) console.log(`::warning::認証を断られたので途中で止めました：${result.stopped}`);

// 今回の結果で置き換え、使われなくなった報告書の出典を除く
const replaced = new Set(result.reports.map((r) => r.id));
const fundReports: FundReport[] = [
  ...ds.fundReports.filter((r) => !replaced.has(r.id)),
  ...result.reports,
].sort((a, b) => (a.id < b.id ? -1 : 1));
const usedIds = new Set(fundReports.map((r) => r.sourceId));
const fresh: Source[] = [...result.sources, result.indexSource].filter((s) => usedIds.has(s.id));
const isFundSource = (s: Source) => s.id.startsWith("src-soumu-fund-report");
const sources = [...ds.sources.filter((s) => !fresh.some((f) => f.id === s.id)), ...fresh].filter(
  (s) => !isFundSource(s) || usedIds.has(s.id),
);

const refDate = ds.manifest.generatedAt;
// 衆議院議員全員がそろった年分は、公開した年分として記録する（マージすると議員ページに数値が出る。決定事項31）
const next = recordFundsPublication({ ...ds, sources, fundReports }, refDate);
const newlyPublished = (next.manifest.fundsPublishedYears ?? []).filter(
  (y) => !(ds.manifest.fundsPublishedYears ?? []).includes(y),
);
if (newlyPublished.length > 0) {
  const notice = `\n**${newlyPublished.map((y) => `${y}年分`).join("・")}の政治資金を、議員ページに出します。**衆議院議員全員について、数値か理由つきの「データなし」が決まりました（決定事項31）。この Pull Request をマージすると公開されます。\n`;
  console.log(notice);
  if (args.report) await appendFile(resolve(args.report), notice);
}
const merged = { ...next, pageLastmod: updatePageLastmod(ds.pageLastmod, next, refDate, today) };
const problems = checkIntegrity(merged, refDate);
if (problems.length > 0) {
  console.error(`データの整合性に問題があるので、書き出しません（${problems.length}件）`);
  for (const p of problems.slice(0, 50)) console.error(`  - ${p}`);
  process.exit(1);
}
await writeDataset(dir, merged);
console.log(`書き出しました：${args.data}/fund-reports.json（${fundReports.length}件）`);

function yen(n: number): string {
  return `${n.toLocaleString("ja-JP")}円`;
}

/** Pull Request の説明（数値と照合の結果。OCR の文字は入れない） */
function reportMarkdown(r: FundsResult): string {
  const by = (s: FundLog["status"]) => r.logs.filter((l) => l.status === s);
  const cost = (r.usage.inputTokens * 0.1 + r.usage.outputTokens * 0.5) / 1e6;
  const lines = [
    `## 資金管理団体の収支報告書（${r.index.title}）`,
    "",
    `総務省の定期公表（総務大臣届出の国会議員関係政治団体）の衆議院議員の資金管理団体を読みました（${FUNDS_MODEL}）。照合がすべて合ったものだけ数値を載せます。画面は、衆議院議員全員がそろうまで準備中のままです（決定事項31）。`,
    "",
    ...(r.stopped
      ? [
          `> **途中で止めました**：Claude の API の認証を断られました（${r.stopped}）。ここまでに読めた分だけです。Claude Console の「認証イベント」で理由を確かめて直し、この Pull Request をマージしてから、もう一度動かしてください（マージした団体は飛ばします。マージせずに動かすと、この Pull Request は新しい結果で置き換わります）。`,
          "",
        ]
      : []),
    `- 照合が合った：${by("ok").length}`,
    `- 合わない・読めない（数値は載せない。人が確かめる）：${by("mismatch").length}`,
    `- 一覧に報告書がない：${by("not-found").length}`,
    `- 前回の結果があるので読まなかった：${by("skipped").length}`,
    `- 取得や読み取りに失敗（次に動かしたときに読み直す）：${by("error").length}`,
    ...(by("dry-run").length > 0
      ? [
          `- Claude に送らずに確かめた：${by("dry-run").length}（収入のページの帯をすべて送れる：${by("dry-run").filter((l) => l.sendable).length}）`,
        ]
      : []),
    `- Claude の使用量：入力 ${r.usage.inputTokens.toLocaleString("ja-JP")}・出力 ${r.usage.outputTokens.toLocaleString("ja-JP")} トークン（およそ $${cost.toFixed(4)}）`,
    "",
  ];
  if (by("ok").length > 0) {
    lines.push(
      "### 照合が合ったもの",
      "",
      "| 議員 | 資金管理団体 | 本年の収入 | 支出総額 | 翌年への繰越 | 訂正の欄 |",
      "|---|---|---|---|---|---|",
      ...by("ok").map(
        (l) =>
          `| ${l.personName}（${l.personId}） | ${l.orgName} | ${l.values ? yen(l.values.summary.incomeThisYear) : ""} | ${l.values ? yen(l.values.summary.expenditureTotal) : ""} | ${l.values ? yen(l.values.summary.carriedToNextYear) : ""} | ${l.corrections?.join("、") ?? ""} |`,
      ),
      "",
    );
  }
  const others = r.logs.filter((l) => !["ok", "skipped"].includes(l.status));
  if (others.length > 0) {
    lines.push("### 確かめてほしいもの", "");
    for (const l of others) {
      lines.push(`- **${l.personName}（${l.personId}）・${l.orgName}**：${l.status}。${l.detail}`);
      for (const c of l.failedChecks ?? [])
        lines.push(`  - ${c.label}：書かれた値 ${c.stated ?? "—"}、内訳から ${c.computed ?? "—"}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
