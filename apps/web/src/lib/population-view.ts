/** 国会議員と人口（決定事項61）の表示用データ。1つの院の、年代の割合と女性の割合 */
import { type AgeComparison, CANDIDACY_AGE, compareAges } from "@gikai-lens/core";
import type { Chamber } from "@gikai-lens/schema";
import { buildChamberView, shownLensesFor } from "./chamber-view.ts";
import { currentMembers, ds, get, hasMemberData, personById, refDate } from "./data.ts";

/** 小数第1位までの割合（%） */
export const percent = (n: number, of: number): number => (of === 0 ? 0 : (n / of) * 100);

export interface PopulationView {
  chamber: Chamber;
  minAge: number;
  members: number;
  /** 総選挙のあと、生年が準備中（#162）の議員の人数。いるあいだは、年代の割合を出さない */
  pending: number;
  ages: AgeComparison;
  /** 院の公表する女性議員数。公表のない会派があれば null */
  women: { count: number; members: number; sourceIds: string[]; note: string | null } | null;
}

/** 人口がまだない・議員のデータがない院・立候補できる年齢を決めていない議会は null */
export function populationView(chamber: Chamber): PopulationView | null {
  const minAge = CANDIDACY_AGE[chamber.id];
  if (!ds.population || minAge === undefined || !hasMemberData(chamber)) return null;
  const people = currentMembers(chamber).map((m) => get(personById, m.personId));
  const lens = shownLensesFor(chamber).find((l) => l.predicate === "female");
  const view = lens ? buildChamberView(chamber, lens) : null;
  return {
    chamber,
    minAge,
    members: people.length,
    pending: people.filter((p) => p.birthDate.pending).length,
    ages: compareAges(
      people.map((p) => p.birthDate.value),
      refDate,
      ds.population,
      minAge,
    ),
    women: view?.official
      ? {
          count: view.tally.matched,
          members: view.tally.known,
          sourceIds: view.official.sourceIds,
          note: view.official.note,
        }
      : null,
  };
}

export const populationViews: PopulationView[] = ds.chambers.flatMap(
  (c) => populationView(c) ?? [],
);

/** 国会議員と人口のページに出すものがあるか（なければ「準備中」） */
export const hasPopulation = ds.population !== undefined && populationViews.length > 0;
