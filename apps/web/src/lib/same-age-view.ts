/** 同い年の国会議員（決定事項91）の表示用データ。議席図の席ごとの生まれた年と、年ごとの議員の一覧 */
import { CANDIDACY_AGE } from "@gikai-lens/core";
import type { Chamber, ColorToken } from "@gikai-lens/schema";
import { buildChamberView, lensesFor, type SeatView } from "./chamber-view.ts";
import { districtOf, ds, factionOf, hasMemberData, refDate } from "./data.ts";
import { choiceYears } from "./same-age.ts";

export interface SameAgePerson {
  born: number | null;
  href: string;
  name: string;
  color: ColorToken;
  faction: string;
  district: string;
}
export interface SameAgeHall {
  chamber: Chamber;
  minAge: number;
  seats: (SeatView & { born: number | null })[];
  /** 五十音順 */
  people: SameAgePerson[];
}

/**
 * 1つの院の表示用データ。議員のデータがない院と、立候補できる年齢を決めていない議会は null。
 * 総選挙のあと、生年が準備中（#162）の議員がいる院も、人数を少なく出さないように null
 */
export function sameAgeHall(chamber: Chamber): SameAgeHall | null {
  const minAge = CANDIDACY_AGE[chamber.id];
  const all = lensesFor(chamber).find((l) => l.predicate === "all");
  if (minAge === undefined || !all || !hasMemberData(chamber)) return null;
  const view = buildChamberView(chamber, all);
  if (view.seats.some((s) => s.member?.person.birthDate.pending)) return null;
  const seats = view.seats.map((s) => {
    const date = s.member?.person.birthDate.value;
    return { ...s, born: date ? Number(date.slice(0, 4)) : null };
  });
  const bySeat = new Map(seats.flatMap((s) => (s.member ? [[s.member.membership.id, s]] : [])));
  return {
    chamber,
    minAge,
    seats,
    people: view.matched.flatMap((membership) => {
      const s = bySeat.get(membership.id);
      if (!s?.member) return [];
      const d = districtOf(membership);
      return [
        {
          born: s.born,
          href: s.member.href,
          name: s.member.person.name.value ?? "データなし",
          color: s.colorToken,
          faction: factionOf(membership)?.shortName ?? "データなし",
          district: d ? (d.kind === "pr-block" ? `${d.name}（比例）` : d.name) : "データなし",
        },
      ];
    }),
  };
}

const kokkai = ds.chambers.filter((c) => c.assemblyId === "kokkai");
export const sameAgeHalls: SameAgeHall[] = kokkai.flatMap((c) => sameAgeHall(c) ?? []);
/** どちらの院もそろっているときだけページを出す（片方だけの人数を、国会全体の人数と読まれないように） */
export const allReady = (
  halls: readonly Pick<SameAgeHall, "chamber">[],
  chambers: readonly Chamber[],
): boolean =>
  chambers.length > 0 && chambers.every((c) => halls.some((h) => h.chamber.id === c.id));
export const hasSameAge = allReady(sameAgeHalls, kokkai);

/** 選べる生まれ年と、年ごとの議員の人数（ページの棒と、共有用の画像に使う） */
export function birthCounts(halls: readonly SameAgeHall[]): { year: number; n: number }[] {
  const births = halls.flatMap((h) => h.people.flatMap((p) => p.born ?? []));
  return choiceYears(births, Number(refDate.slice(0, 4))).map((year) => ({
    year,
    n: births.filter((b) => b === year).length,
  }));
}
