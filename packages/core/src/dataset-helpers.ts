import type {
  Affiliation,
  Chamber,
  Dataset,
  Faction,
  Membership,
  PartyMembership,
  Person,
  SeatCountPeriod,
} from "@gikai-lens/schema";

/** 日付 d が [from, to] に入るか（to=null は現在も継続） */
export function within(d: string, from: string, to: string | null): boolean {
  return from <= d && (to === null || d <= to);
}

/** 基準日時点の定数 */
export function seatCountAt(chamber: Chamber, refDate: string): SeatCountPeriod | null {
  for (const s of chamber.seatCounts) {
    if (s.value && within(refDate, s.value.from, s.value.to)) return s.value;
  }
  return null;
}

/**
 * 院の議員を数える日：解散中の院は解散の日、そうでなければ基準日（決定事項47②）。
 * 解散中は、解散したときの議員を、解散の日の所属で示す。解散中に参議院へ移った人も、解散の日には衆議院の議員だったので入る
 * （その人の衆議院の在職は、解散の日で終えてある）
 */
export function memberDate(chamber: Pick<Chamber, "dissolution">, refDate: string): string {
  return chamber.dissolution?.date ?? refDate;
}

/**
 * 院の解散中に、解散の日で終えた在職（解散中にほかの院の議員になった人。取り込みの endAtDissolution）。
 * 終わりの日が解散の日で、終わりの出典が解散の日の出典（国会会期一覧）のもの。ふつうに議員一覧から外れた人は入らない
 */
export function endedAtDissolution(
  ds: Pick<Dataset, "memberships">,
  chamber: Pick<Chamber, "id" | "dissolution">,
): Membership[] {
  const d = chamber.dissolution;
  if (!d) return [];
  return ds.memberships.filter(
    (m) => m.chamberId === chamber.id && m.to === d.date && m.end?.sourceId === d.sourceId,
  );
}

/** 基準日時点で在職中の在職記録 */
export function currentMemberships(
  ds: Pick<Dataset, "memberships">,
  chamberId: string,
  refDate: string,
): Membership[] {
  return ds.memberships.filter((m) => m.chamberId === chamberId && within(refDate, m.from, m.to));
}

/** 院のいまの会派。なくなった会派（前の所属の会派として残した記録。validTo がある）は入らない */
export function currentFactions(ds: Pick<Dataset, "factions">, chamberId: string): Faction[] {
  return ds.factions.filter((f) => f.chamberId === chamberId && f.validTo === null);
}

/** 基準日時点の所属（会派・政党） */
export function affiliationAt(m: Membership, refDate: string): Affiliation | null {
  for (const a of m.affiliations) {
    if (a.value && within(refDate, a.value.from, a.value.to)) return a.value;
  }
  return null;
}

/** id → エンティティ の索引 */
export function indexBy<T, K extends keyof T>(items: T[], key: K): Map<T[K], T> {
  const map = new Map<T[K], T>();
  for (const item of items) map.set(item[key], item);
  return map;
}

/** 日本語の字の順で並べる比較関数。漢字の読みは見ないので、五十音順になるのは、かなだけの文字列（ふりがな）を渡したときだけ */
const collator = new Intl.Collator("ja");
export function compareKana(a: string, b: string): number {
  return collator.compare(a, b);
}

/** 人のふりがな（データなしは空文字） */
export function kanaOf(p: Person): string {
  return p.nameKana.value ?? "";
}

/**
 * 議席図での会派の並び順：議席数の多い順（同数なら名前の字の順）。
 * 左右の位置に政治的な意味は持たせない。
 */
export function orderFactionsBySize(factions: Faction[], counts: Map<string, number>): Faction[] {
  return [...factions].sort(
    (a, b) =>
      (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || compareKana(a.shortName, b.shortName),
  );
}

/**
 * 在職中の議員の、いまの政党への所属（決定事項33）：終わりの日がない記録。
 * 終わりの日は「一覧から消えたのを確かめた日」なので、終わりの日がある記録はいまの所属ではない
 * （画面・ページの中身・整合性の検査で、この決め方にそろえる）
 */
export function currentPartyMemberships(
  partyMemberships: readonly PartyMembership[],
  personId: string,
): PartyMembership[] {
  return partyMemberships.filter((pm) => pm.personId === personId && pm.to === null);
}

/**
 * ある日（元議員なら在職の最後の日）に、政党の一覧に載っていた所属。
 * 終わりの日は、その日に載っていないのを確かめた日なので含めない
 */
export function partyMembershipsOn(
  partyMemberships: readonly PartyMembership[],
  personId: string,
  date: string,
): PartyMembership[] {
  return partyMemberships.filter(
    (pm) => pm.personId === personId && pm.from <= date && (pm.to === null || date < pm.to),
  );
}
