/**
 * 実データ（data/normalized/）を組み立てて確かめる。
 *   選挙区と「郵便番号 → 選挙区」：公職選挙法の別表・郵便番号データ・北海道の振興局の所管区域の表
 *   選挙と党派別の結果：総務省の速報結果（直近の衆議院議員総選挙は、候補者ごとの結果も）
 *   衆議院の議員と会派：衆議院のウェブサイト（議員一覧・会派別の議員数・議員プロフィール。docs/plan.md の決定事項19）
 *   衆議院の委員会と役職：衆議院のウェブサイト（委員名簿。議長・副議長は議員プロフィールの見出しから）
 *   内閣の役職：首相官邸のウェブサイト（閣僚等・副大臣・大臣政務官・内閣総理大臣補佐官の名簿）
 *   国会議員の発言件数：国会会議録検索システムの検索用 API（議員ごとに7日ごと。決定事項24）
 *   政党への所属：政党の公式サイトの所属国会議員の一覧（決定事項33・40）
 *   pnpm data:build
 * 結果は data/normalized/ に、サイトが読む形で書き出す（--out で別の場所に。例 --out data/work/normalized）。
 * --prev <dir>：前回のデータ（既定 data/normalized）。人の ID（URL）・出典の取得日・ページの更新日を引き継ぐ。
 *   ない（manifest.json がない）・読めない・サンプルデータのときは止める（#44）。
 * --first-run：前回のデータがない状態から初めて作る（人の ID を m1 から付ける）。前回のデータがあるときは使えない。
 * --notes <file>：人が確かめてほしい注意を Markdown で書き出す（夜間の取り込みの Pull Request の差分の報告に足す）。
 * 衆議院・参議院・内閣・政党・資金管理団体は、うまくいかなければ、その部分だけ前回のデータのまま進む（決定事項47）。
 * --fallbacks <file>：取り込みに失敗して前回のデータのまま進んだ部分を書き出す（なければ空）。
 *   夜間の取り込みは、これが空でなければ最後に実行を失敗にする（差分がなく Pull Request ができない晩にも気づけるように）。
 * --all-profiles：衆議院の議員プロフィールを、週1回の順番によらず全員分読み直す（読み取りのルールを変えたとき）。
 * --pending <dir>：マージ前の夜間のデータ（data/nightly の data/normalized）。値は使わず、議員プロフィールが
 *   main と違う議員を、週1回の日でなくても取り直すためだけに使う（夜間の更新で、変更が翌晩に消えないように。#45）。
 * --all-speeches：発言件数を、数え直す期限や1回の上限によらず全員分数え直す（数え方を変えたとき。取得に1時間以上かかる）。
 * 確かめに通らなければ書き出さない。書き出した差分は Pull Request で運営者が確認してから取り込む。
 */
import { readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  checkIntegrity,
  clearRegisteredGender,
  publishedYearsOf,
  recordFundsPublication,
} from "@gikai-lens/core";
import {
  checkPageLastmod,
  DatasetError,
  loadDataset,
  loadPreviousDataset,
  updatePageLastmod,
  writeDataset,
} from "@gikai-lens/core/node";
import { Source } from "@gikai-lens/schema";
import { buildCabinetRolesOrKeepPrevious, KANTEI_HOST_INTERVAL } from "../build/cabinet-roles.ts";
import {
  buildDissolutionOrKeepPrevious,
  explainUnavailable,
  overdueMessage,
} from "../build/dissolution.ts";
import { buildElections, withoutNewElections } from "../build/elections.ts";
import { buildFundOrgsOrKeepPrevious } from "../build/fund-orgs.ts";
import { type Kept, keptReport, planForKept } from "../build/keep-previous.ts";
import { buildPartyListsOrKeepPrevious, pausedPartyLists } from "../build/party-memberships.ts";
import { keepRelatedFundReports } from "../build/related-funds.ts";
import { buildRelatedOrgsOrKeepPrevious } from "../build/related-orgs.ts";
import {
  buildSangiinOrKeepPrevious,
  previousSangiin,
  SANGIIN_FETCH_HOURS,
  SANGIIN_HOST_INTERVAL,
  sangiinFetchAllowed,
} from "../build/sangiin.ts";
import { buildShugiinCommitteesOrKeepPrevious } from "../build/shugiin-committees.ts";
import {
  buildShugiinMembersOrKeepPrevious,
  readPendingNightly,
  SHUGIIN_HOST_INTERVAL,
} from "../build/shugiin-members.ts";
import { buildSpeechStatsFromApi, NDL_HOST_INTERVAL } from "../build/speech-stats.ts";
import { readCuratedCabinetPosts, readCuratedCabinetTurnover } from "../curated/cabinet-posts.ts";
import { readCuratedDepartures } from "../curated/departures.ts";
import { applyCuratedHereditary, readCuratedHereditary } from "../curated/hereditary.ts";
import { readCuratedPartyLists } from "../curated/party-lists.ts";
import { readCuratedPdfText } from "../curated/pdf-text.ts";
import { readCuratedSpeechSpeakers, speakerAliases } from "../curated/speech-speaker.ts";
import { applyCuratedWomen, readCuratedWomen, womenNotes } from "../curated/women.ts";
import { obtain } from "../fetch/cached.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import { buildCabinetHistory } from "../normalize/cabinet-history.ts";
import {
  buildCandidateResults,
  buildPastCandidateResults,
  linkPastResults,
  pastKey,
  recordedCandidateResults,
} from "../normalize/candidates.ts";
import { recordChanges } from "../normalize/changes.ts";
import {
  buildFormerMembers,
  endAtDissolution,
  shugiinMatchPool,
} from "../normalize/former-members.ts";
import {
  assembleKokkaiDataset,
  keepUnchangedSources,
  kokkaiChambers,
  sameContent,
} from "../normalize/kokkai-dataset.ts";
import {
  buildKokkaiDistricts,
  CHAMBER_IDS,
  checkKokkaiDistricts,
  type Since,
  sinceNote,
} from "../normalize/kokkai-districts.ts";
import { buildSangiinCandidateResults } from "../normalize/sangiin-candidates.ts";
import {
  appendixTable,
  contentInUse,
  EGOV_LAW,
  type LawData,
  type LawNode,
  type LawRevision,
  lawDataUrl,
  lawElementUrl,
  lawPageUrl,
  lawRevisionsUrl,
  mainProvisionArticle,
  textOf,
} from "../sources/egov-law.ts";
import {
  PAST_ELECTIONS_FILE,
  PastElectionsFile,
  pastElectionsFrom,
} from "../sources/estat-past-elections.ts";
import {
  censusTownBases,
  ESTAT_TOWNS,
  ESTAT_TOWNS_FILE,
  EstatTownsFile,
} from "../sources/estat-towns.ts";
import {
  HOKKAIDO_BUREAU,
  pageUpdatedOn,
  parseBureauTable,
  REVIEWED_TABLE_SHA256,
  tableDigest,
} from "../sources/hokkaido-bureau.ts";
import { SOURCE_HOSTS } from "../sources/hosts.ts";
import { JAPANPOST, parseUtfKenAll } from "../sources/japanpost.ts";
import { CABINETS_FILE, CabinetsFile } from "../sources/kantei-rekidai.ts";
import {
  OFFICE_AREAS_FILE,
  OfficeAreasFile,
  officeSourceId,
} from "../sources/koshoku/office-areas.ts";
import {
  buildOfficeTowns,
  type OfficeTowns,
  unmatchedOfficeTowns,
} from "../sources/koshoku/offices.ts";
import {
  alignedCensusTowns,
  type BureauAreas,
  buildCoverage,
  bureauShortName,
  muniKey,
  normalizeTown,
  resolvePostal,
  unmatchedTownRefs,
  usesCensusTowns,
} from "../sources/koshoku/resolve.ts";
import {
  type Application,
  applicationOf,
  applicationProblems,
  type LawPart,
  type Waiting,
  waitingOf,
  waitingOver,
} from "../sources/koshoku/reviewed-application.ts";
import {
  REVIEWED_UNMATCHED_OFFICE_TOWNS,
  REVIEWED_UNMATCHED_TOWNS,
  TOWN_ALIASES,
} from "../sources/koshoku/reviewed-towns.ts";
import {
  type ChamberSeats,
  KOSHOKU_LAW_ID,
  PREFECTURES,
  parseCouncillorDistricts,
  parsePrBlocks,
  parseSeatsArticle,
  parseSingleMemberDistricts,
} from "../sources/koshoku/tables.ts";
import { CABINET_SPEECH_POSTS_FILE, CabinetSpeechPostsFile } from "../sources/ndl-cabinet-posts.ts";
import { PARTY_HOST_INTERVALS } from "../sources/party-sites.ts";
import { ELECTORS_FILE, ElectorsFile, electorsFrom } from "../sources/soumu-electors.ts";
import {
  PARTY_SUBSIDIES_FILE,
  PartySubsidiesFile,
  partySubsidiesFrom,
} from "../sources/soumu-party-subsidies.ts";
import { POPULATION_FILE, PopulationFile, populationFrom } from "../sources/stat-population.ts";
import { jstDate } from "../util/date.ts";
import { readZip } from "../util/zip.ts";
import { KOKKAI_WORDS_FILE, KokkaiWordsFile, kokkaiWordsFrom } from "../words/file.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const { values: args } = parseArgs({
  options: {
    out: { type: "string", default: "data/normalized" },
    prev: { type: "string", default: "data/normalized" },
    "first-run": { type: "boolean", default: false },
    notes: { type: "string" },
    fallbacks: { type: "string" },
    "all-profiles": { type: "boolean", default: false },
    pending: { type: "string" },
    "all-speeches": { type: "boolean", default: false },
  },
});
const outDir = resolve(repoRoot, args.out);

