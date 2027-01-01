/**
 * 資金管理団体の収支報告書を読み取り、data/normalized の fund-reports.json に書く（#78・決定事項31）。
 * --related を付けると、ほかの国会議員関係政治団体の分を読み、related-fund-reports.json に書く（#197）。
 * 夜間の取り込みとは別に、定期公表のあとに動かす（GitHub Actions の「政治資金の取り込み」、または手元）。
 *
 *   pnpm data:funds [--office minister] [--publication SS20261127] [共通]
 *   pnpm data:funds --office prefecture [--year 2025] [--prefs 13,27] [共通]
 *   pnpm data:funds --office prefecture --manual-dir ~/Downloads/gikai-funds-2025 [--only m135,m200] [共通]
 *   政党の支部・後援会など（資金管理団体を除く国会議員関係政治団体。決定事項50・51）は、どちらの届出先でも --related を付ける
 *   共通：[--model haiku|sonnet] [--limit 3] [--only m1,m5] [--redo | --retry-mismatch] [--dry-run] [--report 報告.md] [--publication-out 回.txt]
 *
 * --office：minister は総務大臣届出の団体（総務省の定期公表）、prefecture は都道府県の選挙管理委員会届出の団体（決定事項41）
 * --publication を書かなければ、総務省の政治資金のページでいちばん新しい定期公表の回を読む
 * --year を書かなければ、sources/pref-funds.ts に登録のあるいちばん新しい年分を読む。--prefs は都道府県コード
 * 読んだ回（SS20261127・pref-2025）は --publication-out のファイルに書く。ワークフローが Pull Request の題に使う
 * --dry-run：Claude に送らず、ページの見分けと帯の確かめだけを行う（何も書かない）
 * --retry-mismatch：同じ年分の結果が「合わない」ものだけ読み直す（--redo は、結果があるものをすべて読み直す）
 * --retry-not-found：同じ年分の結果が「見つからない」ものも探し直す（一覧のページや picks を足したとき。ほかの団体は読み直さない）
 * --model：読み取りのモデル。ふだんは haiku。手書きの訂正などで「合わない」ものを読み直すときに sonnet を選べる（費用は約20倍）
 * --manual-dir：自動の取得を受け付けない届出先（sources/pref-funds.ts の PREF_FUNDS_BLOCKED。愛知県・岩手県）の報告書を、
 *   運営者がブラウザで開いて保存したフォルダ。「議員の ID.pdf」を読み、結果（合った・合わない）を書き出したら、そのファイルを消す
 *   （原本は読んだあと残さない。決定事項31）。Claude の API には手元の認証でつなぐ（PDF を公開のリポジトリに置けないため）
 * Claude の API の認証は、GitHub Actions では ID 連携（funds/client.ts）、手元では ant auth login か ANTHROPIC_API_KEY。
 * 必要な道具：pdftoppm・pdfinfo（poppler-utils）、tesseract（日本語のデータ jpn）
 */
import { readdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkIntegrity, recordFundsPublication } from "@gikai-lens/core";
import { loadDataset, updatePageLastmod, writeDataset } from "@gikai-lens/core/node";
import type { Dataset } from "@gikai-lens/schema";
import { ministerOffice, prefectureOffice } from "../build/fund-offices.ts";
import {
  buildFundReports,
  type FundLog,
  type FundsContext,
  type FundsOffice,
  type FundsResult,
  mergeFundReports,
} from "../build/funds.ts";
import { selectSavedPdfs } from "../build/funds-manual.ts";
import { buildRelatedFundReports, mergeRelatedFundReports } from "../build/related-funds.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import { createFundsClient } from "../funds/client.ts";
import {
  FUNDS_MODELS,
  type FundsModelName,
  fundsCost,
  SECTION_NAME,
  withModel,
} from "../funds/extract.ts";
import { latestFundsPublication } from "../funds/publications.ts";
import { publicationNotice, relatedPublicationNotice } from "../funds/publish-notice.ts";
import { SOURCE_HOSTS } from "../sources/hosts.ts";
import {
  latestPrefFundsYear,
  PREF_FUNDS_BLOCKED,
  PREF_FUNDS_HOSTS,
  PREF_FUNDS_INTERVAL_MS,
} from "../sources/pref-funds.ts";
import { SOUMU_FUNDS } from "../sources/soumu-funds.ts";
import { jstDate } from "../util/date.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const { values: args } = parseArgs({
  options: {
    data: { type: "string", default: "data/normalized" },
    office: { type: "string", default: "minister" },
    year: { type: "string" },
    prefs: { type: "string" },
    publication: { type: "string" },
    "publication-out": { type: "string" },
    limit: { type: "string" },
    only: { type: "string" },
    redo: { type: "boolean", default: false },
    "retry-mismatch": { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    report: { type: "string" },
    model: { type: "string", default: "haiku" },
    "manual-dir": { type: "string" },
    related: { type: "boolean", default: false },
    "retry-not-found": { type: "boolean", default: false },
  },
});
if (!Object.hasOwn(FUNDS_MODELS, args.model))
  throw new Error(`--model は ${Object.keys(FUNDS_MODELS).join(" か ")} です：${args.model}`);
