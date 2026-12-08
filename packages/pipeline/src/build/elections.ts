/**
 * 総務省の速報結果から、衆参の選挙と党派別の結果を作る（取得・読み込み・突き合わせ）。
 * 直近の衆議院議員総選挙は、候補者ごとの PDF（小選挙区の候補者別得票数・比例代表の当選人）も読む
 * （議員との突き合わせは、議員を取り込んだあとに normalize/candidates.ts で行う）。
 */
import type { Election, ElectionPartyResult, Source } from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { buildPartyResults, election, electionName } from "../normalize/elections.ts";
import {
  type PrPartySeats,
  type PrWinnerRow,
  parsePrWinners,
  parseSingleMemberCandidates,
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

export interface ElectionsBuild {
  sources: Source[];
  elections: Election[];
  electionResults: ElectionPartyResult[];
  /** 直近の衆議院議員総選挙の候補者ごとの表（読めたもの。議員との突き合わせはまだ） */
  shugiinCandidates: {
    electionId: string;
    single: SingleMemberCandidateRow[];
    pr: { winners: PrWinnerRow[]; seats: PrPartySeats[] };
    sourceIds: { single: string; pr: string };
  } | null;
  /** 取り込まなかった回と理由 */
  skipped: string[];
  problems: string[];
}

/** 候補者ごとの PDF のリンクの名前 */
const CANDIDATE_PDFS = {
  single: /^候補者別得票数（小選挙区）$/,
  pr: /^党派別当選人数（比例代表）$/,
} as const;

const VOTE_TIERS: Record<Exclude<PartyTable, "seats">, SeatTier> = {
  "votes-single": "single",
  "votes-pr": "pr",
  "votes-prefectural": "prefectural",
};

export async function buildElections(
  fetcher: PoliteFetcher,
  repoRoot: string,
): Promise<ElectionsBuild> {
  const out: ElectionsBuild = {
    sources: [],
    elections: [],
    electionResults: [],
    shugiinCandidates: null,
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
    const latest = Math.max(...pages.map((p) => p.number));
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

      // 直近の衆議院議員総選挙：候補者ごとの PDF（比例復活の区別と、小選挙区ごとの候補者の結果）
      if (chamber === "shugiin" && p.number === latest) {
        const links = pageLinks(html, p.url);
        const pick = (re: RegExp) => {
          const hits = links.filter((l) => re.test(l.text) && /\.pdf$/i.test(l.url));
          if (new Set(hits.map((h) => h.url)).size !== 1) {
            out.problems.push(`${name}：「${re.source}」の PDF が ${hits.length}件（1件のはず）`);
            return null;
          }
          return hits[0] ?? null;
        };
        const singleLink = pick(CANDIDATE_PDFS.single);
        const prLink = pick(CANDIDATE_PDFS.pr);
        if (singleLink && prLink) {
          const so = await obtain(fetcher, repoRoot, singleLink.url);
          const po = await obtain(fetcher, repoRoot, prLink.url);
          try {
            out.shugiinCandidates = {
              electionId: election(chamber, p.number, "", "").id,
              single: parseSingleMemberCandidates(readPdf(so.body)),
              pr: parsePrWinners(readPdf(po.body)),
              sourceIds: {
                single: source(
                  `${base}-candidates-single`,
                  singleLink.url,
                  `${name} 速報結果：${singleLink.text}`,
                  so,
                ),
                pr: source(
                  `${base}-winners-pr`,
                  prLink.url,
                  `${name} 速報結果：${prLink.text}`,
                  po,
                ),
              },
            };
          } catch (e) {
            out.problems.push(
              `${name}：候補者ごとの PDF が読めない（${e instanceof Error ? e.message : String(e)}）`,
            );
          }
        }
      }
    }
  }
  return out;
}