// 前回のデータ（人の ID（URL）・出典の取得日・ページの更新日を引き継ぐ）。取得を始める前に読む
const prevDir = resolve(repoRoot, args.prev);
const loadedPrev = await loadPreviousDataset(prevDir).catch((e: unknown) => {
  console.error(
    `前回のデータ（${relative(repoRoot, prevDir)}）が読めないので止めます。前回なしとして進めると、人の ID と URL が初めから付け直されます`,
  );
  console.error(e instanceof DatasetError ? e.message : e);
  process.exit(1);
});
// 登録した性別（決定事項60）は、毎晩、登録ファイルから入れ直す（取り下げた登録を残さないため）
const prevDs = loadedPrev && {
  ...loadedPrev,
  people: loadedPrev.people.map(clearRegisteredGender),
};
// 前回のデータがないのを「初回」として進めると、打ち間違いなどで全員の ID と URL が付け直される。
// 初めて作るときだけ --first-run で明示する
if (!prevDs && !args["first-run"]) {
  console.error(
    `前回のデータ（${relative(repoRoot, prevDir)}/manifest.json）がないので止めます。--prev の場所を確かめてください。前回のデータがない状態から初めて作るときだけ、--first-run を付けて実行します`,
  );
  process.exit(1);
}
if (prevDs && args["first-run"]) {
  console.error(
    `前回のデータ（${relative(repoRoot, prevDir)}）があるので、--first-run は使えません（人の ID が付け直されるため）`,
  );
  process.exit(1);
}
if (prevDs && prevDs.manifest.mode !== "real") {
  console.error(
    `前回のデータ（${relative(repoRoot, prevDir)}）が実データではない（mode=${prevDs.manifest.mode}）`,
  );
  process.exit(1);
}
console.log(
  prevDs
    ? `前回のデータ：${relative(repoRoot, prevDir)}/（議員 ${prevDs.people.length}人、発番済みの人の ID m${prevDs.manifest.lastPersonNumber} まで）`
    : `前回のデータなし（--first-run。初めて作る）`,
);
const fetcher = new PoliteFetcher({
  hostIntervalsMs: {
    ...SHUGIIN_HOST_INTERVAL,
    ...SANGIIN_HOST_INTERVAL,
    ...KANTEI_HOST_INTERVAL,
    ...NDL_HOST_INTERVAL,
    ...PARTY_HOST_INTERVALS,
  },
  // 取得するのは出典のサイトだけ（sources/hosts.ts）。ページの中のリンクや転送の行き先がほかのサイトなら、取りにいかずに止める
  allowedHosts: SOURCE_HOSTS,
});
const problems: string[] = [];
/** 人が確かめてほしい注意（取り込みは止めない。--notes で書き出し、差分の報告に足す） */
const reviewNotes: string[] = [];
/** 取り込みに失敗して前回のデータのまま進んだ部分（--fallbacks で書き出す。夜間の取り込みは最後に失敗にする） */
const fallbacks: string[] = [];
const check = (ok: boolean, message: string) => {
  if (!ok) problems.push(message);
};
/**
 * 前回のデータのまま進んだ部分を知らせる（決定事項47）。公式のサイトが見せていないだけなら、Pull Request の本文で知らせる。
 * そうでなければ人が直すまで続くので、夜間の取り込みを最後に失敗にもする
 */
const reportKept = (kept: Kept | null) => {
  if (!kept) return;
  const report = keptReport(kept);
  reviewNotes.push(...report.notes);
  fallbacks.push(...report.fallbacks);
  console.log("  ！ 前回のデータのまま進む。理由：");
  for (const d of kept.details) console.log(`    - ${d}`);
};

// 1. 取得（同じ日に取得済みなら再利用）
const jp = await obtain(fetcher, repoRoot, JAPANPOST.zipUrl);
const law = await obtain(fetcher, repoRoot, lawDataUrl(KOSHOKU_LAW_ID));
const hkd = await obtain(fetcher, repoRoot, HOKKAIDO_BUREAU.url);
for (const [label, o] of [
  ["郵便番号データ", jp],
  ["公職選挙法", law],
  ["北海道の振興局の所管区域", hkd],
] as const) {
  console.log(
    `${label}：${o.reused ? "保存済みの原本" : "取得"} ${o.snapshot.path}（sha256 ${o.snapshot.sha256.slice(0, 12)}…）`,
  );
}

// 2. 読み込み
const csv = readZip(jp.body).find((e) => e.name.toLowerCase().endsWith(".csv"));
if (!csv) throw new Error("ZIP の中に CSV がありません");
const towns = parseUtfKenAll(new TextDecoder("utf-8", { fatal: true }).decode(csv.data));
const lawData = JSON.parse(new TextDecoder().decode(law.body)) as LawData;
console.log(
  `公職選挙法：${lawData.revision_info.law_revision_id}（施行 ${lawData.revision_info.amendment_enforcement_date ?? "不明"}）`,
);

/** 施行中の版の内容。まだ使われていない改正があれば、その部分は下で1つ前の版に替える */
const root = lawData.law_full_text;
const enforced = {
  singles: parseSingleMemberDistricts(appendixTable(root, "別表第一")),
  blocks: parsePrBlocks(appendixTable(root, "別表第二")),
  councillor: parseCouncillorDistricts(appendixTable(root, "別表第三")),
  seats: parseSeatsArticle(mainProvisionArticle(root, "4")),
};

// 2a. 別表・第四条が、いつの改正で今の内容になったか（e-Gov 法令 API の改正履歴で、古い版へさかのぼって比べる）
const revisionsRaw = await obtain(fetcher, repoRoot, lawRevisionsUrl(KOSHOKU_LAW_ID));
const revisions = (
  JSON.parse(new TextDecoder().decode(revisionsRaw.body)) as { revisions: LawRevision[] }
).revisions;
const current = revisions.find((r) => r.current_revision_status === "CurrentEnforced");
check(
  current?.law_revision_id === lawData.revision_info.law_revision_id,
  `改正履歴の施行中の版（${current?.law_revision_id}）と、取得した法令の版（${lawData.revision_info.law_revision_id}）が違う`,
);
let fetchedElements = 0;
const element = async (revisionId: string, elm: string): Promise<LawNode> => {
  const o = await obtain(fetcher, repoRoot, lawElementUrl(revisionId, elm));
  if (!o.reused) fetchedElements++;
  return (JSON.parse(new TextDecoder().decode(o.body)) as { law_full_text: LawNode }).law_full_text;
};
const titled = (node: LawNode, title: string): LawNode => {
  const head = node.children.find(
    (c): c is LawNode => typeof c !== "string" && c.tag === "AppdxTableTitle",
  );
  if (node.tag !== "AppdxTable" || !head || textOf(head).trim() !== title)
    throw new Error(`${title} ではありません`);
  return node;
};
/** 附則の経過措置の登録から、使われ始めた日を決める。登録がなければ止める */
const applied = (
  label: string,
  s: Omit<Since, "applied">,
  part: LawPart,
  unreadable: LawRevision[] = [],
): Application => {
  const a = applicationOf(s.lawNum, part);
  check(
    a !== null,
    `${label}：${s.lawTitle}（${s.lawNum}、${s.date} 施行）の附則の経過措置を確かめていない。いつの選挙から使われるかを附則で確かめ、REVIEWED_APPLICATIONS に登録する（packages/pipeline/src/sources/koshoku/reviewed-application.ts）。まだ使われていない改正なら、「待ち」（waiting）で登録すると、使われ始めるまで1つ前の版を使う${
      unreadable.length > 0
        ? `。読めなかった版がある（${unreadable.map((r) => r.law_revision_id).join("、")}）ので、この改正で変わったのではないかもしれない。登録する前に、取り込み直して確かめる`
        : ""
    }`,
  );
  return a ?? { from: s.date, electionId: null, note: "未確認" };
};
/** 施行されたが、まだ使われていない改正（部分ごと） */
const waitingLaws: { label: string; law: string; enforcedOn: string; registration: Waiting }[] = [];
const sinceOf = async <T>(
  label: string,
  part: LawPart,
  elm: string,
  read: (node: LawNode) => T,
  expected: T,
): Promise<{ since: Since; value: T }> => {
  const canonical = async (id: string) => JSON.stringify(read(await element(id, elm)));
  const r = await contentInUse(revisions, canonical, (num) => waitingOf(num, part) !== null);
  check(
    (await canonical(current?.law_revision_id ?? "")) === JSON.stringify(expected),
    `${label}：一部だけ取得した内容が、法令全体の内容と違う`,
  );
  for (const w of r.waiting) {
    const registration = waitingOf(w.amendment_law_num, part);
    if (!registration) continue;
    const enforcedOn = w.amendment_enforcement_date ?? "";
    waitingLaws.push({
      label,
      law: `${w.amendment_law_title}（${w.amendment_law_num}、${enforcedOn}施行）`,
      enforcedOn,
      registration,
    });
  }
  check(
    !r.reachedOldest,
    `${label}：取得できるいちばん古い版（${r.since.amendment_enforcement_date}）まで同じ内容で、いつからの内容か分からない`,
  );
  const s = r.since;
  const law = {
    date: s.amendment_enforcement_date ?? "",
    lawTitle: s.amendment_law_title,
    lawNum: s.amendment_law_num,
  };
  // 施行前の版が読めなくても、いつの改正で今の内容になったかには関係しない
  const unreadable = r.unreadable.filter((u) => !r.upcoming.includes(u));
  const base = applied(label, law, part, unreadable);
  // 待ちが重なっていれば、次に使われる（いちばん古い）改正
  const next = waitingLaws.filter((w) => w.label === label).at(-1);
  // 出典の法令のページは施行中の版なので、1つ前の版を使っていることを注記に書く
  const result: Since = {
    ...law,
    applied: next
      ? {
          ...base,
          note: `${base.note}。${next.law}の内容は、まだ使われていない（${next.registration.note}）`,
        }
      : base,
  };
  console.log(`${label}：${sinceNote("今の内容", result)}`);
  for (const u of r.upcoming) {
    reviewNotes.push(
      r.unreadable.includes(u)
        ? `公職選挙法の${label}：施行前の版（${u.law_revision_id}）を読めず、変わるかを確かめられない`
        : `公職選挙法の${label}：施行前の改正で変わる（${u.amendment_law_title}、${u.amendment_law_num}、${u.amendment_enforcement_date ? `${u.amendment_enforcement_date}施行` : "施行日は未定"}）。施行されると取り込みが止まるので、その前に附則の経過措置を確かめ、施行のあとの選挙から使われる改正なら「待ち」で登録する（packages/pipeline/src/sources/koshoku/reviewed-application.ts。その選挙まで前の版を使う）`,
    );
  }
  return { since: result, value: JSON.parse(r.content) as T };
};
console.log("\n今の内容になった改正：");
const parts = {
  singles: await sinceOf(
    "別表第一（小選挙区）",
    "singles",
    "AppdxTable[1]",
    (n) => parseSingleMemberDistricts(titled(n, "別表第一")),
    enforced.singles,
  ),
  blocks: await sinceOf(
    "別表第二（比例代表ブロック）",
    "blocks",
    "AppdxTable[2]",
    (n) => parsePrBlocks(titled(n, "別表第二")),
    enforced.blocks,
  ),
  councillor: await sinceOf(
    "別表第三（参議院選挙区）",
    "councillor",
    "AppdxTable[3]",
    (n) => parseCouncillorDistricts(titled(n, "別表第三")),
    enforced.councillor,
  ),
  shugiinSeats: await sinceOf(
    "第四条第一項（衆議院の定数）",
    "shugiinSeats",
    "MainProvision-Article_4",
    (n) => parseSeatsArticle(n).shugiin,
    enforced.seats.shugiin,
  ),
  sangiinSeats: await sinceOf(
    "第四条第二項（参議院の定数）",
    "sangiinSeats",
    "MainProvision-Article_4",
    (n) => parseSeatsArticle(n).sangiin,
    enforced.seats.sangiin,
  ),
};
const since = {
  singles: parts.singles.since,
  blocks: parts.blocks.since,
  councillor: parts.councillor.since,
  shugiinSeats: parts.shugiinSeats.since,
  sangiinSeats: parts.sangiinSeats.since,
};
/** 部分ごとの、いま使われている内容 */
const used = {
  singles: parts.singles.value,
  blocks: parts.blocks.value,
  councillor: parts.councillor.value,
  shugiinSeats: parts.shugiinSeats.value,
  sangiinSeats: parts.sangiinSeats.value,
};
// 比例代表（全国）の議員数は第四条第二項にある。使われ始めた日は、参議院の定数（日付で決まる）とは別に、選挙で決まる
const nationalPr: Since = {
  ...since.sangiinSeats,
  applied: applied("第四条第二項（参議院の比例代表の議員数）", since.sangiinSeats, "nationalPr"),
};
console.log(`（版ごとの取得 ${fetchedElements} 件。同じ日に取得済みのものは再利用）`);