const model = args.model as FundsModelName;
if (args["manual-dir"] !== undefined && args.office !== "prefecture")
  throw new Error("--manual-dir は、--office prefecture のときだけ使えます");
if (args["manual-dir"] !== undefined && args.related)
  throw new Error("--manual-dir と --related は、一緒には使えません");
if (args.office !== "minister" && args.office !== "prefecture")
  throw new Error(`--office は minister か prefecture です：${args.office}`);
if (args.office === "minister" && (args.year !== undefined || args.prefs !== undefined))
  throw new Error("--year と --prefs は、--office prefecture のときだけ使えます");
if (args.office === "prefecture" && args.publication !== undefined)
  throw new Error("--publication は、--office minister のときだけ使えます");
if (args.year !== undefined && !/^20\d{2}$/.test(args.year))
  throw new Error(`年分は西暦4けたで書いてください：${args.year}`);
if (args.prefs !== undefined && !/^\d{2}(,\d{2})*$/.test(args.prefs))
  throw new Error(
    `--prefs は都道府県コードをコンマでつないで書いてください（13,27）：${args.prefs}`,
  );
if (args.publication !== undefined && !/^SS\d{8}$/.test(args.publication))
  throw new Error(`公表の回の書き方が違います：${args.publication}`);
if (args.limit !== undefined && !/^\d+$/.test(args.limit))
  throw new Error(`上限は数で書いてください：${args.limit}`);
if (args.redo && args["retry-mismatch"])
  throw new Error("--redo と --retry-mismatch は、どちらか一方だけを使ってください");
if (args.only !== undefined && !/^m\d+(,m\d+)*$/.test(args.only))
  throw new Error(`--only は議員の ID をコンマでつないで書いてください（m1,m5）：${args.only}`);

const dir = resolve(repoRoot, args.data);
/** 運営者が保存した PDF のフォルダ（~ は家のフォルダ） */
const manualDir = args["manual-dir"]
  ? resolve(args["manual-dir"].replace(/^~(?=\/|$)/, homedir()))
  : undefined;
const ds = await loadDataset(dir);
const requested = args.only ? new Set(args.only.split(",")) : null;
// 保存した PDF を読むときは、自動の取得を断っている届出先の団体の「議員の ID.pdf」だけを読む
// （ほかの団体の記録を書き直さない。ほかの届出先の人のファイルで、そのサイトに取得に行かない）
const picked = manualDir
  ? selectSavedPdfs(
      await readdir(manualDir),
      ds,
      new Set(PREF_FUNDS_BLOCKED.map((b) => b.prefCode)),
      requested,
    )
  : null;
if (picked && picked.unused.length > 0)
  console.log(`読まない保存したファイル：${picked.unused.join("、")}`);
if (picked && picked.ids.length === 0)
  throw new Error(`${manualDir} に、読める保存した PDF がありません`);
