/**
 * 総務省の速報結果から、衆参の選挙と党派別の結果を作る（取得・読み込み・突き合わせ）。
 * 衆議院議員総選挙は、候補者ごとの資料（小選挙区の候補者別得票数・比例代表の当選人。PDF か Excel）も読む
 * （議員との突き合わせは、議員を取り込んだあとに normalize/candidates.ts で行う）。
 * 資料の外字や、文字になっていない名前は、運営者が字形を見て登録した書き起こし（data/curated/pdf-text/）を使う。
 */
import type { CuratedPdfText, Election, ElectionPartyResult, Source } from "@gikai-lens/schema";
import { pdfTextFixes, unusedPdfTextFixes } from "../curated/pdf-text.ts";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { buildPartyResults, election, electionName } from "../normalize/elections.ts";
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
  electionDate,
  type PartyTable,
  pageLinks,
  parseElectionIndex,
  parseSeatsTable,
  parseVotesTable,
  pickPartyTables,
  type SeatTier,
  SOUMU,
} from "../sources/soumu-election.ts";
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

export interface ElectionsBuild {
  sources: Source[];
  elections: Election[];
  electionResults: ElectionPartyResult[];
  /** 衆議院議員総選挙の候補者ごとの表（古い回から） */
  shugiinCandidates: ShugiinElectionCandidates[];
  /** 取り込まなかった回と理由 */
  skipped: string[];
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

export async function buildElections(
  fetcher: PoliteFetcher,
  repoRoot: string,
  /** 外字・文字になっていない名前の書き起こし（資料の URL ごと） */
  pdfText: ReadonlyMap<string, CuratedPdfText> = new Map(),
): Promise<ElectionsBuild> {
  const out: ElectionsBuild = {
    sources: [],
    elections: [],
    electionResults: [],
    shugiinCandidates: [],
    skipped: [],
    problems: [],
  };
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

  for (const chamber of ["shugiin", "sangiin"] as ChamberKey[]) {
    const index = await obtain(fetcher, repoRoot, SOUMU.index[chamber]);
    const pages = parseElectionIndex(decodePage(index.body), SOUMU.index[chamber], chamber);
    if (pages.length === 0) out.problems.push(`${chamber}：一覧ページに選挙が見つからない`);
    for (const p of pages) {
      const name = electionName(chamber, p.number);
      const page = await obtain(fetcher, repoRoot, p.url);
      const html = decodePage(page.body);
      const tables = pickPartyTables(pageLinks(html, p.url), chamber);
      const seatsLink = tables.get("seats");
      if (!seatsLink) {
        out.skipped.push(`${name}：党派別の表が表計算のファイル（.xls・.xlsx）で公開されていない`);
        continue;
      }
      const base = `src-soumu-${chamber}-${p.number}`;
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
            continue;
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
              continue;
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
    }
  }
  return out;
}