const { singles, blocks, councillor } = used;
const seats: ChamberSeats = { shugiin: used.shugiinSeats, sangiin: used.sangiinSeats };
console.log(
  `第四条：衆議院 ${seats.shugiin.total}（小選挙区 ${seats.shugiin.singleMember}・比例代表 ${seats.shugiin.pr}）、参議院 ${seats.sangiin.total}（選挙区 ${seats.sangiin.prefectural}・比例代表 ${seats.sangiin.pr}）`,
);

// 3. 別表の都道府県の並び（定数との突き合わせは、サイトが読む形にしてから行う）
for (const p of PREFECTURES) {
  const inBlocks = blocks.filter((b) => b.prefNames.includes(p.name)).length;
  const inCouncillor = councillor.filter((d) => d.prefNames.includes(p.name)).length;
  const nSingles = singles.filter((s) => s.prefName === p.name).length;
  check(inBlocks === 1, `${p.name} が比例ブロックに ${inBlocks} 回`);
  check(inCouncillor === 1, `${p.name} が参議院選挙区に ${inCouncillor} 回`);
  check(nSingles > 0, `${p.name} の小選挙区がない`);
  const numbers = singles.filter((s) => s.prefName === p.name).map((s) => s.number);
  check(
    numbers.every((n, i) => n === i + 1),
    `${p.name} の区の番号が連番でない（${numbers.join(",")}）`,
  );
  // 都道府県コードと名前の対応を、郵便番号データで確かめる
  const jpName = towns.find((t) => t.prefCode === p.code)?.prefName;
  check(jpName === p.name, `都道府県コード ${p.code}：${p.name} ≠ 郵便番号データの ${jpName}`);
}

// 北海道の振興局の所管区域：表が確認済みのものと同じで、別表第一の管内と1対1に対応すること
const hkdHtml = new TextDecoder("utf-8", { fatal: true }).decode(hkd.body);
const bureauRows = parseBureauTable(hkdHtml);
const digest = tableDigest(bureauRows);
console.log(
  `北海道の振興局の所管区域：${bureauRows.length}局・町村 ${bureauRows.reduce((n, r) => n + r.municipalities.length, 0)}（ページの更新日 ${pageUpdatedOn(hkdHtml) ?? "不明"}）`,
);
check(
  digest === REVIEWED_TABLE_SHA256,
  `北海道の振興局の所管区域の表が、確認済みのものから変わっています（${digest}）。公職選挙法第13条第3項により小選挙区は従前の区域のままなので、変更点を確かめてから REVIEWED_TABLE_SHA256 を更新してください`,
);
const hokkaido = PREFECTURES.find((p) => p.name === "北海道");
const lawBureaus = new Set(
  singles
    .filter((s) => s.prefName === "北海道")
    .flatMap((s) => s.areas.map((a) => a.text))
    .filter((t) => /振興局管内$/.test(t))
    .map((t) => bureauShortName(t, "北海道")),
);
const tableBureaus = new Set(bureauRows.map((r) => r.name));
check(
  lawBureaus.size === tableBureaus.size && [...lawBureaus].every((b) => tableBureaus.has(b)),
  `別表第一の振興局（${[...lawBureaus].join("、")}）と所管区域の表の局（${[...tableBureaus].join("、")}）が合わない`,
);
const bureauAreas: BureauAreas = new Map(
  bureauRows.map((r) => [muniKey(hokkaido?.code ?? "01", r.name), r.municipalities]),
);