const onlyIds = picked ? new Set(picked.ids) : requested;
const today = jstDate();
const orgKind = args.related ? "政党の支部・後援会など" : "資金管理団体";
const fetcher = new PoliteFetcher({
  hostIntervalsMs: {
    "www.soumu.go.jp": SOUMU_FUNDS.minIntervalMs,
    ...Object.fromEntries(PREF_FUNDS_HOSTS.map((h) => [h, PREF_FUNDS_INTERVAL_MS])),
  },
  allowedHosts: SOURCE_HOSTS,
  // 報告書の PDF は大きく（20MB を超えるものもある）、GitHub Actions からは取得に1分より長くかかる県がある
  timeoutMs: 180_000,
  // 応答のないサイトで待ち続けないように、やり直しは1回にする（読めなかった分は、次に動かしたときに読む）
  retries: 1,
});
// 認証を先に確かめる（断られれば、どのサイトからも何も取得しないで止める）
const client = args["dry-run"] ? null : withModel(await createFundsClient(), model);
const prefNames = new Map(ds.prefectures.map((p) => [p.code, p.name]));
const { office, edition } = await openOffice();
console.log(`読む公表：${edition}（${office.title}）`);
if (args["publication-out"]) await writeFile(resolve(args["publication-out"]), `${edition}\n`);
const context: Omit<FundsContext, "verify"> = {
  fetcher,
  office,
  today,
  client,
  ...(args.limit ? { limit: Number(args.limit) } : {}),
  ...(onlyIds ? { only: onlyIds } : {}),
  redo: args.redo,
  retryMismatch: args["retry-mismatch"],
  ...(manualDir ? { retryNotCollected: true } : {}),
  retryNotFound: args["retry-not-found"],
};

// 今回の結果で置き換え、使われなくなった報告書の出典を除く
let result: Pick<FundsResult, "office" | "sources" | "logs" | "usage" | "stopped"> & {
  reports: readonly unknown[];
};
let read: Dataset;
if (args.related) {
  const r = await buildRelatedFundReports(ds, context);
  result = r;
  read = { ...ds, ...mergeRelatedFundReports(ds, r) };
} else {
  const r = await buildFundReports(ds, context);
  result = r;
  read = { ...ds, ...mergeFundReports(ds, r) };
}

const refDate = ds.manifest.generatedAt;
// 衆議院議員全員がそろった年分は、公開した年分として記録する（マージすると議員ページに数値が出る。決定事項31）
const next = recordFundsPublication(read, refDate);
// 報告の先頭に、マージで議員ページに何が起きるかを書く（確かめるだけの実行は、データを書き出さず Pull Request も作らないので、いまのデータの状態だけを書く）
const report = reportMarkdown(
  result,
  args.related
    ? relatedPublicationNotice(next, office.year, refDate, { dryRun: args["dry-run"] })
    : args["dry-run"]
      ? publicationNotice(ds, ds, office.year, refDate, { dryRun: true })
      : publicationNotice(ds, next, office.year, refDate),
);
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

const merged = { ...next, pageLastmod: updatePageLastmod(ds.pageLastmod, next, refDate, today) };
const problems = checkIntegrity(merged, refDate);
if (problems.length > 0) {
  console.error(`データの整合性に問題があるので、書き出しません（${problems.length}件）`);
  for (const p of problems.slice(0, 50)) console.error(`  - ${p}`);
  process.exit(1);
}
await writeDataset(dir, merged);
console.log(
  args.related
    ? `書き出しました：${args.data}/related-fund-reports.json（${next.relatedFundReports.length}件）`
    : `書き出しました：${args.data}/fund-reports.json（${next.fundReports.length}件）`,
);
// 運営者が保存した PDF は、結果（照合が合った・合わない）を書き出したら消す。読み取りに失敗したもの（error）だけ、
// 読み直せるように残す（合わないものを別のモデルで読み直すときは、保存し直して --retry-mismatch を付ける）
if (manualDir) {
  const read = result.logs.filter((l) => l.status === "ok" || l.status === "mismatch");
  for (const l of read) await rm(resolve(manualDir, `${l.personId}.pdf`), { force: true });
  if (read.length > 0) console.log(`保存した PDF を消しました：${read.length}件（${manualDir}）`);
}

/** 届出先の公表の一覧を開く。edition は公表の回の短い名前（SS20261127・pref-2025） */
async function openOffice(): Promise<{ office: FundsOffice; edition: string }> {
  if (args.office === "prefecture") {
    const year = args.year ? Number(args.year) : latestPrefFundsYear();
    const office = prefectureOffice({
      fetcher,
      repoRoot,
      year,
      today,
      prefectures: ds.prefectures,
      ...(args.prefs ? { only: new Set(args.prefs.split(",")) } : {}),
      ...(manualDir ? { manualDir } : {}),
      ...(args.related ? { related: true } : {}),
    });
    return { office, edition: `pref-${year}` };
  }
  const publication =
    args.publication ?? (await latestFundsPublication(fetcher, repoRoot)).publication;
  return {
    office: await ministerOffice({ fetcher, repoRoot, publication, today }),
    edition: publication,
  };
}

