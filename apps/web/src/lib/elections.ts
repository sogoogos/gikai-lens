/**
 * 選挙の結果（党派別の当選人数・得票数）の表示用データをビルド時に組み立てる。
 * 党派の名前は資料の表記のまま。改称・合流した党派を結び付けない。
 */

import {
  compareKana,
  type ElectedSummary,
  type PartyRow,
  partyColors,
  partyRows,
  pastPartyColors,
} from "@gikai-lens/core";
import type {
  Chamber,
  ColorToken,
  DistrictKind,
  Election,
  ElectionPartyResult,
} from "@gikai-lens/schema";
import { ds } from "./data.ts";
import type { SeatBlock, SeatRings } from "./election-seats.ts";

/** 区分の表示名と、表の列の順 */
const KIND_LABEL: [DistrictKind, string][] = [
  ["single-member", "小選挙区"],
  ["pr-block", "比例代表"],
  ["councillor-prefectural", "選挙区"],
  ["councillor-national-pr", "比例代表"],
];

/**
 * 用語の説明（資料の区分の名前）。id は「この結果の見方」の説明の行のアンカーで、
 * 表の党派名に付ける印（components/PartyName.astro）から飛ぶ（#108）
 */
export const LABEL_NOTES: Record<string, { id: string; text: string }> = {
  無所属: { id: "note-mushozoku", text: "政党・政治団体に所属しない候補者。" },
  諸派: {
    id: "note-shoha",
    text: "当選人数・得票数の表で、個別の名前を挙げずにまとめられた政治団体。",
  },
  政党等所属: {
    id: "note-seito-to-shozoku",
    text: "小選挙区で、政党の届出ではなく本人または推薦の届出で立候補した候補者のうち、政党等に所属する人（総務省の表の区分）。",
  },
};