// 4. 郵便番号との突き合わせ
const munisByPref = new Map<string, Set<string>>();
for (const t of towns) {
  const s = munisByPref.get(t.prefCode) ?? new Set<string>();
  s.add(t.municipalityName);
  munisByPref.set(t.prefCode, s);
}
const index = buildCoverage(singles, munisByPref, bureauAreas, TOWN_ALIASES);
// 別表の町名が郵便番号データに当たらないもの：確かめた一覧（reviewed-towns.ts）にないものがあれば止める
const unmatched = unmatchedTownRefs(index, towns);
const reviewedUnmatched = new Set(REVIEWED_UNMATCHED_TOWNS.map((r) => `${r.muni} ${r.raw}`));
for (const u of unmatched) {
  check(
    reviewedUnmatched.has(`${u.muni} ${u.raw}`),
    `別表の町名「${u.raw}」（${u.muni}、${u.district}）に当たる町域が郵便番号データにない。表記の違いなら TOWN_ALIASES に、同じ名前の町域がないと確かめたら REVIEWED_UNMATCHED_TOWNS に登録する（packages/pipeline/src/sources/koshoku/reviewed-towns.ts）`,
  );
}
const stillUnmatched = new Set(unmatched.map((u) => `${u.muni} ${u.raw}`));
for (const r of REVIEWED_UNMATCHED_TOWNS) {
  if (!stillUnmatched.has(`${r.muni} ${r.raw}`))
    console.log(
      `  ！ 確かめた一覧の「${r.raw}」（${r.muni}）は、いまは郵便番号データの町域に当たる。一覧から外してよいか確かめる`,
    );
}
console.log(
  `別表の町名で郵便番号データに当たらないもの：${unmatched.length}件（確かめた一覧 ${REVIEWED_UNMATCHED_TOWNS.length}件）`,
);
const covered = new Set([...index.byMuni.values()].flatMap((es) => es.map((e) => e.district)));
for (const s of singles) {
  const p = PREFECTURES.find((x) => x.name === s.prefName);
  check(
    covered.has(`${p?.code}-${s.number}`),
    `${s.prefName}第${s.number}区に当たる市区町村がない`,
  );
}
// 令和2年国勢調査の町丁・字の名前（data/reference/。運営者が取得して置いたもの。#72・決定事項30）。
// 別表の町名がすべてこの一覧にある市区町村だけ、別表に名前のない町域を「第N区に属しない区域」の区に決めるのに使う
const estat = EstatTownsFile.parse(
  JSON.parse(await readFile(join(repoRoot, ESTAT_TOWNS_FILE), "utf8")),
);
const muniOfCode = new Map(
  towns.map((t) => [t.municipalityCode, muniKey(t.prefCode, t.municipalityName)]),
);
const censusByMuni = new Map<string, Set<string>>();
for (const m of estat.municipalities) {
  const key = muniOfCode.get(m.code);
  if (key) censusByMuni.set(key, censusTownBases(m.towns));
  else console.log(`  ！ 国勢調査の町名の一覧の ${m.code}（${m.name}）が、郵便番号データにない`);
}
const { aligned: census, misaligned } = alignedCensusTowns(index, censusByMuni);
// 国勢調査の町名を使える市区町村（町名を挙げ、残りを「属しない区域」とし、管内では分けていない所）
const listedMunis = [...index.byMuni].filter(([, es]) => usesCensusTowns(es)).map(([k]) => k);
const noCensus = listedMunis.filter((k) => !censusByMuni.has(k));
const muniName = (k: string) => k.slice(k.indexOf(":") + 1);
console.log(
  `国勢調査の町名の一覧（${estat.retrievedAt} 取得）：別表が町名を挙げて残りを「属しない区域」とする市区町村 ${listedMunis.length} のうち、町名がそろう ${census.size}、そろわない ${misaligned.length}${
    misaligned.length > 0
      ? `（${misaligned
          .slice(0, 10)
          .map((m) => `${muniName(m.muni)} ${m.missing.length}`)
          .join("、")}）`
      : ""
  }、一覧がない ${noCensus.length}${noCensus.length > 0 ? `（${noCensus.slice(0, 10).map(muniName).join("、")}。一覧を取り直す：pnpm data:fetch:estat-towns）` : ""}`,
);
// 条例の支所の受け持ちの町名（data/reference/。運営者が確かめて置いたもの。#72・決定事項86）。
// 別表が「〇〇支所管内」で区を分けている市区町村で、別表に名前のない町域を決めるのに使う
const officeAreas = OfficeAreasFile.parse(
  JSON.parse(await readFile(join(repoRoot, OFFICE_AREAS_FILE), "utf8")),
).municipalities;
const officeTowns = new Map<string, OfficeTowns>();
const officeSourceIds = new Map<string, string>();
const reviewedOffice = new Set(REVIEWED_UNMATCHED_OFFICE_TOWNS.map((r) => `${r.muni} ${r.town}`));
for (const m of officeAreas) {
  const key = muniOfCode.get(m.code);
  const entries = key ? index.byMuni.get(key) : undefined;
  if (!key || !entries?.some((e) => e.coverage.kind === "office")) {
    console.log(
      `  ！ 支所の受け持ちの一覧の ${m.code}（${m.name}）は、いまの別表では支所の管内で分かれていない（使わない）`,
    );
    continue;
  }
  const names = estat.municipalities.find((x) => x.code === m.code)?.towns ?? [];
  check(
    m.coversAll === true || names.length > 0,
    `${m.name}：国勢調査の町名の一覧がない（pnpm data:fetch:estat-towns で取得する）`,
  );
  const built = buildOfficeTowns(entries, m, names);
  const postalNames = new Set(
    towns
      .filter((t) => t.kind === "named" && muniKey(t.prefCode, t.municipalityName) === key)
      .map((t) => normalizeTown(t.town)),
  );
  for (const town of unmatchedOfficeTowns(built, postalNames))
    check(
      reviewedOffice.has(`${key} ${town}`),
      `条例の支所の受け持ちの「${town}」（${key}）に当たる町が、郵便番号データにも国勢調査にもない。表記の違いでないことを確かめて、REVIEWED_UNMATCHED_OFFICE_TOWNS に登録する（packages/pipeline/src/sources/koshoku/reviewed-towns.ts）`,
    );
  officeTowns.set(key, built);
  officeSourceIds.set(key, officeSourceId(m));
}
const postal = resolvePostal(towns, index, census, officeTowns);
const settledBy = (r: string) => postal.filter((p) => p.reasons.some((x) => x === r)).length;
console.log(
  `支所の管内で分かれる市区町村のうち、条例の受け持ちの町名を使うもの ${officeTowns.size}：支所の町名で決まった郵便番号 ${settledBy("office-town")}、本庁の区に決まった ${settledBy("office-rest")}、候補が複数のまま ${settledBy("split-by-office")}`,
);

const unresolvedBureau = postal.filter((p) => p.reasons.includes("bureau-unresolved")).length;
check(
  unresolvedBureau === 0,
  `振興局・支庁の管内で区が決まらない郵便番号が ${unresolvedBureau} 件（所管区域の表と郵便番号データが合わない）`,
);
const single = postal.filter((p) => p.candidates.length === 1).length;
const multi = postal.filter((p) => p.candidates.length > 1);
const none = postal.filter((p) => p.candidates.length === 0);
const pct = (n: number) => `${((n / postal.length) * 100).toFixed(1)}%`;
console.log(
  `\n郵便番号 ${postal.length} 件のうち、小選挙区が1つに決まる ${single}（${pct(single)}）、候補が複数 ${multi.length}（${pct(multi.length)}）、見つからない ${none.length}`,
);

const reasonCount = new Map<string, number>();
for (const p of multi) for (const r of p.reasons) reasonCount.set(r, (reasonCount.get(r) ?? 0) + 1);
console.log(`候補が複数になる理由：${[...reasonCount].map(([r, n]) => `${r} ${n}`).join("、")}`);
const byPref = new Map<string, number>();
for (const p of multi) {
  const pc = p.candidates[0]?.split("-")[0] ?? "";
  byPref.set(pc, (byPref.get(pc) ?? 0) + 1);
}
console.log(
  `候補が複数の多い都道府県：${[...byPref]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([c, n]) => `${PREFECTURES.find((p) => p.code === c)?.name} ${n}`)
    .join("、")}`,
);

if (index.warnings.length > 0) {
  console.log(`\n郵便番号データと名前が合わない区域（${index.warnings.length}件）：`);
  for (const w of index.warnings.slice(0, 30)) console.log(`  - ${w}`);
}
if (index.renamed.length > 0) {
  console.log(
    `\n別表の名前が今の市区町村名にない区域（従前の区域のまま。新しい区からは決められない）：`,
  );
  for (const r of index.renamed) console.log(`  - ${r.lawName}（${r.district}）`);
}
if (index.bureaus.length > 0) {
  const prefs = [...new Set(index.bureaus.map((b) => b.prefCode))];
  console.log(
    `振興局・支庁の管内：${prefs.map((c) => `${PREFECTURES.find((p) => p.code === c)?.name} ${index.bureaus.filter((b) => b.prefCode === c).length}件`).join("、")}`,
  );
}

// 6. サイトが読む形にして確かめる
const sources: Source[] = [
  {
    id: "src-egov-koshoku",
    url: lawPageUrl(KOSHOKU_LAW_ID),
    title: "公職選挙法",
    publisher: EGOV_LAW.publisher,
    retrievedAt: law.retrievedOn,
    raw: law.snapshot,
    licenseId: "law",
  },
  {
    id: "src-japanpost-ken-all",
    url: JAPANPOST.readmeUrl,
    title: JAPANPOST.title,
    publisher: JAPANPOST.publisher,
    retrievedAt: jp.retrievedOn,
    raw: jp.snapshot,
    licenseId: "japanpost-zipcode",
  },
  {
    id: "src-hokkaido-shicho",
    url: HOKKAIDO_BUREAU.url,
    title: HOKKAIDO_BUREAU.title,
    publisher: HOKKAIDO_BUREAU.publisher,
    retrievedAt: hkd.retrievedOn,
    raw: { ...hkd.snapshot, contentSha256: digest },
    licenseId: HOKKAIDO_BUREAU.licenseId,
  },
];
for (const s of sources) check(Source.safeParse(s).success, `出典 ${s.id} がスキーマに合わない`);
const out = buildKokkaiDistricts({
  singles,
  blocks,
  councillor,
  seats,
  index,
  towns,
  since: { ...since, nationalPr },
  sourceIds: {
    law: "src-egov-koshoku",
    japanpost: "src-japanpost-ken-all",
    hokkaidoBureau: "src-hokkaido-shicho",
    census: "src-estat-2020-towns",
    offices: officeSourceIds,
  },
  census,
  officeTowns,
});
// 国勢調査の町名で区を決めた町域があれば、その出典を足す
if (out.postal.some((t) => t.districtSourceIds.includes("src-estat-2020-towns"))) {
  const s: Source = {
    id: "src-estat-2020-towns",
    url: estat.pageUrl,
    title: estat.title,
    publisher: estat.publisher,
    // 市区町村を足して取り直した日があれば、そのうちいちばん新しい日
    retrievedAt: estat.municipalities.reduce(
      (d, m) => (m.retrievedAt && m.retrievedAt > d ? m.retrievedAt : d),
      estat.retrievedAt,
    ),
    licenseId: ESTAT_TOWNS.licenseId,
  };
  check(Source.safeParse(s).success, `出典 ${s.id} がスキーマに合わない`);
  sources.push(s);
}
// 条例の支所の受け持ちで区を決めた町域があれば、その条例を出典に足す
for (const m of officeAreas) {
  const id = officeSourceId(m);
  if (!out.postal.some((t) => t.districtSourceIds.includes(id))) continue;
  const s: Source = {
    id,
    url: m.ordinance.url,
    title: `${m.ordinance.title}（${m.ordinance.number}）`,
    publisher: m.name,
    retrievedAt: m.ordinance.retrievedAt,
    licenseId: "law",
  };
  check(Source.safeParse(s).success, `出典 ${s.id} がスキーマに合わない`);
  sources.push(s);
}
for (const p of checkKokkaiDistricts(out, seats)) problems.push(p);

