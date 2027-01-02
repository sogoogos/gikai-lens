/**
 * 議場ビュー（議席図＋レンズ）の表示用データをビルド時に組み立てる。
 */
import {
  addToTally,
  assignSeats,
  checkWomen,
  emptyTally,
  evaluateLens,
  fillFromFront,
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
import { VIEW } from "./seat-view.ts";
import { urls } from "./urls.ts";

export { VIEW };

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
   * 院が公表する会派別の集計で人数を示すレンズ（いまは女性。決定事項21・60）。該当数と会派別のバーは集計の数を使う。
   * 席の強調と議員の一覧は、議員ごとに確かめた人数が集計と同じ会派（shown）だけに出し、ほかの会派（countOnly）は
   * 人数だけにする。どの会派も同じでなければ shown は空で、席を強調しない
   */
  official: {
    sourceIds: string[];
    note: string | null;
    shown: Faction[];
    countOnly: Faction[];
    /** その院で、議員ごとの登録が1人でもあるか（どの会派もそろっていないときの、理由の書き方に使う） */
    registered: boolean;
  } | null;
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

  // 会派ごとにまとめ、議席数の多い順に左から並べる。一覧に使う会派内の順は五十音順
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
  const assigned = assignSeats(
    layout,
    ordered.map((f) => ({ key: f.id, count: byFaction.get(f.id)?.length ?? 0 })),
  );

  // 会派の中では、当選回数の多い議員ほど後ろ（外側）の席にする（決定事項89）。同じ回数なら五十音順に左から。
  // 当選回数のデータがない議員は、いちばん前の席にする
  const sitting = new Map<number, Membership>();
  for (const f of ordered) {
    const fewestFirst = [...(byFaction.get(f.id) ?? [])].sort(
      (a, b) => (a.timesElected.value ?? 0) - (b.timesElected.value ?? 0),
    );
    const block = assigned.filter((x) => x.key === f.id).map((x) => x.seat);
    for (const [index, m] of fillFromFront(block, fewestFirst)) sitting.set(index, m);
  }

  const tally = emptyTally();
  const factionTallies = new Map(ordered.map((f) => [f.id, emptyTally()]));
  const matched: Membership[] = [];
  const unknown: Membership[] = [];
  const pendingIds = new Set<string>();

  const evaluated = new Map<string, { result: LensResult; pending: boolean }>();
  for (const f of ordered)
    for (const membership of byFaction.get(f.id) ?? []) {
      const person = get(personById, membership.personId);
      const result = evaluateLens(lens.predicate, { person, membership, refDate });
      const pending = result === null && lensValuePending(lens.predicate, person);
      evaluated.set(membership.id, { result, pending });
      addToTally(tally, result, pending);
      const ft = factionTallies.get(f.id);
      if (ft) addToTally(ft, result, pending);
      if (result === true) matched.push(membership);
      if (result === null) unknown.push(membership);
      if (pending) pendingIds.add(membership.id);
    }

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
    const membership = sitting.get(seat.index);
    const lensResult = membership && evaluated.get(membership.id);
    if (!membership || !lensResult) throw new Error("議席の割り当てがずれた");
    const person = get(personById, membership.personId);
    const faction = ordered.find((f) => f.id === key);
    return {
      ...pos,
      member: { person, membership, href: urls.member(person) },
      colorToken: faction?.colorToken ?? "neutral",
      ...lensResult,
    };
  });

  // 女性のレンズは、すべての会派に公表された女性議員数があれば、集計で示す。登録は「女性」だけなので、
  // 性別が全員分あるデータ（該当・非該当を議員ごとに判定できる）では使わない
  const isOfficial =
    lens.predicate === "female" &&
    tally.notMatched === 0 &&
    ordered.length > 0 &&
    ordered.every((f) => typeof f.womenCount?.value === "number");
  const complete = new Set(
    isOfficial
      ? checkWomen(
          ordered,
          members.map((m) => ({
            factionId: factionOf(m)?.id,
            person: get(personById, m.personId),
          })),
        )
          .filter((c) => c.complete)
          .map((c) => c.factionId)
      : [],
  );
  // そろったのが0人の会派だけなら、強調する席も一覧に出す議員もないので、どの会派もそろっていないときと同じに扱う
  if (!matched.some((m) => complete.has(factionOf(m)?.id ?? ""))) complete.clear();
  const official = isOfficial
    ? {
        sourceIds: [...new Set(ordered.map((f) => f.womenCount?.sourceId ?? ""))],
        note: ordered[0]?.womenCount?.note ?? null,
        shown: ordered.filter((f) => complete.has(f.id)),
        countOnly: ordered.filter((f) => !complete.has(f.id)),
        registered: members.some((m) => get(personById, m.personId).gender.value === "female"),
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
    // そろった会派は、登録のない議員の席を強調しない（false）。そろわない会派は、確かめた議員の席も強調しない（null）
    for (const s of seats) {
      if (!s.member) continue;
      const shown = complete.has(factionOf(s.member.membership)?.id ?? "");
      s.result = shown ? s.result === true : null;
    }
    const shownOnly = matched.filter((m) => complete.has(factionOf(m)?.id ?? ""));
    matched.splice(0, matched.length, ...shownOnly);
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

/** 院の集計で示すレンズで、どの会派の席も強調していないわけ（決定事項60） */
export const noSeatReason = (official: NonNullable<ChamberView["official"]>): string =>
  official.registered
    ? "議員ごとに確かめられた人数が、公表された人数とそろった会派がないため、席は強調していません"
    : "議員ごとの資料がないため、席は強調していません";
