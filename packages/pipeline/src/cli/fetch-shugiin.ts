/**
 * 衆議院のウェブサイトから、議員一覧（50音順）・会派別の議員数・議員プロフィールを取得し、読めるかを確かめる。
 *   pnpm data:fetch:shugiin
 * 原本は data/raw/ に保存する（Git には入れない）。同じ日に取得済みなら、取りにいかずに保存済みの原本を使う
 * （data:build と同じ日に実行しても、同じページを2回取得しない）。
 * 議員プロフィールは全員分を取得する（約475件、3秒間隔で25分ほど）。ページの作りが変わったときの確認用で、
 * 毎日の取り込み（data:build）では使わない。取得の条件は docs/plan.md の決定事項19（1日1回まで・間隔3秒以上）。
 */
import { resolve } from "node:path";
import { obtain } from "../fetch/cached.ts";
import { FetchError, PoliteFetcher } from "../fetch/http.ts";
import {
  decodeShiftJis,
  disallowedByRobots,
  FACTION_COUNTS_URL,
  type ListedMember,
  MEMBER_LIST_PAGES,
  memberListUrl,
  type ProfileFacts,
  parseMemberList,
  parseProfile,
  SHUGIIN_SITE,
} from "../sources/shugiin.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const fetcher = new PoliteFetcher({
  hostIntervalsMs: { [SHUGIIN_SITE.host]: SHUGIIN_SITE.minIntervalMs },
});
let fetched = 0;
const get = async (url: string) => {
  const o = await obtain(fetcher, repoRoot, url);
  if (!o.reused) fetched++;
  return o;
};

// 0. robots.txt（置かれていなければ制限なし）
try {
  const robots = new TextDecoder().decode((await fetcher.get(SHUGIIN_SITE.robotsUrl)).body);
  fetched++;
  for (const path of ["/internet/itdb_annai.nsf/", "/internet/itdb_giinprof.nsf/"]) {
    if (disallowedByRobots(robots, path)) throw new Error(`robots.txt で禁止されています: ${path}`);
  }
  console.log("robots.txt：取得するページは禁止されていない");
} catch (e) {
  if (e instanceof FetchError && e.status === 404) console.log("robots.txt：置かれていない");
  else throw e;
}

// 1. 議員一覧（あ行〜わ行）
const listed: ListedMember[] = [];
const asOfs = new Set<string>();
for (let page = 1; page <= MEMBER_LIST_PAGES; page++) {
  const url = memberListUrl(page);
  const o = await get(url);
  const p = parseMemberList(decodeShiftJis(o.body), url);
  asOfs.add(p.asOf);
  listed.push(...p.members);
  console.log(`議員一覧 ${page}：${p.members.length}人（${p.asOf} 現在）`);
}
console.log(`議員一覧：計 ${listed.length}人（${[...asOfs].join("、")} 現在）`);

// 2. 会派名及び会派別所属議員数
const fc = await get(FACTION_COUNTS_URL);
console.log(`会派別の議員数：${fc.snapshot.path}（${fc.body.length} バイト）`);

// 3. 議員プロフィール
const profiles: { member: ListedMember; facts: ProfileFacts }[] = [];
const failures: string[] = [];
for (const [i, m] of listed.entries()) {
  const url = m.profileUrl;
  // 一覧の行にリンクがない（総選挙のあと、個別のページができるまで）
  if (url === null) {
    failures.push(`${m.name}：一覧の行に議員プロフィールへのリンクがない`);
    continue;
  }
  const o = await get(url);
  try {
    profiles.push({ member: m, facts: parseProfile(decodeShiftJis(o.body), url) });
  } catch (e) {
    failures.push(`${m.name}：${(e as Error).message}`);
  }
  if ((i + 1) % 50 === 0) console.log(`  プロフィール ${i + 1}/${listed.length}`);
}
console.log(`プロフィール：読めた ${profiles.length}、読めない ${failures.length}`);
for (const f of failures) console.log(`  ！ ${f}`);

// 4. 一覧とプロフィールの食い違い・書かれていない項目
const issues: string[] = [];
for (const { member: m, facts: f } of profiles) {
  if (m.name.replace(/ /g, "") !== f.name.replace(/ /g, ""))
    issues.push(`氏名：一覧「${m.name}」・プロフィール「${f.name}」`);
  if (m.nameKana !== f.nameKana)
    issues.push(`ふりがな：${m.name} 一覧「${m.nameKana}」・プロフィール「${f.nameKana}」`);
  if (f.birth === null) issues.push(`生年が読めない：${m.name}`);
  if (f.timesElected === null) issues.push(`当選回数が本文にない：${m.name}`);
  else if (f.timesElected !== m.timesElected)
    issues.push(`当選回数：${m.name} 一覧 ${m.timesElected}・本文 ${f.timesElected}`);
  if (f.electedTerms && f.electedTerms.length !== f.timesElected)
    issues.push(`当選した回の数が当選回数と違う：${m.name}（${f.electedTerms.length}）`);
  if (f.asOf === null) issues.push(`「現在」の日付がない：${m.name}`);
}
console.log(`\n確かめること ${issues.length}件：`);
for (const s of issues) console.log(`  - ${s}`);

const tally = (xs: string[]) =>
  [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k} ${n}`)
    .join("、");
console.log(`\n会派（一覧の略称）：${tally(listed.map((m) => m.factionShort))}`);
console.log(`会派（プロフィールの正式名）：${tally(profiles.map((p) => p.facts.factionName))}`);
console.log(
  `選出の書き方：${tally(profiles.map((p) => p.facts.electedFrom.replace(/（.*）/, "（…）")))}`,
);
console.log(
  `最後の当選：${tally(
    profiles.map((p) => {
      const t = p.facts.electedTerms?.at(-1);
      return t
        ? `${t.term}${t.via === "general" ? "" : t.via === "by-election" ? "補" : "繰"}`
        : "記載なし";
    }),
  )}`,
);
console.log(
  `生年の細かさ：${tally(profiles.map((p) => (p.facts.birth ? `${["", "年", "年月", "年月日"][p.facts.birth.date.split("-").length] ?? ""}（${p.facts.birth.wording === "born" ? "生まれ" : "出身"}）` : "なし")))}`,
);
console.log(`肩書：${tally(profiles.map((p) => p.facts.headingTitle ?? "なし"))}`);
console.log(`「現在」の日付：${tally(profiles.map((p) => p.facts.asOf ?? "なし"))}`);
console.log(`\n新たに取得 ${fetched}件（ほかは同じ日に取得済みの原本を使用）`);