// 7. 選挙と党派別の結果（総務省の速報結果）
console.log("\n選挙の党派別の結果（総務省の速報結果）：");
// 総務省の資料の外字・文字になっていない名前の書き起こし（data/curated/pdf-text/。決定事項27）
const pdfText = await readCuratedPdfText(join(repoRoot, "data/curated/pdf-text"));
/** 前回のデータにある回（なければ、初めて作る） */
const knownElections = prevDs ? new Set(prevDs.elections.map((e) => e.id)) : null;
let el = await buildElections(fetcher, repoRoot, pdfText, knownElections);
for (const p of el.problems) problems.push(p);
for (const d of el.deferred) {
  const message = `前回のデータにない選挙の結果を読めないので、まだ載せていない：${d}`;
  reviewNotes.push(message);
  fallbacks.push(message);
  console.log(`  ！ ${message}`);
}
for (const w of el.waiting)
  reviewNotes.push(`新しい選挙の結果の表がまだ載っていないので、載るのを待つ：${w}`);
/** 議員が前回のままの院は、新しい選挙の結果も載せずに待つ（議員の一覧と一緒に替える） */
const holdNewElections = (chamberId: string) => {
  const held = withoutNewElections(el, chamberId, knownElections ?? new Set());
  el = held.elections;
  for (const e of held.dropped)
    reviewNotes.push(
      `${e.name}の結果は、議員の一覧を新しくする晩に一緒に載せるので、まだ載せていない`,
    );
};
// 待ちの改正が使われ始めたら、登録を書き換えるまで、その院の新しい選挙の結果は載せない（前の区割りの議員のまま続ける）
{
  const fresh = el.elections.filter((e) => knownElections && !knownElections.has(e.id));
  for (const w of waitingLaws) {
    const over = waitingOver(w, fresh, jstDate());
    if (!over) {
      console.log(`  ${w.label}：${w.law}は、まだ使われていないので、1つ前の版を使っている`);
      continue;
    }
    if (w.registration.chamberId) holdNewElections(w.registration.chamberId);
    const message = `公職選挙法の${w.label}：${w.law}は「待ち」で登録してあるが、${over}。附則でこの改正が使われることを確かめ、議員一覧が総選挙のあとのものになってから、REVIEWED_APPLICATIONS の登録を、使われ始めた日と選挙を書いたものに書き換える（packages/pipeline/src/sources/koshoku/reviewed-application.ts）。それまでは前の版のまま進む`;
    reviewNotes.push(message);
    fallbacks.push(message);
  }
}
for (const p of applicationProblems(
  [...Object.values(since), nationalPr].map((s) => s.applied),
  el.elections,
))
  problems.push(p);
for (const e of el.elections) {
  const rs = el.electionResults.filter((r) => r.electionId === e.id);
  const seats = rs.reduce((n, r) => n + (r.elected.value?.total.total ?? 0), 0);
  console.log(
    `  ${e.name}（${e.date}）：党派 ${new Set(rs.map((r) => r.party)).size}・当選 ${seats}`,
  );
}
for (const s of el.skipped) console.log(`  取り込まない：${s}`);
// 投票率のもとの数（決定事項58）。前回のデータにあった回が読めなければ、黙って消さずに止める
console.log(`  投票率のもとの数：${el.turnout.length}回分`);
for (const m of el.turnoutMissing) {
  reviewNotes.push(`投票率のもとの数を読めなかった（党派別の結果は載せている）：${m}`);
  console.log(`  ！ 投票率のもとの数を読めない：${m}`);
}
for (const t of prevDs?.electionTurnout ?? [])
  if (!el.turnout.some((x) => x.electionId === t.electionId))
    problems.push(`${t.electionId}：前回のデータにある投票率のもとの数を読めない`);

// 7a. 衆議院の解散（衆議院の国会会期一覧。決定事項47）。総選挙は、前回のデータに載せた回と比べる
//     （新しい総選挙の結果は、総選挙のあとに議員を切り替える晩に載せるので、それまでは解散中のまま）
console.log("\n衆議院の解散（衆議院の国会会期一覧）：");
const dis = await buildDissolutionOrKeepPrevious(
  fetcher,
  repoRoot,
  { elections: prevDs?.elections ?? el.elections, today: jstDate() },
  prevDs ?? null,
);
reportKept(dis.kept);
const dissolution = dis.dissolution;
console.log(
  `  ${dissolution ? `${dissolution.date}に解散している（${dissolution.locator}）` : "解散していない"}、新たに取得 ${dis.fetched}件`,
);
if (
  dissolution &&
  prevDs?.chambers.find((c) => c.id === CHAMBER_IDS.shugiin)?.dissolution?.date !== dissolution.date
)
  reviewNotes.push(
    `衆議院の解散（${dissolution.date}）を、国会会期一覧から記録した。総選挙のあとに議員を切り替えるまで、解散したときの議員のまま載せる`,
  );
// 8. 衆議院の議員と会派（衆議院のウェブサイト）
console.log("\n衆議院の議員と会派（衆議院のウェブサイト）：");
// マージ前の夜間のデータ（--pending）。取得し直す議員を決めるための出典と役職だけを読む。
// 読めなければ使わない（ほかのファイルのスキーマの変更には影響されない）
const pending = args.pending
  ? await readPendingNightly(resolve(repoRoot, args.pending)).catch((e: unknown) => {
      console.log(
        `  ！ マージ前の夜間のデータが読めないので使わない（${e instanceof Error ? e.message.split("\n")[0] : String(e)}）`,
      );
      return undefined;
    })
  : undefined;
// 運営者が登録した、在職の終わり（data/curated/departures/。決定事項35）
const departures = await readCuratedDepartures(join(repoRoot, "data/curated/departures"));
const shuBuilt = await buildShugiinMembersOrKeepPrevious(
  fetcher,
  repoRoot,
  {
    districts: out.districts.filter((d) => d.chamberId === CHAMBER_IDS.shugiin),
    elections: el.elections,
    prev: {
      lastPersonNumber: prevDs?.manifest.lastPersonNumber ?? 0,
      // 人の突き合わせ（ふりがな＋生年月）は、前回の参議院のいまの議員とはしない（同じ読みの別人を同じ人にしない）
      people: prevDs ? shugiinMatchPool(prevDs, departures) : [],
      memberships: prevDs?.memberships ?? [],
      factions: prevDs?.factions ?? [],
      sources: prevDs?.sources ?? [],
      roles: prevDs?.roles ?? [],
    },
    today: jstDate(),
    allProfiles: args["all-profiles"],
    pending,
    // 解散のあとの総選挙の結果があり、一覧が総選挙のあとのものなら、新しい議員に切り替える（決定事項47⑤）
    dissolution,
    // 一覧だけで新しい人を作るとき、同じふりがなの人（参議院議員・元議員など）がいれば知らせる
    noticePeople: prevDs?.people ?? [],
  },
  prevDs ?? null,
);
// 「ご覧いただくことができません」を失敗にしないのは、解散しているときだけ
shuBuilt.kept = explainUnavailable(shuBuilt.kept, dissolution, jstDate());
reportKept(shuBuilt.kept);
for (const p of shuBuilt.problems) problems.push(`衆議院：${p}`);
if (shuBuilt.switchedTo) {
  const pendingCount = shuBuilt.people.filter((p) => p.birthDate.pending).length;
  reviewNotes.push(
    `${shuBuilt.switchedTo.name}のあとの衆議院議員（${shuBuilt.memberships.length}人）に切り替えた。解散したときの議員の在職（${shuBuilt.endedAtDissolution.length}件）は、解散の日で終えた。個別のページがまだない議員は一覧だけで作り、新しい議員 ${pendingCount}人の生年・元官僚は「準備中」にした`,
  );
}
reviewNotes.push(...shuBuilt.notes);
console.log(
  `  議員 ${shuBuilt.people.length}人・会派 ${shuBuilt.factions.length}（${shuBuilt.factions.map((f) => f.shortName).join("、")}）、${shuBuilt.kept ? "前回のデータのまま" : `新たに取得 ${shuBuilt.fetched}件（プロフィールのうち ${shuBuilt.reusedProfiles}件は一覧が前回と同じなので取得せず、前回のデータを使用。${shuBuilt.pendingProfiles}件はマージ前の夜間のデータでプロフィールが変わっていた、または議長・副議長なので取り直し）`}`,
);

// 8b. 参議院の議員・会派と、委員会・調査会・審査会（参議院のウェブサイト。決定事項32）
console.log("\n参議院の議員・会派と委員会（参議院のウェブサイト）：");
const shuIds = new Set(shuBuilt.people.map((p) => p.id));
/** いま解散しているか：総選挙のあとの議員に切り替えた晩からは、解散していない（院の記録から解散の日を外す） */
const stillDissolved = shuBuilt.switchedTo ? null : dissolution;
{
  const late = overdueMessage(stillDissolved, jstDate());
  if (late) {
    reviewNotes.push(late);
    fallbacks.push(late);
  }
}
// 参議院のサイトは、日本時間の夜間（0時〜6時）にだけ取得する。予定の時刻が遅れて時間帯の外になったら、前回のデータのまま進む（決定事項32）
const sangiinNow = sangiinFetchAllowed(new Date());
if (!sangiinNow)
  console.log(
    `  ！ いまは参議院のサイトを取得する時間帯（日本時間 ${SANGIIN_FETCH_HOURS.from}時〜${SANGIIN_FETCH_HOURS.to}時）の外なので、取得せず前回のデータのまま進む`,
  );
