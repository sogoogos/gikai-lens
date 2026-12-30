/**
 * 総務省の速報結果から、衆参の選挙と党派別の結果を作る（取得・読み込み・突き合わせ）。
 * 衆議院議員総選挙は、候補者ごとの資料（小選挙区の候補者別得票数・比例代表の当選人。PDF か Excel）も読む
 * （議員との突き合わせは、議員を取り込んだあとに normalize/candidates.ts で行う）。
 * 資料の外字や、文字になっていない名前は、運営者が字形を見て登録した書き起こし（data/curated/pdf-text/）を使う。
 */
import type {
  CuratedPdfText,
  Election,
  ElectionPartyResult,
  ElectionTurnout,
  Source,
} from "@gikai-lens/schema";
import { pdfTextFixes, unusedPdfTextFixes } from "../curated/pdf-text.ts";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import {
  buildPartyResults,
  election,
  electionName,
  electionTurnout,
} from "../normalize/elections.ts";
import type { SangiinElectionCandidates } from "../normalize/sangiin-candidates.ts";
import {
  type PrPartySeats,
  type PrWinnerRow,
  parsePrWinners,
  parsePrWinnersSheet,
  parseSingleMemberCandidates,
  parseSingleMemberCandidatesSheet,
  type SingleMemberCandidateRow,
} from "../sources/soumu-candidates.ts";
import {
  type ChamberKey,
  decodePage,
  type ElectionPage,
  electionDate,
  type PartyTable,
  pageLinks,
  parseElectionIndex,
  parseSeatsTable,
  parseTurnoutTable,
  parseVotesTable,
  pickPartyTables,
  pickTurnoutTable,
  type SeatTier,
  SOUMU,
} from "../sources/soumu-election.ts";
import {
  parseNationalPrWinners,
  parsePrefecturalCandidates,
  parsePrefecturalCandidatesSheet,
} from "../sources/soumu-sangiin-candidates.ts";
import { readPdf } from "../util/pdf.ts";
import { readSpreadsheet } from "../util/xls.ts";
import { readXlsx } from "../util/xlsx.ts";

/** 衆議院議員総選挙1回の候補者ごとの表（読めたもの。議員との突き合わせはまだ） */
export interface ShugiinElectionCandidates {
  electionId: string;
  single: SingleMemberCandidateRow[];
  pr: { winners: PrWinnerRow[]; seats: PrPartySeats[] };
  sourceIds: { single: string; pr: string };
}

/** 参議院議員通常選挙の候補者ごとの資料のリンクの名前 */
const SANGIIN_CANDIDATE_FILES = {
  prefectural: /^候補者別得票数（選挙区）(（別ウィンドウ）)?$/,
  national: /^党派別名簿登載者別得票数、当選人数（比例代表）(（別ウィンドウ）)?$/,
} as const;

export interface ElectionsBuild {
  sources: Source[];
  elections: Election[];
  electionResults: ElectionPartyResult[];
  /** 投票率のもとの数（読めた回だけ。1回につき1件） */
  turnout: ElectionTurnout[];
  /** 投票率のもとの数を読めなかった回と理由（党派別の結果は載せて進む） */
  turnoutMissing: string[];
  /** 衆議院議員総選挙の候補者ごとの表（古い回から） */
  shugiinCandidates: ShugiinElectionCandidates[];
  /** 参議院議員通常選挙の候補者ごとの表（議員との突き合わせはまだ） */
  sangiinCandidates: SangiinElectionCandidates[];
  /** 取り込まなかった回と理由 */
  skipped: string[];
  /** 前回のデータにない回のうち、読めなかったので今回は載せないものと理由 */
  deferred: string[];
  /** 前からある回より新しいのに、結果の表がまだ載っていない回（載るのを待つ） */
  waiting: string[];
  problems: string[];
}

/** 候補者ごとの資料のリンクの名前（第46回は「（別ウィンドウ）」が付く） */
const CANDIDATE_FILES = {
  single: /^候補者別得票数（小選挙区）(（別ウィンドウ）)?$/,
  pr: /^党派別当選人数（比例代表）(（別ウィンドウ）)?$/,
} as const;

const VOTE_TIERS: Record<Exclude<PartyTable, "seats">, SeatTier> = {
  "votes-single": "single",
  "votes-pr": "pr",
  "votes-prefectural": "prefectural",
};

