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
};

export function lensesFor(chamber: Chamber): Lens[] {
  return ds.lenses
    .filter((l) => l.chamberIds.includes(chamber.id))
    .sort((a, b) => a.order - b.order);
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

  let qi = 0;
  const seats: SeatView[] = assigned.map(({ seat, key }) => {
    const pos = {
      index: seat.index,
      x: VIEW.cx + seat.x * VIEW.radius,
      y: VIEW.cy - seat.y * VIEW.radius,
      r: layout.seatRadius * VIEW.radius,
    };
    if (key === null) {
      return { ...pos, member: null, colorToken: "neutral", result: null };
    }
    const membership = queue[qi++];
    if (!membership) throw new Error("議席の割り当てがずれた");
    const person = get(personById, membership.personId);
    const result = evaluateLens(lens.predicate, { person, membership, refDate });
    addToTally(tally, result);
    const ft = factionTallies.get(key);
    if (ft) addToTally(ft, result);
    if (result === true) matched.push(membership);
    if (result === null) unknown.push(membership);
    const faction = ordered.find((f) => f.id === key);
    return {
      ...pos,
      member: { person, membership, href: urls.member(person) },
      colorToken: faction?.colorToken ?? "neutral",
      result,
    };
  });

  const sortByKana = (a: Membership, b: Membership) =>
    byKana(get(personById, a.personId), get(personById, b.personId));

  return {
    chamber,
    lens,
    lenses: lensesFor(chamber),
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
  };
}
