/**
 * 国会会議録から、国会で出た言葉を選び、data/reference/kokkai-words.json に書く（決定事項78）。
 *   pnpm data:fetch:kokkai-words 2026-12        その月の会議録を読み直してから、選び直す（月をいくつでも書ける）
 *   pnpm data:fetch:kokkai-words                読まずに、手元の記録から選び直す（外す言葉や読みを直したとき）
 *
 * 運営者が月に1回ほど行う（夜間の取り込みでは取得しない）。会議の多い月は、読むのに30分ほどかかる。
 * 手元の記録（data/raw/kokkai-words/。Git には入れない）に残すのは、発言ごとの言葉の集まりだけで、発言の本文は残さない
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { loadDataset, wordsJson } from "@gikai-lens/core/node";
import { PoliteFetcher } from "../fetch/http.ts";
import { NDL } from "../sources/ndl-speech.ts";
import { jstDate } from "../util/date.ts";
import {
  KOKKAI_WORDS_FILE,
  KokkaiWordsFile,
  missedMonths,
  settledMonths,
  WORD_RULES_FILE,
  WordRules,
  wordYear,
} from "../words/file.ts";
import { countMonth, type MonthCounts, type SpeechWords, selectWords } from "../words/select.ts";
import { parseWordPage } from "../words/speech.ts";

interface MonthCache {
  readOn: string;
  names: string[];
  speeches: SpeechWords[];
}

const repoRoot = resolve(import.meta.dirname, "../../../..");
const cacheDir = join(repoRoot, "data/raw/kokkai-words");
await mkdir(cacheDir, { recursive: true });
const today = jstDate();
const months = process.argv.slice(2);
for (const m of months)
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m) || m > today.slice(0, 7))
    throw new Error(`月の書き方が違う（2026-12 のように書く）：${m}`);

const fetcher = new PoliteFetcher({
  hostIntervalsMs: { [NDL.host]: NDL.minIntervalMs },
  allowedHosts: [NDL.host],
  timeoutMs: 90_000,
});
for (const month of months) {
  const [y = 0, m = 0] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const names = new Set<string>();
  const speeches: SpeechWords[] = [];
  let total: number | null = null;
  for (let start: number | null = 1; start !== null; ) {
    const u = new URL(`https://${NDL.host}/api/speech`);
    u.searchParams.set("from", `${month}-01`);
    u.searchParams.set("until", lastDay);
    u.searchParams.set("maximumRecords", String(NDL.maximumRecords));
    u.searchParams.set("recordPacking", "json");
    u.searchParams.set("startRecord", String(start));
    const res = await fetcher.get(u.toString());
    const page = parseWordPage(JSON.parse(new TextDecoder().decode(res.body)), u.toString());
    // 読んでいるあいだに会議録が足されると、ずれて数え落とす
    if (total !== null && total !== page.total)
      throw new Error(`${month}：読んでいるあいだに件数が変わった。もう一度読む`);
    total = page.total;
    speeches.push(...page.speeches);
    for (const n of page.names) names.add(n);
    start = page.next;
  }
  if (total !== speeches.length)
    throw new Error(`${month}：${total}件のうち${speeches.length}件しか読めていない`);
  const cache: MonthCache = { readOn: today, names: [...names], speeches };
  await writeFile(join(cacheDir, `${month}.json`), JSON.stringify(cache));
  console.log(`${month}：${speeches.length}件を読んだ`);
}

const rules = WordRules.parse(JSON.parse(await readFile(join(repoRoot, WORD_RULES_FILE), "utf8")));
const dataset = await loadDataset(join(repoRoot, "data/normalized"));
const memberNames = dataset.people.map((p) => p.name.value ?? "");
const names = new Set(memberNames.map((n) => n.replace(/\s/g, "")));
const surnames = new Set(memberNames.flatMap((n) => n.split(/\s/)[0] || []));
const byYear = new Map<number, Map<string, MonthCounts>>();
const readOn = new Map<string, string>();
for (const f of (await readdir(cacheDir)).filter((x) => /^\d{4}-\d{2}\.json$/.test(x)).sort()) {
  const month = f.slice(0, 7);
  const cache = JSON.parse(await readFile(join(cacheDir, f), "utf8")) as MonthCache;
  for (const n of cache.names) names.add(n);
  readOn.set(month, cache.readOn);
  const year = Number(month.slice(0, 4));
  const counts = byYear.get(year) ?? new Map<string, MonthCounts>();
  counts.set(month, countMonth(cache.speeches));
  byYear.set(year, counts);
}
const ex = {
  names,
  surnames,
  parties: new Set(dataset.parties.flatMap((p) => [p.name, p.shortName])),
  words: new Set(Object.values(rules.excluded).flat()),
};
// 手元に記録のない年は、前の結果のまま残す
const prev = await readFile(join(repoRoot, KOKKAI_WORDS_FILE), "utf8").then(
  (s) => KokkaiWordsFile.parse(JSON.parse(s)),
  () => null,
);
const years = new Map((prev?.years ?? []).map((y) => [y.year, y]));
for (const [year, read] of byYear) {
  const counts = settledMonths(read, readOn);
  const early = [...read.keys()].filter((m) => !counts.has(m));
  if (early.length > 0)
    console.warn(
      `${early.join("・")}：会議録がまだ少ししか公開されていないので、数に入れない。出そろってから、もう一度読む`,
    );
  const missed = missedMonths(year, read);
  if (missed.length > 0)
    console.warn(`${missed.join("・")}：まだ読んでいない。読み忘れていないか確かめる`);
  const selection = selectWords(counts, ex);
  // 言葉は、ほかの月と比べて選ぶので、1か月分だけでは選べない
  if (selection.whole.words.length === 0) {
    console.warn(`${year}年：まだ言葉を選べないので、入れない（2か月分以上が要る）`);
    continue;
  }
  years.set(year, wordYear(year, selection, counts, readOn, rules));
}
const file = KokkaiWordsFile.parse({
  retrievedAt: [...readOn.values(), prev?.retrievedAt ?? ""].sort().at(-1),
  years: [...years.values()].sort((a, b) => a.year - b.year),
  excluded: Object.entries(rules.excluded).map(([reason, words]) => ({ reason, words })),
});
await writeFile(join(repoRoot, KOKKAI_WORDS_FILE), wordsJson(file));
for (const y of file.years)
  console.log(
    `${y.year}年：発言${y.whole.speeches}件・${y.months.length}か月分・${y.entries.length}語`,
  );