/** 取り込む前の、空の入れ物 */
const emptyBuild = (): ElectionsBuild => ({
  sources: [],
  elections: [],
  electionResults: [],
  turnout: [],
  turnoutMissing: [],
  shugiinCandidates: [],
  sangiinCandidates: [],
  skipped: [],
  deferred: [],
  waiting: [],
  problems: [],
});

/** 1回分を、項目を落とさずに足す */
function append(out: ElectionsBuild, part: ElectionsBuild): void {
  for (const key of Object.keys(out) as (keyof ElectionsBuild)[])
    (out[key] as unknown[]).push(...part[key]);
}

/** 回の ID（衆参と回次から決まる） */
const electionIdOf = (chamber: ChamberKey, number: number) => election(chamber, number, "", "").id;

export async function buildElections(
  fetcher: PoliteFetcher,
  repoRoot: string,
  /** 外字・文字になっていない名前の書き起こし（資料の URL ごと） */
  pdfText: ReadonlyMap<string, CuratedPdfText> = new Map(),
  /** 前回のデータにある回の ID。初めて作るときは null */
  known: ReadonlySet<string> | null = null,
): Promise<ElectionsBuild> {
  const out = emptyBuild();
  for (const chamber of ["shugiin", "sangiin"] as ChamberKey[]) {
    const index = await obtain(fetcher, repoRoot, SOUMU.index[chamber]);
    const pages = parseElectionIndex(decodePage(index.body), SOUMU.index[chamber], chamber);
    if (pages.length === 0) out.problems.push(`${chamber}：一覧ページに選挙が見つからない`);
    /** 前からある回のうち、いちばん新しいもの */
    const newestKnown = Math.max(
      0,
      ...pages.filter((p) => known?.has(electionIdOf(chamber, p.number))).map((p) => p.number),
    );
    for (const p of pages) {
      // 前回のデータにない回（行われたばかりの選挙）が読めなくても、ほかの更新は止めない（決定事項47）。
      // 資料がそろっていない、名前の外字の書き起こしをまだ登録していないなど
      const isNew = known !== null && !known.has(electionIdOf(chamber, p.number));
      const part = emptyBuild();
      try {
        await readElection(fetcher, repoRoot, pdfText, chamber, p, part);
      } catch (e) {
        if (!isNew) throw e;
        part.problems.push(
          `${electionName(chamber, p.number)}：${e instanceof Error ? e.message : String(e)}`,
        );
      }
      if (isNew && part.problems.length > 0) {
        out.deferred.push(...part.problems);
        continue;
      }
      if (isNew && p.number > newestKnown) part.waiting.push(...part.skipped);
      append(out, part);
    }
  }
  return out;
}

/**
 * 1つの院の、前回のデータにない回を除く。議員が前回のままの晩に、選挙の結果だけが先に新しくなると、
 * 直近の回の当選人と議員が結べないため。議員の一覧と一緒に替える（決定事項47）
 */
export function withoutNewElections(
  el: ElectionsBuild,
  chamberId: string,
  known: ReadonlySet<string>,
): { elections: ElectionsBuild; dropped: Election[] } {
  const dropped = el.elections.filter((e) => e.chamberId === chamberId && !known.has(e.id));
  if (dropped.length === 0) return { elections: el, dropped };
  const ids = new Set(dropped.map((e) => e.id));
  const bases = dropped.map((e) => soumuSourceBase(chamberKeyOf(e.chamberId), Number(e.slug)));
  return {
    elections: {
      ...el,
      elections: el.elections.filter((e) => !ids.has(e.id)),
      electionResults: el.electionResults.filter((r) => !ids.has(r.electionId)),
      turnout: el.turnout.filter((t) => !ids.has(t.electionId)),
      shugiinCandidates: el.shugiinCandidates.filter((c) => !ids.has(c.electionId)),
      sangiinCandidates: el.sangiinCandidates.filter((c) => !ids.has(c.electionId)),
      sources: el.sources.filter((s) => !bases.some((b) => s.id === b || s.id.startsWith(`${b}-`))),
    },
    dropped,
  };
}

const chamberKeyOf = (chamberId: string) => chamberId.replace(/^kokkai-/, "") as ChamberKey;
/** 1回分の出典の ID の先頭 */
const soumuSourceBase = (chamber: ChamberKey, number: number) => `src-soumu-${chamber}-${number}`;

