/**
 * 総務省の速報結果（党派別の表）を、選挙（Election）と党派別の結果（ElectionPartyResult）にする。
 * 党派の名前は資料のまま（2行に分かれた名前はつなぐ、注の印は除く）。政党（Party）とはひも付けない。
 */
import type {
  DistrictKind,
  Election,
  ElectionPartyResult,
  ElectionTurnout,
} from "@gikai-lens/schema";
import { PREFECTURES } from "../sources/koshoku/tables.ts";
import type { ChamberKey, PartySeats, SeatTier, TurnoutTable } from "../sources/soumu-election.ts";
import { CHAMBER_IDS } from "./kokkai-districts.ts";

export const electionId = (chamber: ChamberKey, n: number) => `election-${chamber}-${n}`;
export const electionName = (chamber: ChamberKey, n: number) =>
  chamber === "shugiin" ? `第${n}回衆議院議員総選挙` : `第${n}回参議院議員通常選挙`;

export function election(chamber: ChamberKey, n: number, date: string, sourceId: string): Election {
  return {
    id: electionId(chamber, n),
    chamberId: CHAMBER_IDS[chamber],
    slug: String(n),
    name: electionName(chamber, n),
    date,
    kind: chamber === "shugiin" ? "general" : "regular",
    sourceId,
  };
}

export const tierKind = (chamber: ChamberKey, tier: SeatTier): DistrictKind => {
  if (tier === "single") return "single-member";
  if (tier === "prefectural") return "councillor-prefectural";
  return chamber === "shugiin" ? "pr-block" : "councillor-national-pr";
};

export interface PartyResultsInput {
  chamber: ChamberKey;
  electionId: string;
  /** 当選人数の表（「合計」を含む） */
  seats: PartySeats[];
  /** 区分ごとの得票数の表（「合計」を含む） */
  votes: Map<SeatTier, Map<string, number>>;
  sourceIds: { seats: string; votes: Map<SeatTier, string> };
}

type Counts = Pick<PartySeats, "new" | "incumbent" | "former" | "total">;
const KEYS = ["new", "incumbent", "former", "total"] as const;
const SEX = ["male", "female", "total"] as const;

/** 党派別の結果と、表の「合計」との突き合わせの問題 */
export function buildPartyResults(input: PartyResultsInput): {
  results: ElectionPartyResult[];
  problems: string[];
} {
  const { chamber, seats, votes, sourceIds } = input;
  const results: ElectionPartyResult[] = [];
  const problems: string[] = [];
  const tiers = [...new Set(seats.map((s) => s.tier))];
  if (tiers.sort().join() !== [...votes.keys()].sort().join()) {
    problems.push(
      `当選人数の区分（${tiers.join("、")}）と得票数の区分（${[...votes.keys()].join("、")}）が合わない`,
    );
  }

  for (const tier of tiers) {
    const kind = tierKind(chamber, tier);
    const rows = seats.filter((s) => s.tier === tier);
    const sum = rows.find((s) => s.party === "合計");
    const tierVotes = votes.get(tier) ?? new Map<string, number>();
    const voteSum = tierVotes.get("合計");
    const votesSource = sourceIds.votes.get(tier) ?? "";
    if (!sum) problems.push(`${kind}：当選人数の表に「合計」がない`);
    if (voteSum === undefined) problems.push(`${kind}：得票数の表に「合計」がない`);

    // 当選人数：政党の合計が「合計」と合うこと（新・前・元、男・女・計のすべて。同時の補欠選挙も）
    const parties = rows.filter((s) => s.party !== "合計");
    const add = (pick: (s: PartySeats) => Counts | null) => {
      const out: Counts = {
        new: { male: 0, female: 0, total: 0 },
        incumbent: { male: 0, female: 0, total: 0 },
        former: { male: 0, female: 0, total: 0 },
        total: { male: 0, female: 0, total: 0 },
      };
      for (const p of parties) {
        const c = pick(p);
        if (c) for (const k of KEYS) for (const x of SEX) out[k][x] += c[k][x];
      }
      return out;
    };
    const zero = add(() => null);
    if (sum && JSON.stringify(add((p) => p)) !== JSON.stringify({ ...zero, ...pickCounts(sum) })) {
      problems.push(`${kind}：政党ごとの当選人数の合計が「合計」と合わない`);
    }
    if (
      sum &&
      JSON.stringify(add((p) => p.byElection)) !== JSON.stringify(sum.byElection ?? zero)
    ) {
      problems.push(`${kind}：同時の補欠選挙の当選人数の合計が「合計」と合わない`);
    }
    // 得票数：政党の合計が「合計」と合うこと（按分の小数があるので 0.01 まで）
    const partyVotes = [...tierVotes].filter(([n]) => n !== "合計");
    const total = partyVotes.reduce((a, [, v]) => a + v, 0);
    if (voteSum !== undefined && Math.abs(total - voteSum) > 0.01) {
      problems.push(`${kind}：政党ごとの得票数の合計 ${total} が「合計」${voteSum} と合わない`);
    }

    const names = [...new Set([...parties.map((p) => p.party), ...partyVotes.map(([n]) => n)])];
    for (const party of names) {
      const s = parties.find((p) => p.party === party);
      const v = tierVotes.get(party);
      // この区分に候補者がいない党派（当選0人で得票数の表にない）は記録しない
      if (v === undefined && (!s || (s.total.total === 0 && !s.byElection))) continue;
      results.push({
        electionId: input.electionId,
        party,
        kind,
        elected: s
          ? {
              value: {
                ...pickCounts(s),
                ...(s.byElection ? { concurrentByElection: s.byElection } : {}),
              },
              sourceId: sourceIds.seats,
            }
          : { value: null, sourceId: sourceIds.seats, note: "当選人数の表にこの名前がない" },
        votes:
          v !== undefined
            ? { value: v, sourceId: votesSource }
            : { value: null, sourceId: votesSource, note: "得票数の表にこの名前がない" },
      });
    }
  }
  return { results, problems };
}

function pickCounts(s: PartySeats): Counts {
  return { new: s.new, incumbent: s.incumbent, former: s.former, total: s.total };
}

/** 都道府県別の有権者数・投票者数の表を、投票率のもとの数にする。47都道府県がそろっていなければ止める */
export function electionTurnout(
  chamber: ChamberKey,
  electionId: string,
  table: TurnoutTable,
  sourceId: string,
): ElectionTurnout {
  const names = new Set(PREFECTURES.map((p) => p.name));
  const unknown = [...table.prefectures.keys()].filter((n) => !names.has(n));
  if (unknown.length > 0)
    throw new Error(`有権者数の表：都道府県でない行があります: ${unknown.join("、")}`);
  return {
    electionId,
    kind: chamber === "shugiin" ? "single-member" : "councillor-prefectural",
    national: table.national,
    prefectures: PREFECTURES.map((p) => {
      const counts = table.prefectures.get(p.name);
      if (!counts) throw new Error(`有権者数の表：${p.name}の行がありません`);
      return { prefCode: p.code, counts };
    }),
    sourceId,
  };
}
