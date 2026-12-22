/**
 * 議場ビュー（議席図＋レンズ）の表示用データをビルド時に組み立てる。
 */
import {
  addToTally,
  assignSeats,
  emptyTally,
  evaluateLens,
  type LensResult,
  type LensTally,
  layoutHemicycle,
  lensValuePending,
  orderFactionsBySize,
} from "@gikai-lens/core";
import type { Chamber, ColorToken, Faction, Lens, Membership, Person } from "@gikai-lens/schema";
import {
  byKana,
  currentMembers,
  ds,
  factionOf,
  get,
  personById,
  refDate,
  seatTotal,
} from "./data.ts";
import { urls } from "./urls.ts";

/** SVG の座標系 */
export const VIEW = { width: 1000, height: 520, cx: 500, cy: 500, radius: 480 } as const;

export type SeatView = {
  index: number;
  x: number;
  y: number;
  r: number;
  /** 欠員なら null */
  member: { person: Person; membership: Membership; href: string } | null;
  colorToken: ColorToken;
  /** 選択中のレンズの判定 */
  result: LensResult;
  /** 判定できない（null）のが、値が準備中（#162）のためか */
  pending: boolean;
};

export type FactionRow = {
  faction: Faction;
  count: number;
  tally: LensTally;
};

export type ChamberView = {
  chamber: Chamber;
  lens: Lens;
  lenses: Lens[];
  seats: SeatView[];
  seatRadius: number;
  seatTotal: number;
  memberCount: number;
  vacancies: number;
  tally: LensTally;
  factions: FactionRow[];
  /** 選択中のレンズで「該当」した在職者（五十音順） */
  matched: Membership[];
  /** 「データなし」の在職者 */
  unknown: Membership[];
  /** unknown のうち、値が準備中（#162）の在職者（五十音順。レンズのページで一覧を分ける） */
  unknownPending: Membership[];
  /** unknown のうち、準備中ではない在職者 */
  unknownOther: Membership[];
  /**
   * 議員ごとのデータがなく、院が公表する会派別の集計だけで示すレンズ（いまは女性。決定事項21）。
   * このときは席を強調せず、該当数と会派別のバーは集計の数を使う
   */
  official: { sourceIds: string[]; note: string | null } | null;
  /**
   * 「非該当」を1人も判定していないレンズ（世襲のように、出典で確かめた「該当」だけを載せるもの。決定事項22）。
   * このときは「判定できた人のうちの割合」に意味がないので、割合を出さない
   */
  positiveOnly: boolean;
};

/** 院のレンズ（準備中のものを含む。レンズのページは準備中でも URL を変えずに作る） */
export function lensesFor(chamber: Chamber): Lens[] {
  return ds.lenses
    .filter((l) => l.chamberIds.includes(chamber.id))
    .sort((a, b) => a.order - b.order);
}

/** 議場やトップのレンズの一覧に出すレンズ（準備中のものを外す。決定事項28） */
export function shownLensesFor(chamber: Chamber): Lens[] {
  return lensesFor(chamber).filter((l) => !l.pending);
}

/** その院で、この条件のレンズが準備中なら理由を返す（議員ページの欄も「準備中」と出す） */
export function lensPending(chamber: Chamber, predicate: Lens["predicate"]): string | null {
  return lensesFor(chamber).find((l) => l.predicate === predicate)?.pending ?? null;
}