/** 届出先の短い名前（報告に書く） */
function filedWithText(l: FundLog): string {
  return l.filedWith.kind === "minister"
    ? "総務大臣"
    : (prefNames.get(l.filedWith.prefCode) ?? l.filedWith.prefCode);
}

function yen(n: number): string {
  return `${n.toLocaleString("ja-JP")}円`;
}

/** Pull Request の説明（数値と照合の結果。OCR の文字は入れない） */
function reportMarkdown(r: typeof result, notice: string): string {
  const by = (s: FundLog["status"]) => r.logs.filter((l) => l.status === s);
  const cost = fundsCost(model, r.usage);
  const lines = [
    `## ${orgKind}の収支報告書（${r.office.title}）`,
    "",
    `${r.office.what}の収支報告書を読みました（${FUNDS_MODELS[model].id}）。照合がすべて合ったものだけ数値を載せます。`,
    "",
    notice,
    "",
    ...(r.stopped
      ? [
          `> **途中で止めました**：Claude の API の認証を断られました（${r.stopped}）。ここまでに読めた分だけです。Claude Console の「認証イベント」で理由を確かめて直し、この Pull Request をマージしてから、もう一度動かしてください（マージした団体は飛ばします。マージせずに動かすと、この Pull Request は新しい結果で置き換わります）。`,
          "",
        ]
      : []),
    `- 照合が合った：${by("ok").length}`,
    `- 合わない・読めない（数値は載せない。人が確かめる）：${by("mismatch").length}`,
    `- 名前の合う報告書を見つけられなかった（報告書を出していないという意味ではない。名前の書き方の違いや、登録していないページに載っていることがある）：${by("not-found").length}`,
    ...(by("not-collected").length > 0
      ? [`- サイトが自動の取得を断っているので取り込まない：${by("not-collected").length}`]
      : []),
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
      `| 議員 | ${orgKind} | 届出先 | 本年の収入 | 支出総額 | 翌年への繰越 | 訂正の欄 |`,
      "|---|---|---|---|---|---|---|",
      ...by("ok").map(
        (l) =>
          `| ${l.personName}（${l.personId}） | ${l.orgName} | ${filedWithText(l)} | ${l.values ? yen(l.values.summary.incomeThisYear) : ""} | ${l.values ? yen(l.values.summary.expenditureTotal) : ""} | ${l.values ? yen(l.values.summary.carriedToNextYear) : ""} | ${l.corrections?.join("、") ?? ""} |`,
      ),
      "",
    );
  }
  const chosen = by("ok").filter((l) => l.confirmed);
  if (chosen.length > 0) {
    lines.push(
      "### 運営者が使うページを決めて読んだもの",
      "",
      "訂正した書類と訂正前の書類の両方が付いています（決定事項85）。原本で読んだ合計は、項目を取り違えても照合では分からないので、項目・ページ・金額を見比べてください。",
      "",
    );
    for (const l of chosen) {
      const c = l.confirmed;
      if (!c) continue;
      lines.push(
        `- **${l.personName}（${l.personId}）・${l.orgName}**：収支の総括表 ${c.summary}ページ、支出の総括表 ${c.expenditure}ページ。使わない総括表 ${c.unused.join("、")}ページ`,
        ...(c.income ?? []).map(
          (x) =>
            `  - 運営者が原本で読んだ合計：${SECTION_NAME[x.section]} ${x.page}ページ ${yen(x.total)}`,
        ),
      );
    }
    lines.push("");
  }
  const cautions = r.logs.filter((l) => l.caution);
  if (cautions.length > 0)
    lines.push(
      "### その議員の団体の報告書かを、表紙で確かめてほしいもの",
      "",
      "読み取りはしました。別の人の団体の報告書なら、マージせずに知らせてください。",
      "",
      ...cautions.map(
        (l) =>
          `- **${l.personName}（${l.personId}）・${l.orgName}（${filedWithText(l)}）**：${l.status}。${l.caution}`,
      ),
      "",
    );
  const others = r.logs.filter((l) => !["ok", "skipped"].includes(l.status));
  if (others.length > 0) {
    lines.push("### 確かめてほしいもの", "");
    for (const l of others) {
      lines.push(
        `- **${l.personName}（${l.personId}）・${l.orgName}（${filedWithText(l)}）**：${l.status}。${l.detail}`,
      );
      for (const c of l.failedChecks ?? [])
        lines.push(`  - ${c.label}：書かれた値 ${c.stated ?? "—"}、内訳から ${c.computed ?? "—"}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
