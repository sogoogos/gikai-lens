/**
 * 総務省の速報結果から、衆参の選挙と党派別の結果を作る（取得・読み込み・突き合わせ）。
 */
import type { Election, ElectionPartyResult, Source } from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { buildPartyResults, election, electionName } from "../normalize/elections.ts";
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
import { readSpreadsheet } from "../util/xls.ts";
import { readXlsx } from "../util/xlsx.ts";

export interface ElectionsBuild {
  sources: Source[];
  elections: Election[];
  electionResults: ElectionPartyResult[];
  /** 取り込まなかった回と理由 */
  skipped: string[];
  problems: string[];
}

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
    }
  }
  return out;
}