export function buildChamberView(chamber: Chamber, lens: Lens): ChamberView {
  const members = currentMembers(chamber);
  const total = seatTotal(chamber);

  // 会派ごとにまとめ、議席数の多い順に左から並べる（会派内は五十音順）
  const byFaction = new Map<string, Membership[]>();
  for (const m of members) {
    const f = factionOf(m);
    if (!f) throw new Error(`会派が不明: ${m.id}`);
    byFaction.set(f.id, [...(byFaction.get(f.id) ?? []), m]);
  }
  const chamberFactions = ds.factions.filter(
    (f) => f.chamberId === chamber.id && byFaction.has(f.id),
  );
  const counts = new Map([...byFaction].map(([id, ms]) => [id, ms.length]));
  const ordered = orderFactionsBySize(chamberFactions, counts);
  for (const f of ordered) {
    byFaction
      .get(f.id)
      ?.sort((a, b) => byKana(get(personById, a.personId), get(personById, b.personId)));
  }

  const layout = layoutHemicycle(total);
  const queue = ordered.flatMap((f) => byFaction.get(f.id) ?? []);
  const assigned = assignSeats(
    layout,
    ordered.map((f) => ({ key: f.id, count: byFaction.get(f.id)?.length ?? 0 })),
  );

  const tally = emptyTally();
  const factionTallies = new Map(ordered.map((f) => [f.id, emptyTally()]));
  const matched: Membership[] = [];
  const unknown: Membership[] = [];
  const pendingIds = new Set<string>();

  let qi = 0;
  const seats: SeatView[] = assigned.map(({ seat, key }) => {
    const pos = {
      index: seat.index,
      x: VIEW.cx + seat.x * VIEW.radius,
      y: VIEW.cy - seat.y * VIEW.radius,
      r: layout.seatRadius * VIEW.radius,
    };
    if (key === null) {
      return { ...pos, member: null, colorToken: "neutral", result: null, pending: false };
    }
    const membership = queue[qi++];
    if (!membership) throw new Error("議席の割り当てがずれた");
    const person = get(personById, membership.personId);
    const result = evaluateLens(lens.predicate, { person, membership, refDate });
    const pending = result === null && lensValuePending(lens.predicate, person);
    addToTally(tally, result, pending);
    const ft = factionTallies.get(key);
    if (ft) addToTally(ft, result, pending);
    if (result === true) matched.push(membership);
    if (result === null) unknown.push(membership);
    if (pending) pendingIds.add(membership.id);
    const faction = ordered.find((f) => f.id === key);
    return {
      ...pos,
      member: { person, membership, href: urls.member(person) },
      colorToken: faction?.colorToken ?? "neutral",
      result,
      pending,
    };
  });

  // 女性のレンズで、議員ごとの性別が1人もなく、すべての会派に公表された女性議員数があれば、集計で示す
  const official =
    lens.predicate === "female" &&
    tally.known === 0 &&
    ordered.length > 0 &&
    ordered.every((f) => typeof f.womenCount?.value === "number")
      ? {
          sourceIds: [...new Set(ordered.map((f) => f.womenCount?.sourceId ?? ""))],
          note: ordered[0]?.womenCount?.note ?? null,
        }
      : null;
  if (official) {
    const sum = emptyTally();
    for (const f of ordered) {
      const n = counts.get(f.id) ?? 0;
      const women = f.womenCount?.value ?? 0;
      const t = {
        matched: women,
        notMatched: n - women,
        unknown: 0,
        pending: 0,
        known: n,
        total: n,
      };
      factionTallies.set(f.id, t);
      sum.matched += t.matched;
      sum.notMatched += t.notMatched;
      sum.known += t.known;
      sum.total += t.total;
    }
    Object.assign(tally, sum);
    unknown.length = 0;
  }

  const sortByKana = (a: Membership, b: Membership) =>
    byKana(get(personById, a.personId), get(personById, b.personId));

  return {
    chamber,
    lens,
    lenses: shownLensesFor(chamber),
    seats,
    seatRadius: layout.seatRadius * VIEW.radius,
    seatTotal: total,
    memberCount: members.length,
    vacancies: total - members.length,
    tally,
    factions: ordered.map((faction) => ({
      faction,
      count: counts.get(faction.id) ?? 0,
      tally: factionTallies.get(faction.id) ?? emptyTally(),
    })),
    matched: matched.sort(sortByKana),
    unknown: unknown.sort(sortByKana),
    unknownPending: unknown.filter((m) => pendingIds.has(m.id)),
    unknownOther: unknown.filter((m) => !pendingIds.has(m.id)),
    official,
    positiveOnly:
      official === null && lens.predicate !== "all" && tally.notMatched === 0 && tally.unknown > 0,
  };
}