/**
 * 前回のデータ（今回の衆議院の一覧に載った人を除く）。衆議院の解散中は除かない：解散したときの衆議院議員は、
 * 解散の日に衆議院議員でなくなっているので、参議院の一覧に載れば院を移った同じ人として、同じ ID につなぐ
 */
const prevForSangiin = {
  people: (prevDs?.people ?? []).filter((p) => stillDissolved !== null || !shuIds.has(p.id)),
  memberships: prevDs?.memberships ?? [],
  factions: prevDs?.factions ?? [],
  committees: prevDs?.committees ?? [],
  roles: prevDs?.roles ?? [],
  sources: prevDs?.sources ?? [],
};
const san = !sangiinNow
  ? { ...previousSangiin(prevForSangiin), kept: null }
  : await buildSangiinOrKeepPrevious(
      fetcher,
      repoRoot,
      {
        districts: out.districts.filter((d) => d.chamberId === CHAMBER_IDS.sangiin),
        elections: el.elections,
        // 衆議院の議員に付けた ID の続きから付ける
        prev: { ...prevForSangiin, lastPersonNumber: shuBuilt.lastPersonNumber },
        today: jstDate(),
        allProfiles: args["all-profiles"],
        pending,
      },
      prevDs ? prevForSangiin : null,
    );
reportKept(san.kept);
// 衆議院の解散中に参議院の一覧に載った、解散したときの衆議院議員は、衆議院の在職を解散の日で終える
const movedIds = new Set(
  stillDissolved ? san.members.people.filter((p) => shuIds.has(p.id)).map((p) => p.id) : [],
);
const movedAtDissolution =
  stillDissolved && movedIds.size > 0 ? endAtDissolution(shuBuilt, movedIds, stillDissolved) : null;
const shu = movedAtDissolution?.shugiin ?? shuBuilt;
for (const p of san.members.people.filter((x) => movedIds.has(x.id))) {
  const was = shuBuilt.people.find((x) => x.id === p.id);
  const birth = (b: string | null | undefined) => b ?? "データなし";
  reviewNotes.push(
    `衆議院の解散中に参議院の議員一覧に載った ${p.name.value}（${p.id}）は、解散したときの衆議院議員 ${was?.name.value}（${p.id}）と、ふりがなが同じで生年が矛盾しない（衆議院の記録 ${birth(was?.birthDate.value)}、参議院の紹介ページ ${birth(p.birthDate.value)}）ので、同じ人とみて、衆議院の在職を解散の日（${dissolution?.date}）で終え、同じ ID で参議院の議員にした。別の人なら、この Pull Request はマージしない（別の人として扱う登録の仕組みはまだないので、解散のあいだは毎晩同じ結果になる。直し方を決めて作る）`,
  );
}
if (movedAtDissolution)
  console.log(
    `  解散中に参議院へ移った人 ${movedIds.size}人：衆議院の在職を解散の日で終えた（衆議院のいまの議員 ${shu.people.length}人）`,
  );
const plan = planForKept({
  shugiin: shu.kept !== null,
  sangiin: san.kept !== null || !sangiinNow,
});
if (prevDs) for (const chamberId of plan.holdElections) holdNewElections(chamberId);
for (const p of san.members.problems) problems.push(`参議院：${p}`);
for (const p of san.committees.problems) problems.push(`参議院の委員会：${p}`);
{
  const sanFactions = san.members.factions.filter((f) => f.validTo === null);
  const kinds = (k: string) => san.committees.committees.filter((c) => c.kind === k).length;
  console.log(
    `  議員 ${san.members.people.length}人・会派 ${sanFactions.length}（${sanFactions.map((f) => f.shortName).join("、")}）、委員会 ${san.committees.committees.length}（常任 ${kinds("standing")}・特別 ${kinds("special")}・調査会 ${kinds("research")}・審査会 ${kinds("council")}）、委員会の役職 ${san.committees.roles.length}、院の役職 ${san.members.roles.map((r) => r.title).join("・") || "なし"}、新たに取得 ${san.fetched}件（紹介ページのうち ${san.reusedProfiles}件は一覧が前回と同じなので取得せず、前回のデータを使用）`,
  );
}
reviewNotes.push(...san.members.notes, ...san.committees.notes);

// 8c. 議員一覧から外れた議員（在職が終わった人）を、元議員として残す（決定事項35）。前からの元議員も引き継ぐ
const former = buildFormerMembers({
  prev: {
    people: prevDs?.people ?? [],
    memberships: prevDs?.memberships ?? [],
    sources: prevDs?.sources ?? [],
  },
  currentPeople: [shu.people, san.members.people],
  departed: [...shu.departed, ...san.members.departed],
  // 解散中に参議院へ移った人と、総選挙のあとに切り替えた晩の、解散したときの議員の在職（どちらも解散の日で終えた）
  dissolved: [...(movedAtDissolution?.ended ?? []), ...shu.endedAtDissolution],
  // 移った人だけが使っていた一覧のページも、終えた在職の出典を「載っていたときの版」に替えるため、外す前の出典を渡す
  liveSources: [...shuBuilt.sources, ...san.members.sources],
  registered: departures,
});
for (const p of former.problems) problems.push(`元議員：${p}`);
reviewNotes.push(...former.notes);
console.log(
  `\n議員一覧から外れた議員：今回 ${shu.departed.length + san.members.departed.length}人、元議員 ${former.people.length}人`,
);
/** 両院の議員と元議員（候補者ごとの結果は衆議院だけ。ほかの手順は両院） */
const kokkaiPeople = [...shu.people, ...san.members.people, ...former.people];
/** 終わった在職（前の院の在職を含む） */
const endedMemberships = former.memberships;
const endedShugiin = endedMemberships.filter((m) => m.chamberId === CHAMBER_IDS.shugiin);
const shugiinAll = [...shu.memberships, ...endedShugiin];
const shugiinIds = new Set(shugiinAll.map((m) => m.personId));
/** 衆議院の議員と、衆議院の在職が終わった人（いま参議院議員の人を含む） */
const shugiinPeople = kokkaiPeople.filter((p) => shugiinIds.has(p.id));

// 8a. 衆議院議員総選挙の候補者ごとの結果（総務省の速報結果の PDF・Excel）。直近の回は議員と結び、
//     比例代表の議員の比例復活を区別する。過去の回は、廃止された区を置き、議員とは確かなときだけ結ぶ（決定事項25・26）
console.log("\n候補者ごとの結果（衆議院議員総選挙）：");
const electionDate = new Map(el.elections.map((e) => [e.id, e.date]));
const scs = [...el.shugiinCandidates].sort((a, b) =>
  (electionDate.get(a.electionId) ?? "").localeCompare(electionDate.get(b.electionId) ?? ""),
);
const sc = scs.at(-1);
const shugiinDistricts = out.districts.filter((d) => d.chamberId === CHAMBER_IDS.shugiin);
const cand = sc
  ? buildCandidateResults({
      ...sc,
      districts: shugiinDistricts,
      partyResults: el.electionResults.filter((r) => r.electionId === sc.electionId),
      people: shugiinPeople,
      memberships: shugiinAll,
    })
  : null;
if (!sc) problems.push("直近の衆議院議員総選挙の候補者ごとの資料が読めない");
for (const p of cand?.problems ?? []) problems.push(`候補者ごとの結果：${p}`);
const past = buildPastCandidateResults({
  elections: scs.slice(0, -1),
  districts: shugiinDistricts,
  partyResults: el.electionResults,
});
for (const p of past.problems) problems.push(`候補者ごとの結果（過去の回）：${p}`);
const readings = new Map<string, string | null>();
for (const e of scs)
  for (const r of e.single)
    readings.set(
      pastKey({
        electionId: e.electionId,
        sourceId: e.sourceIds.single,
        locator: r.locator,
        name: r.name,
      }),
      r.reading,
    );
const linked = cand
  ? linkPastResults({
      candidateResults: [...past.candidateResults, ...cand.candidateResults],
      readings,
      latestElectionId: cand ? (sc?.electionId ?? "") : "",
      electionOrder: scs.map((e) => e.electionId),
      electionTerms: new Map(el.elections.map((e) => [e.id, Number(e.slug)])),
      districts: [...shugiinDistricts, ...past.abolishedDistricts],
      people: shugiinPeople,
      memberships: shugiinAll,
    })
  : null;