export function electionsOf(chamber: Chamber): Election[] {
  return ds.elections
    .filter((e) => e.chamberId === chamber.id)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

const resultsByElection = new Map<string, ElectionPartyResult[]>();
for (const r of ds.electionResults) {
  resultsByElection.set(r.electionId, [...(resultsByElection.get(r.electionId) ?? []), r]);
}
export const resultsOf = (e: Election) => resultsByElection.get(e.id) ?? [];

const colorCache = new Map<string, Map<string, ColorToken>>();
/** 院のすべての回を通した、党派の名前ごとの色 */
export function colorsFor(chamber: Chamber): Map<string, ColorToken> {
  let colors = colorCache.get(chamber.id);
  if (!colors) {
    colors = partyColors(electionsOf(chamber).flatMap(resultsOf));
    colorCache.set(chamber.id, colors);
  }
  return colors;
}

export interface PastRound {
  name: string;
  date: string;
  total: number;
  /** 当選者の多い順（同数なら名前の字の順。無所属も人数の順） */
  parties: { party: string; printed?: string | undefined; seats: number; colorToken: ColorToken }[];
}

/**
 * 古い総選挙の党派別の当選者数（結果のページのない回。決定事項71）。古い順。
 * 色は、いまの表にもある党派はその色のまま、ない党派は当選者の合計の多い順に3つだけ別の色、残りは灰色
 * （古い回を足しても、ほかの図や表の党派の色が変わらないようにする）
 */
export function pastRoundsOf(chamber: Chamber): { rounds: PastRound[]; sourceId: string } | null {
  const past = ds.pastElections;
  if (past?.chamberId !== chamber.id) return null;
  const colors = pastPartyColors(past.rounds, colorsFor(chamber));
  return {
    sourceId: past.sourceId,
    rounds: past.rounds.map((r) => ({
      name: r.name,
      date: r.date,
      total: r.total,
      parties: r.parties
        .map((p) => ({ ...p, colorToken: colors.get(p.party) ?? "neutral" }))
        .sort((a, b) => b.seats - a.seats || compareKana(a.party, b.party)),
    })),
  };
}

/** 院の結果に出てくる区分（表の列） */
export function kindsOf(chamber: Chamber): { kind: DistrictKind; label: string }[] {
  const present = new Set(electionsOf(chamber).flatMap((e) => resultsOf(e).map((r) => r.kind)));
  return KIND_LABEL.filter(([k]) => present.has(k)).map(([kind, label]) => ({ kind, label }));
}

/** 「第51回」のような短い名前（回次がなければ日付） */
export function shortName(e: Election): string {
  const m = /第(\d+)回/.exec(e.name);
  return m ? `第${m[1]}回` : e.date;
}

/** 共有したときのカードの題名（「第45回衆院選の結果」）。正式な名前だと、LINE では「総選挙」の途中で切れる */
export function electionCardTitle(chamber: Chamber, e: Election): string {
  const kind = { shugiin: "衆院選", sangiin: "参院選" }[chamber.slug ?? ""];
  return kind && /^第\d+回/.test(e.name) ? `${shortName(e)}${kind}の結果` : e.name;
}

export interface ElectionView {
  election: Election;
  rows: (PartyRow & { colorToken: ColorToken })[];
  /** 当選者の合計（当選人数の表にある党派の合計） */
  total: ElectedSummary;
  /** 区分ごとの当選者数 */
  byKind: Map<DistrictKind, number>;
  /** 区分ごとの得票数の合計 */
  votesByKind: Map<DistrictKind, number>;
  /** この回の出典（当選人数の表、区分ごとの得票数の表） */
  sourceIds: string[];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function electionView(chamber: Chamber, election: Election): ElectionView {
  const results = resultsOf(election);
  const colors = colorsFor(chamber);
  const rows = partyRows(results).map((r) => ({
    ...r,
    colorToken: colors.get(r.party) ?? "neutral",
  }));
  const total: ElectedSummary = {
    total: 0,
    female: 0,
    new: 0,
    incumbent: 0,
    former: 0,
    concurrentByElection: 0,
  };
  for (const r of rows) {
    if (!r.elected) continue;
    for (const k of Object.keys(total) as (keyof ElectedSummary)[]) total[k] += r.elected[k];
  }
  const byKind = new Map<DistrictKind, number>();
  const votesByKind = new Map<DistrictKind, number>();
  for (const r of results) {
    byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + (r.elected.value?.total.total ?? 0));
    if (r.votes.value !== null) {
      votesByKind.set(r.kind, round3((votesByKind.get(r.kind) ?? 0) + r.votes.value));
    }
  }
  // 当選人数の表を先に、得票数の表を区分の順に
  const sourceIds = [
    ...new Set([
      ...results.map((r) => r.elected.sourceId),
      ...results.map((r) => r.votes.sourceId),
    ]),
  ];
  return { election, rows, total, byKind, votesByKind, sourceIds };
}

/** 院のすべての回を通した党派の並び（当選者数の合計の多い順、同数なら名前の字の順） */
export function partiesAcross(views: ElectionView[]): string[] {
  const totals = new Map<string, number>();
  for (const v of views) {
    for (const r of v.rows)
      totals.set(r.party, (totals.get(r.party) ?? 0) + (r.elected?.total ?? 0));
  }
  return [...totals].sort(([a, x], [b, y]) => y - x || compareKana(a, b)).map(([p]) => p);
}

/**
 * 当選者の議席図を回ごとに並べられるか。総選挙は全部の議席を選ぶので、当選者がそのまま議場の全体になる。
 * 通常選挙は半数だけを選ぶので、前の回の当選者と合わせて並べる（決定事項87）。2つの混ざった院は並べない
 */
export function hasTimeline(chamber: Chamber): boolean {
  const elections = electionsOf(chamber);
  if (elections.length < 2) return false;
  return elections.every((e) => e.kind === "general") || electsHalves(chamber);
}

/** 半数ずつ選ぶ院か（結果のある選挙が、どれも通常選挙） */
export function electsHalves(chamber: Chamber): boolean {
  const elections = electionsOf(chamber);
  return elections.length > 1 && elections.every((e) => e.kind === "regular");
}

/** 議席図の、1つの選挙の当選者 */
export interface TimelineGroup {
  /** 選挙の名前（「第51回衆議院議員総選挙」） */
  name: string;
  /** 執行の日 */
  date: string;
  total: number;
  /** 当選者の多い順 */
  parties: { party: string; n: number; color: ColorToken }[];
  /** 当選人数の表の出典 */
  sourceId: string | null;
}

/** 議席図の1回分。groups は、総選挙なら1つ、通常選挙なら「その回・前の回」の2つ */
export interface TimelineRound {
  name: string;
  date: string;
  /** 結果のページのない古い回は null */
  election: Election | null;
  total: number;
  groups: [TimelineGroup] | [now: TimelineGroup, before: TimelineGroup];
}

/**
 * 半数ずつ選ぶ選挙を、「その回・前の回」の組にする（古い順に渡す）。回次が1つ違いのものだけを組にする。
 * 間の回のデータがないとき、「前の回」ではない選挙の当選者を内側の輪に置かないため。回次の分からない名前も組にしない
 */
export function halfPairs<T extends { name: string }>(rounds: readonly T[]): [now: T, before: T][] {
  const number = (r: T) => Number(/第(\d+)回/.exec(r.name)?.[1] ?? Number.NaN);
  return rounds.flatMap((now, i): [T, T][] => {
    const before = rounds[i - 1];
    return before && number(now) - number(before) === 1 ? [[now, before]] : [];
  });
}

/** 当選者の議席図に並べる回（古い順）。議席図にしない院は空 */
export function timelineRounds(chamber: Chamber): TimelineRound[] {
  if (!hasTimeline(chamber)) return [];
  const elections = electionsOf(chamber);
  const own = elections.map((e): TimelineGroup & { election: Election } => {
    const view = electionView(chamber, e);
    return {
      election: e,
      name: e.name,
      date: e.date,
      total: view.total.total,
      parties: view.rows.flatMap((r) => {
        const n = r.elected?.total ?? 0;
        return n > 0 ? [{ party: r.party, n, color: r.colorToken }] : [];
      }),
      sourceId: resultsOf(e).find((r) => r.elected.value)?.elected.sourceId ?? null,
    };
  });
  const halves = electsHalves(chamber);
  const past = halves ? null : pastRoundsOf(chamber);
  return [
    ...(past?.rounds ?? []).map((r): TimelineRound => {
      const parties = r.parties.map((p) => ({ party: p.party, n: p.seats, color: p.colorToken }));
      const { name, date, total } = r;
      const sourceId = past?.sourceId ?? null;
      return {
        name,
        date,
        election: null,
        total,
        groups: [{ name, date, total, parties, sourceId }],
      };
    }),
    ...(halves
      ? halfPairs(own).map(
          ([now, before]): TimelineRound => ({
            name: now.name,
            date: now.date,
            election: now.election,
            total: now.total + before.total,
            groups: [now, before],
          }),
        )
      : own.map(
          (now): TimelineRound => ({
            name: now.name,
            date: now.date,
            election: now.election,
            total: now.total,
            groups: [now],
          }),
        )),
  ];
}

/** 議席図に置くまとまり（配置に使う、党派ごとの人数と色だけ） */
export function ringsOf(round: TimelineRound): SeatRings {
  const blocks = (g: TimelineGroup) => g.parties.map((p): SeatBlock => [p.n, p.color]);
  const [now, before] = round.groups;
  return before ? [blocks(now), blocks(before)] : [blocks(now)];
}
