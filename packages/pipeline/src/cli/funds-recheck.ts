/**
 * 読み取り済みの収支報告書が、届出先のサイトで差し替わっていないかを確かめる（決定事項31・41）。費用はかからない。
 * 夜間の取り込みのあとに動かし、30日で全部を1回りする。
 *
 *   pnpm data:funds-recheck [--data data/normalized] [--all | --only m1,m5] [--notes 注意.md] [--out 結果.json]
 *
 * --out：読み直しの頼み（届出先・公表の回・団体の種類・議員の ID・変わり方）を書き出す。夜間のワークフローが Issue にする
 * --notes：確かめてほしいことを、ファイルのうしろに足す（夜間の取り込みの Pull Request の本文になる）
 * --all：その日の分だけでなく、全部を確かめる
 */
import { appendFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { fundsContext } from "@gikai-lens/core";
import { loadDataset } from "@gikai-lens/core/node";
import { ministerOffice, prefectureOffice } from "../build/fund-offices.ts";
import type { FundsOffice } from "../build/funds.ts";
import {
  RECHECK_DAYS,
  recheckFundReports,
  recheckNotes,
  recheckTargets,
  recheckTurn,
  rereadRequests,
} from "../build/funds-recheck.ts";
import { isRelatedOrgId, relatedAsFunds } from "../build/related-funds.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import { SOURCE_HOSTS } from "../sources/hosts.ts";
import { PREF_FUNDS_HOSTS, PREF_FUNDS_INTERVAL_MS } from "../sources/pref-funds.ts";
import { publicationInUrl, SOUMU_FUNDS } from "../sources/soumu-funds.ts";
import { jstDate } from "../util/date.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const { values: args } = parseArgs({
  options: {
    data: { type: "string", default: "data/normalized" },
    all: { type: "boolean", default: false },
    only: { type: "string" },
    notes: { type: "string" },
    out: { type: "string" },
  },
});
const ds = await loadDataset(resolve(repoRoot, args.data));
const today = jstDate();
const fetcher = new PoliteFetcher({
  hostIntervalsMs: {
    "www.soumu.go.jp": SOUMU_FUNDS.minIntervalMs,
    ...Object.fromEntries(PREF_FUNDS_HOSTS.map((h) => [h, PREF_FUNDS_INTERVAL_MS])),
  },
  allowedHosts: SOURCE_HOSTS,
  // やり直しは1回だけ（確かめられなければ、30日後にまた確かめる）。大きい PDF は1分より長くかかることがあるので、
  // 待つ時間は取り込み（cli/funds.ts）と同じにする（短いと、その報告書はいつまでも確かめられない）
  retries: 1,
  timeoutMs: 180_000,
});
const only = args.only ? new Set(args.only.split(",")) : null;
const turn = recheckTurn(today);
const shownYear = fundsContext(ds, ds.manifest.generatedAt).year;
// ほかの国会議員関係政治団体（決定事項50）も、資金管理団体と一緒に、届出先ごとにまとめて確かめる
const related = relatedAsFunds(ds);
const all = {
  politicalOrganizations: [...ds.politicalOrganizations, ...related.orgs],
  fundReports: [...ds.fundReports, ...related.reports],
};
const targets = recheckTargets(all, shownYear, args.all || only ? null : turn).filter(
  (t) => !only || only.has(t.org.personId),
);
const names = new Map(ds.people.map((p) => [p.id, p.name.value ?? p.id]));
const personName = (id: string) => names.get(id) ?? id;
const sourceUrl = new Map(ds.sources.map((s) => [s.id, s.url]));

/** 総務省の回は、前に読んだ報告書の URL から分かる（SS20261127） */
const publicationOf = (year: number) =>
  ds.fundReports
    .filter((r) => r.year === year)
    .map((r) => publicationInUrl(sourceUrl.get(r.sourceId) ?? ""))
    .find((p) => p !== null) ?? null;

const offices = new Map<string, Promise<FundsOffice>>();
/** 夜間のジョブの時間にかからないように、新しく確かめ始めるのはこの時間まで（全部を確かめるときは止めない） */
const deadline = Date.now() + 15 * 60_000;
const results = await recheckFundReports(targets, {
  fetcher,
  personName,
  sourceUrl: (id) => sourceUrl.get(id),
  timeUp: () => !args.all && Date.now() > deadline,
  officeOf: (org, year) => {
    const isRelated = isRelatedOrgId(org.id);
    const key = `${org.filedWith.kind}-${year}-${isRelated}`;
    const open = async () => {
      if (org.filedWith.kind === "prefecture")
        return prefectureOffice({
          fetcher,
          repoRoot,
          year,
          today,
          prefectures: ds.prefectures,
          related: isRelated,
        });
      const publication = publicationOf(year);
      if (!publication) throw new Error(`${year}年分の定期公表の回が分からない`);
      return ministerOffice({ fetcher, repoRoot, publication, today });
    };
    const office = offices.get(key) ?? open();
    offices.set(key, office);
    return office;
  },
});

const count = (kind: string) => results.filter((r) => r.kind === kind).length;
console.log(
  `収支報告書の差し替えの確かめ（${args.all ? "全部" : only ? "選んだ団体" : `${RECHECK_DAYS}日のうち${turn + 1}日目`}）：同じ ${count("same")}・変わった ${count("changed")}・確かめられなかった ${count("failed")}`,
);
const notes = recheckNotes(results, all, personName);
// 運営者がブラウザで保存した PDF を読んだ報告書は、自動では確かめられないので、30日に1回、見直しを促す
const manual = ds.fundReports.filter((r) => r.pdf?.manual && r.year >= (shownYear ?? 0));
if (manual.length > 0 && (turn === 0 || args.all))
  notes.push(
    `運営者がブラウザで保存した PDF を読んだ報告書が ${manual.length}件あり、差し替わっていないかは自動では確かめていません（${manual.map((r) => personName(r.personId)).join("、")}）。届出先のサイトで訂正の日が付いていないかを見て、付いていれば保存し直して読み直す`,
  );
for (const n of notes) console.log(`  - ${n}`);
if (args.out)
  await writeFile(
    resolve(args.out),
    `${JSON.stringify({ changed: rereadRequests(results, all, publicationOf) }, null, 2)}\n`,
  );
if (args.notes && notes.length > 0)
  await appendFile(resolve(args.notes), notes.map((n) => `- ${n}\n`).join(""));