out.districts.push(...past.abolishedDistricts);
// 過去の回は、当選人・比例復活の人と、いまの議員と結んだ落選者だけを記録する（決定事項25）
const candidateResults = recordedCandidateResults(
  linked?.candidateResults ?? [],
  sc?.electionId ?? "",
);
// 8a-2. 参議院議員通常選挙の候補者ごとの結果（決定事項72）。議員とは、当選した年・名前・読みで確かめて結ぶ
const sangiinAll = [
  ...san.members.memberships,
  ...endedMemberships.filter((m) => m.chamberId === CHAMBER_IDS.sangiin),
];
const sangiinIds = new Set(sangiinAll.map((m) => m.personId));
const sanCand = buildSangiinCandidateResults({
  elections: el.sangiinCandidates,
  electionDates: electionDate,
  districts: out.districts.filter((d) => d.chamberId === CHAMBER_IDS.sangiin),
  partyResults: el.electionResults,
  people: kokkaiPeople.filter((p) => sangiinIds.has(p.id)),
  memberships: sangiinAll,
});
for (const p of sanCand.problems) problems.push(`候補者ごとの結果（参議院）：${p}`);
reviewNotes.push(...sanCand.review.map((m) => `参議院の候補者ごとの結果：${m}`));
out.districts.push(...sanCand.abolishedDistricts);
candidateResults.push(...sanCand.candidateResults);
console.log(
  `\n候補者ごとの結果（参議院議員通常選挙 ${el.sangiinCandidates.length}回）：読んだ ${sanCand.readRows}行、記録 ${sanCand.candidateResults.length}行、議員とひも付けた ${new Set(sanCand.candidateResults.flatMap((r) => (r.personId ? [r.personId] : []))).size}人、廃止された区 ${sanCand.abolishedDistricts.length}`,
);
for (const w of sanCand.warnings.slice(0, 30)) console.log(`  ！ ${w}`);
// 補欠選挙・繰上当選の年のこともあるので、知らせるだけにする
for (const m of sanCand.missing.slice(0, 30)) console.log(`  ・ ${m}`);
if (cand) {
  const rs = cand.candidateResults;
  const revival = cand.memberships.filter((m) => m.electedVia.value === "pr-revival").length;
  console.log(
    `  直近の回：小選挙区の候補者 ${rs.filter((r) => r.kind === "single-member").length}人・比例代表の当選人 ${rs.filter((r) => r.kind === "pr-block").length}人、議員とひも付けた ${new Set(rs.flatMap((r) => (r.personId ? [r.personId] : []))).size}人（比例復活 ${revival}人）`,
  );
  for (const w of cand.warnings.slice(0, 30)) console.log(`  ！ ${w}`);
}
console.log(
  `  過去の回（${scs.length - 1}回）：候補者ごとの結果 ${past.candidateResults.length}行、廃止された区 ${past.abolishedDistricts.length}、過去の回を結んだ議員 ${linked?.linkedPeople ?? 0}人`,
);
for (const w of linked?.warnings.slice(0, 30) ?? []) console.log(`  ！ ${w}`);
reviewNotes.push(
  ...(linked?.missing ?? []).map(
    (m) => `過去の総選挙の結果：${m}。議員のページの「これまでの総選挙の結果」に出ない`,
  ),
);
/** 衆議院の在職（いまの議員と、在職が終わった人） */
const shugiinMemberships = cand?.memberships ?? shugiinAll;
/** 両院の在職（いまの議員と、在職が終わった人） */
const allMemberships = [
  ...shugiinMemberships,
  ...san.members.memberships,
  ...endedMemberships.filter((m) => m.chamberId !== CHAMBER_IDS.shugiin),
];

// 9. 衆議院の委員会と役職（衆議院のウェブサイトの委員名簿）
console.log("\n衆議院の委員会と役職（委員名簿）：");
const iin = await buildShugiinCommitteesOrKeepPrevious(
  fetcher,
  repoRoot,
  {
    people: shugiinPeople,
    memberships: shugiinAll,
    prevRoles: prevDs?.roles ?? [],
    newTerm: shu.switchedTo !== null,
  },
  prevDs ?? null,
  plan.keepShugiinCommittees,
);
iin.kept = explainUnavailable(iin.kept, dissolution, jstDate());
reportKept(iin.kept);
reviewNotes.push(...iin.notes);
for (const p of iin.problems) problems.push(`衆議院の委員会：${p}`);
const kindCount = (k: string) => iin.committees.filter((c) => c.kind === k).length;
console.log(
  `  委員会 ${iin.committees.length}（常任 ${kindCount("standing")}・特別 ${kindCount("special")}・審査会 ${kindCount("council")}）、委員会の役職 ${iin.roles.length}、院の役職 ${shu.roles.map((r) => r.title).join("・") || "なし"}、新たに取得 ${iin.fetched}件`,
);

// 10. 内閣の役職（首相官邸の名簿）
console.log("\n内閣の役職（首相官邸の名簿）：");
const cab = await buildCabinetRolesOrKeepPrevious(
  fetcher,
  repoRoot,
  { people: kokkaiPeople, memberships: allMemberships, prevRoles: prevDs?.roles ?? [] },
  prevDs ?? null,
);
reportKept(cab.kept);
reviewNotes.push(...cab.notes);
for (const p of cab.problems) problems.push(`内閣の役職：${p}`);
console.log(
  `  国会議員の役職 ${cab.roles.length}${cab.skippedCouncillors > 0 ? `（名簿の参議院議員 ${cab.skippedCouncillors}人は、参議院の議員のデータがないので取り込まない）` : ""}、新たに取得 ${cab.fetched}件`,
);

// 10a. 国会議員の発言件数（国会会議録検索システム）
console.log("\n国会議員の発言件数（国会会議録検索システム）：");
// 会議録での読み：運営者が会議録で本人の発言と確かめて登録したもの（data/curated/speech-speaker/。決定事項24）
const speakers = speakerAliases(
  await readCuratedSpeechSpeakers(join(repoRoot, "data/curated/speech-speaker")),
  kokkaiPeople,
);
for (const p of speakers.problems) problems.push(`会議録での読みの登録：${p}`);
// ここまでで問題があれば書き出さないので、取得を省いて前回の記録だけを使う
const sp = await buildSpeechStatsFromApi(fetcher, {
  aliases: speakers.aliases,
  people: kokkaiPeople,
  memberships: allMemberships,
  prev: { speechStats: prevDs?.speechStats ?? [], sources: prevDs?.sources ?? [] },
  today: jstDate(),
  all: args["all-speeches"],
  skip: problems.length > 0,
});
console.log(
  `  ${sp.speechStats.length}人（今回数えた ${sp.refreshed}人、上限や取得の失敗のため次の日以降に回した ${sp.deferred}人、ほかは前回の記録）、取得 ${sp.requests}件${problems.length > 0 ? "（ほかの手順で問題があるので取得を省いた）" : ""}`,
);
for (const w of sp.warnings.slice(0, 30)) console.log(`  ！ ${w}`);
// 見落とした議事進行の役がないかを、夜間の Pull Request の本文で確かめる（役の名前と件数だけ）
if (sp.roleNote) reviewNotes.push(sp.roleNote);

// 10b. 世襲：運営者が出典を調べて登録したもの（data/curated/hereditary/。決定事項22）
const hered = applyCuratedHereditary(
  kokkaiPeople,
  await readCuratedHereditary(join(repoRoot, "data/curated/hereditary")),
);
for (const p of hered.problems) problems.push(`世襲の登録：${p}`);
console.log(`\n世襲の登録（data/curated/hereditary/）：${hered.applied}人`);

// 10b-2. 性別：運営者が本人・所属政党・院の公表で「女性」と確かめて登録したもの（data/curated/women/。決定事項60）
const women = applyCuratedWomen(
  hered.people,
  await readCuratedWomen(join(repoRoot, "data/curated/women")),
);
for (const p of women.problems) problems.push(`女性の登録：${p}`);
console.log(`女性の登録（data/curated/women/）：${women.applied}人`);

// 10c. 議員の資金管理団体（総務省の政治団体名簿。決定事項31。画面には、政治資金の数値と一緒に出す）。
// 失敗しても止めず、前回のデータのまま進む（buildFundOrgsOrKeepPrevious）
const fund = await buildFundOrgsOrKeepPrevious(
  fetcher,
  repoRoot,
  { people: women.people, memberships: shugiinMemberships, districts: out.districts },
  prevDs ? { orgs: prevDs.politicalOrganizations, sources: prevDs.sources } : null,
);
if (fund.summary) console.log(`\n${fund.summary}`);
reviewNotes.push(...fund.notes);
if (fund.fallback) fallbacks.push(fund.fallback);
// 10c-2. 議員に関係する国会議員関係政治団体（同じ名簿の別の PDF。決定事項49）。
//        失敗しても止めず、前回のデータのまま進む
const related = await buildRelatedOrgsOrKeepPrevious(
  fetcher,
  repoRoot,
  { people: women.people, memberships: shugiinMemberships, districts: out.districts },
  prevDs ? { orgs: prevDs.relatedOrganizations, sources: prevDs.sources } : null,
);
if (related.summary) console.log(`\n${related.summary}`);
reviewNotes.push(...related.notes);
if (related.fallback) fallbacks.push(related.fallback);
// 10d. 資金管理団体の収支報告書の読み取り結果（pnpm data:funds で別に取り込む。決定事項31）。前回のものを引き継ぐ。
//      団体がなくなったもの・別の人の団体になったものは除く
const fundOrgById = new Map(fund.orgs.map((o) => [o.id, o]));
const fundReports = (prevDs?.fundReports ?? []).filter(
  (r) => fundOrgById.get(r.orgId)?.personId === r.personId,
);
const droppedReports = (prevDs?.fundReports.length ?? 0) - fundReports.length;
if (droppedReports > 0)
  reviewNotes.push(
    `資金管理団体の収支報告書の読み取り結果 ${droppedReports}件を、団体がなくなったか別の人の団体になったので除いた`,
  );
const fundReportSourceIds = new Set(fundReports.map((r) => r.sourceId));
const fundReportSources = (prevDs?.sources ?? []).filter((s) => fundReportSourceIds.has(s.id));
//      ほかの国会議員関係政治団体の読み取り結果も、同じように引き継ぐ（決定事項50・51）
const relatedReports = keepRelatedFundReports(prevDs, {
  relatedOrganizations: related.orgs,
  politicalOrganizations: fund.orgs,
});
if (relatedReports.dropped > 0)
  reviewNotes.push(
    `政党の支部・後援会などの収支報告書の読み取り結果 ${relatedReports.dropped}件を、団体が名簿からなくなったか資金管理団体になったので除いた`,
  );

// 10e. 政党への所属と党の代表者（政党の公式サイトの所属国会議員の一覧と代表者のページ。決定事項33）。
//      失敗しても止めず、前回のデータのまま進む（決定事項40。返事を待つと決めた党があれば、どの党も取得しない）
console.log("\n政党への所属と党の代表者（政党の公式サイトの所属国会議員の一覧と代表者のページ）：");
const prevParty = prevDs
  ? {
      parties: prevDs.parties,
      partyMemberships: prevDs.partyMemberships,
      sources: prevDs.sources,
      roles: prevDs.roles,
    }
  : null;