/** 1回分の選挙を読んで out に入れる */
async function readElection(
  fetcher: PoliteFetcher,
  repoRoot: string,
  pdfText: ReadonlyMap<string, CuratedPdfText>,
  chamber: ChamberKey,
  p: ElectionPage,
  out: ElectionsBuild,
): Promise<void> {
  const source = (
    id: string,
    url: string,
    title: string,
    o: Awaited<ReturnType<typeof obtain>>,
  ): string => {
    out.sources.push({
      id,
      url,
      title,
      publisher: SOUMU.publisher,
      retrievedAt: o.retrievedOn,
      raw: o.snapshot,
      licenseId: "pdl-1.0",
    });
    return id;
  };
  const name = electionName(chamber, p.number);
  const page = await obtain(fetcher, repoRoot, p.url);
  const html = decodePage(page.body);
  const tables = pickPartyTables(pageLinks(html, p.url), chamber);
  const seatsLink = tables.get("seats");
  if (!seatsLink) {
    out.skipped.push(`${name}：党派別の表が表計算のファイル（.xls・.xlsx）で公開されていない`);
    return;
  }
  const base = soumuSourceBase(chamber, p.number);
  const pageSource = source(base, p.url, `${name} 速報結果`, page);
  out.elections.push(election(chamber, p.number, electionDate(html), pageSource));

  const read = async (kind: PartyTable) => {
    const link = tables.get(kind);
    if (!link) return null;
    const o = await obtain(fetcher, repoRoot, link.url);
    const id = source(`${base}-${kind}`, link.url, `${name} 速報結果：${link.text}`, o);
    return { id, sheets: readSpreadsheet(o.body, readXlsx) };
  };
  const seatsFile = await read("seats");
  const votes = new Map<SeatTier, Map<string, number>>();
  const voteSources = new Map<SeatTier, string>();
  for (const [kind, tier] of Object.entries(VOTE_TIERS) as [
    Exclude<PartyTable, "seats">,
    SeatTier,
  ][]) {
    const f = await read(kind);
    if (!f) continue;
    votes.set(tier, parseVotesTable(f.sheets));
    voteSources.set(tier, f.id);
  }
  const { results, problems } = buildPartyResults({
    chamber,
    electionId: election(chamber, p.number, "", "").id,
    seats: seatsFile ? parseSeatsTable(seatsFile.sheets) : [],
    votes,
    sourceIds: { seats: seatsFile?.id ?? "", votes: voteSources },
  });
  out.electionResults.push(...results);
  out.problems.push(...problems.map((m) => `${name}：${m}`));

  // 投票率のもとの数（都道府県別の有権者数・投票者数）。読めなくても、党派別の結果は載せて進む。
  // 前回のデータにあった回が読めなくなったときは、cli/build.ts が止める（決定事項58）
  try {
    const link = pickTurnoutTable(pageLinks(html, p.url), chamber);
    if (!link) throw new Error("都道府県別の有権者数・投票者数の表が見つからない");
    const o = await obtain(fetcher, repoRoot, link.url);
    const table = parseTurnoutTable(readSpreadsheet(o.body, readXlsx));
    const id = `${base}-turnout`;
    out.turnout.push(electionTurnout(chamber, election(chamber, p.number, "", "").id, table, id));
    source(id, link.url, `${name} 速報結果：${link.text}`, o);
  } catch (e) {
    out.turnoutMissing.push(`${name}：${e instanceof Error ? e.message : String(e)}`);
  }

  // 衆議院議員総選挙：候補者ごとの資料（比例復活の区別と、小選挙区ごとの候補者の結果）
  if (chamber === "shugiin") {
    const links = pageLinks(html, p.url);
    const pick = (re: RegExp) => {
      const hits = links.filter((l) => re.test(l.text) && /\.(pdf|xlsx?)$/i.test(l.url));
      if (new Set(hits.map((h) => h.url)).size !== 1) {
        out.problems.push(`${name}：「${re.source}」の資料が ${hits.length}件（1件のはず）`);
        return null;
      }
      return hits[0] ?? null;
    };
    const singleLink = pick(CANDIDATE_FILES.single);
    const prLink = pick(CANDIDATE_FILES.pr);
    if (singleLink && prLink) {
      const so = await obtain(fetcher, repoRoot, singleLink.url);
      const po = await obtain(fetcher, repoRoot, prLink.url);
      const sf = pdfTextFixes(pdfText.get(singleLink.url), so.snapshot.sha256);
      const pf = pdfTextFixes(pdfText.get(prLink.url), po.snapshot.sha256);
      const fixProblems = [...sf.problems, ...pf.problems];
      if (fixProblems.length > 0) {
        out.problems.push(...fixProblems.map((m) => `${name}：${m}`));
        return;
      }
      const isPdf = (url: string) => /\.pdf$/i.test(url);
      try {
        const single = isPdf(singleLink.url)
          ? parseSingleMemberCandidates(readPdf(so.body), sf.fixes)
          : parseSingleMemberCandidatesSheet(readSpreadsheet(so.body, readXlsx), sf.fixes);
        const pr = isPdf(prLink.url)
          ? parsePrWinners(readPdf(po.body), pf.fixes)
          : parsePrWinnersSheet(readSpreadsheet(po.body, readXlsx), pf.fixes);
        const unused = [
          ...unusedPdfTextFixes(pdfText.get(singleLink.url), sf.fixes),
          ...unusedPdfTextFixes(pdfText.get(prLink.url), pf.fixes),
        ];
        if (unused.length > 0) {
          out.problems.push(...unused.map((m) => `${name}：${m}`));
          return;
        }
        out.shugiinCandidates.push({
          electionId: election(chamber, p.number, "", "").id,
          single,
          pr,
          sourceIds: {
            single: source(
              `${base}-candidates-single`,
              singleLink.url,
              `${name} 速報結果：${singleLink.text.replace(/（別ウィンドウ）$/, "")}`,
              so,
            ),
            pr: source(
              `${base}-winners-pr`,
              prLink.url,
              `${name} 速報結果：${prLink.text.replace(/（別ウィンドウ）$/, "")}`,
              po,
            ),
          },
        });
      } catch (e) {
        out.problems.push(
          `${name}：候補者ごとの資料が読めない（${e instanceof Error ? e.message : String(e)}）`,
        );
      }
    }
  }

  // 参議院議員通常選挙：候補者ごとの資料（選挙区は PDF か Excel、比例代表は Excel。決定事項72）
  if (chamber === "sangiin") {
    const links = pageLinks(html, p.url);
    // 比例代表は、同じ表が PDF でも載っている回があるので、Excel だけを見る
    const pick = (re: RegExp, ext: RegExp) => {
      const hits = links.filter((l) => re.test(l.text) && ext.test(l.url));
      if (new Set(hits.map((h) => h.url)).size !== 1) {
        out.problems.push(`${name}：「${re.source}」の資料が ${hits.length}件（1件のはず）`);
        return null;
      }
      return hits[0] ?? null;
    };
    const prefLink = pick(SANGIIN_CANDIDATE_FILES.prefectural, /\.(pdf|xlsx?)$/i);
    const natLink = pick(SANGIIN_CANDIDATE_FILES.national, /\.xlsx?$/i);
    if (!prefLink || !natLink) return;
    const po = await obtain(fetcher, repoRoot, prefLink.url);
    const no = await obtain(fetcher, repoRoot, natLink.url);
    const pf = pdfTextFixes(pdfText.get(prefLink.url), po.snapshot.sha256);
    const nf = pdfTextFixes(pdfText.get(natLink.url), no.snapshot.sha256);
    const fixProblems = [...pf.problems, ...nf.problems];
    try {
      if (fixProblems.length === 0) {
        const prefectural = /\.pdf$/i.test(prefLink.url)
          ? parsePrefecturalCandidates(readPdf(po.body), pf.fixes)
          : parsePrefecturalCandidatesSheet(readSpreadsheet(po.body, readXlsx), pf.fixes);
        const national = parseNationalPrWinners(readSpreadsheet(no.body, readXlsx), nf.fixes);
        fixProblems.push(
          ...unusedPdfTextFixes(pdfText.get(prefLink.url), pf.fixes),
          ...unusedPdfTextFixes(pdfText.get(natLink.url), nf.fixes),
        );
        if (fixProblems.length === 0) {
          const title = (text: string) =>
            `${name} 速報結果：${text.replace(/（別ウィンドウ）$/, "")}`;
          out.sangiinCandidates.push({
            electionId: election(chamber, p.number, "", "").id,
            prefectural,
            national,
            sourceIds: {
              prefectural: source(
                `${base}-candidates-prefectural`,
                prefLink.url,
                title(prefLink.text),
                po,
              ),
              national: source(`${base}-winners-pr`, natLink.url, title(natLink.text), no),
            },
          });
        }
      }
    } catch (e) {
      fixProblems.push(
        `候補者ごとの資料が読めない（${e instanceof Error ? e.message : String(e)}）`,
      );
    }
    out.problems.push(...fixProblems.map((m) => `${name}：${m}`));
  }
}