const party = plan.pauseParties
  ? pausedPartyLists(prevParty, allMemberships)
  : await buildPartyListsOrKeepPrevious(
      fetcher,
      repoRoot,
      {
        people: women.people,
        memberships: allMemberships,
        factions: [...shu.factions, ...san.members.factions],
      },
      prevParty,
      undefined,
      () => readCuratedPartyLists(join(repoRoot, "data/curated/party-lists")),
    );
for (const line of party.summary) console.log(`  ${line}`);
reviewNotes.push(...party.notes);
if (party.fallback) fallbacks.push(party.fallback);
// 選挙区ごとの有権者の数（data/reference/。運営者が年に1回ほど取得して置いたもの。決定事項62）
const electors = electorsFrom(
  ElectorsFile.parse(JSON.parse(await readFile(join(repoRoot, ELECTORS_FILE), "utf8"))),
  out.districts,
);
reviewNotes.push(...electors.notes);
for (const n of reviewNotes) console.log(`  ！ ${n}`);

// 11. データセットにまとめる（前回と中身が同じ出典は、前回の取得日のまま）
// 国会議員と並べる人口（data/reference/。運営者が年に1回ほど取得して置いたもの。決定事項61）
const population = populationFrom(
  PopulationFile.parse(JSON.parse(await readFile(join(repoRoot, POPULATION_FILE), "utf8"))),
);
// 古い総選挙の党派別の当選者数（data/reference/。一度だけ書き写したもの。決定事項71）
const pastEl = pastElectionsFrom(
  PastElectionsFile.parse(JSON.parse(await readFile(join(repoRoot, PAST_ELECTIONS_FILE), "utf8"))),
);
// 政党交付金の使い道（data/reference/。運営者が年に1回、公表のあとに取得して置いたもの。決定事項75）
const subsidies = partySubsidiesFrom(
  PartySubsidiesFile.parse(
    JSON.parse(await readFile(join(repoRoot, PARTY_SUBSIDIES_FILE), "utf8")),
  ),
  party.parties,
);
// 国会で出た言葉（data/reference/。運営者が会議録を読んで置いたもの。決定事項78）
const words = kokkaiWordsFrom(
  KokkaiWordsFile.parse(JSON.parse(await readFile(join(repoRoot, KOKKAI_WORDS_FILE), "utf8"))),
);
// 議員の、歴代の内閣での役職（data/reference/。運営者が首相官邸の名簿と国会会議録から取得して置いたもの。決定事項90）
const readReference = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(join(repoRoot, path), "utf8"));
const careers = buildCabinetHistory({
  file: CabinetsFile.parse(await readReference(CABINETS_FILE)),
  speech: CabinetSpeechPostsFile.parse(await readReference(CABINET_SPEECH_POSTS_FILE)),
  curated: await readCuratedCabinetPosts(join(repoRoot, "data/curated/cabinet-posts")),
  turnover: await readCuratedCabinetTurnover(join(repoRoot, "data/curated/cabinet-turnover.json")),
  people: women.people,
  cabinetRoles: cab.roles,
});
for (const n of careers.notes) console.log(`  ！ ${n}`);
reviewNotes.push(...careers.notes);
const prevSources = prevDs?.sources ?? [];
const stepSources = [
  ...sources,
  ...el.sources,
  ...dis.sources,
  ...shu.sources,
  ...iin.sources,
  ...san.members.sources,
  ...san.committees.sources,
  ...cab.sources,
  ...sp.sources,
  ...hered.sources,
  ...women.sources,
  population.source,
  pastEl.source,
  ...subsidies.sources,
  words.source,
  ...careers.sources,
  ...electors.sources,
  ...fund.sources,
  ...related.sources,
  ...fundReportSources,
  ...relatedReports.sources,
  ...party.sources,
];
const stepSourceIds = new Set(stepSources.map((s) => s.id));
const prevLastmod = prevDs?.pageLastmod ?? {};
// 政治資金を公開した年分の記録は、前回のものを引き継ぐ
const prevPublished = publishedYearsOf(prevDs?.manifest);
const assembled = assembleKokkaiDataset({
  relatedFundsShown: (prevPublished.relatedFundsPublishedYears ?? []).length > 0,
  sources: keepUnchangedSources(
    // 元議員だけが使う出典（議員一覧の前の版、元議員のプロフィールなど）を足す
    [...stepSources, ...former.sourcesFor(women.people).filter((s) => !stepSourceIds.has(s.id))],
    prevSources,
  ),
  chambers: kokkaiChambers(
    seats,
    { shugiin: since.shugiinSeats, sangiin: since.sangiinSeats },
    "src-egov-koshoku",
    stillDissolved,
  ),
  districts: out,
  elections: {
    elections: el.elections,
    electionResults: el.electionResults,
    electionTurnout: el.turnout,
    candidateResults,
  },
  members: {
    lastPersonNumber: Math.max(shu.lastPersonNumber, san.members.lastPersonNumber),
    politicalOrganizations: fund.orgs,
    relatedOrganizations: related.orgs,
    fundReports,
    relatedFundReports: relatedReports.reports,
    people: women.people,
    memberships: allMemberships,
    factions: [...shu.factions, ...san.members.factions],
    committees: [...iin.committees, ...san.committees.committees],
    roles: [
      ...shu.roles,
      ...san.members.roles,
      ...cab.roles,
      ...iin.roles,
      ...san.committees.roles,
      ...party.roles,
    ],
    speechStats: sp.speechStats,
    parties: party.parties,
    partyMemberships: party.partyMemberships,
  },
  population: population.population,
  electors: electors.electors,
  pastElections: pastEl.pastElections,
  partySubsidies: subsidies.partySubsidies,
  kokkaiWords: words.kokkaiWords,
  cabinetHistory: careers.history,
  pageLastmod: {},
});
const refDate = assembled.manifest.generatedAt;
// 政治資金を公開した年分（決定事項31）：前回の記録を引き継ぎ、衆議院議員全員がそろった年分があれば足す
const draft = recordFundsPublication(
  {
    ...assembled,
    manifest: {
      ...assembled.manifest,
      ...prevPublished,
    },
  },
  refDate,
);
const today = jstDate();
// 最近の変更：前回のデータと比べて、公式の資料の変更を足す（決定事項36）。マージするまでは毎晩 main から作り直す
const recorded = prevDs
  ? recordChanges(prevDs, draft, today, shu.switchedTo)
  : { changes: [], notes: [] };
for (const n of recorded.notes) {
  reviewNotes.push(n);
  console.log(`  ！ ${n}`);
}
for (const n of womenNotes(
  { ds: draft, refDate },
  loadedPrev && { ds: loadedPrev, refDate: loadedPrev.manifest.generatedAt },
)) {
  reviewNotes.push(n);
  console.log(`  ！ ${n}`);
}
console.log(`\n最近の変更：今回 ${recorded.changes.length}件`);
const withChanges = { ...draft, changes: [...(prevDs?.changes ?? []), ...recorded.changes] };
const ds = {
  ...withChanges,
  pageLastmod: updatePageLastmod(prevLastmod, withChanges, refDate, today),
};
for (const p of checkIntegrity(ds, refDate)) problems.push(`整合性：${p}`);
for (const p of checkPageLastmod(ds, refDate)) problems.push(`ページ更新日：${p}`);

if (problems.length > 0) {
  console.error(`\n確認に失敗（${problems.length}件）。書き出しません：`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

// 12. 書き出して、読み直して確かめる
await writeDataset(outDir, ds);
if (args.notes)
  await writeFile(
    resolve(repoRoot, args.notes),
    reviewNotes.length > 0 ? `${reviewNotes.map((n) => `- ${n}`).join("\n")}\n` : "",
  );
if (args.fallbacks)
  await writeFile(
    resolve(repoRoot, args.fallbacks),
    fallbacks.length > 0 ? `${fallbacks.join("\n")}\n` : "",
  );
const reloaded = await loadDataset(outDir);
const again = [...checkIntegrity(reloaded, refDate), ...checkPageLastmod(reloaded, refDate)];
if (again.length > 0) {
  console.error(`\n書き出したデータの読み直しで問題（${again.length}件）：`);
  for (const p of again) console.error(`  - ${p}`);
  process.exit(1);
}
const changed = ds.sources.filter(
  (s) => !prevSources.some((p) => p.id === s.id && sameContent(p, s)),
);
console.log(
  `\n書き出し：${relative(repoRoot, outDir)}/（議員 ${ds.people.length}人、会派 ${ds.factions.length}、委員会 ${ds.committees.length}・役職 ${ds.roles.length}、選挙区 ${ds.districts.length}、郵便番号の行 ${ds.postal.reduce((n, t) => n + t.areas.length, 0)}、選挙 ${ds.elections.length}・党派別の結果 ${ds.electionResults.length}・候補者ごとの結果 ${ds.candidateResults.length}、データの日付 ${refDate}）`,
);
const ids = changed.map((s) => s.id);
console.log(
  changed.length > 0
    ? `中身が変わった・新しい出典 ${changed.length}件：${ids.slice(0, 6).join("、")}${ids.length > 6 ? " ほか" : ""}`
    : "出典の中身は前回と同じ",
);
console.log(
  "確認：OK（第四条の定数と別表の合計、郵便番号から全選挙区に届くこと、選挙結果の合計、スキーマ、整合性）",
);
