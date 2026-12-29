/**
 * 国会議員と人口の、年代と女性の割合（docs/plan.md の決定事項61）。
 * 比べる人口は、その院に立候補できる年齢の日本人。数を並べるだけで、差や順位は計算しない
 */
import { POPULATION_TOP_AGE, type Population } from "@gikai-lens/schema";
import { ageRange } from "./age.ts";

/** 立候補できる年齢（公職選挙法 第10条第1項第1号・第2号）。院の id ごと */
export const CANDIDACY_AGE: Readonly<Record<string, number>> = {
  "kokkai-shugiin": 25,
  "kokkai-sangiin": 30,
};

export interface AgeBand {
  /** この年代の最初と最後の年齢。最後の年代は to が null（「80歳以上」） */
  from: number;
  to: number | null;
}

/** 立候補できる年齢からの年代（25〜29歳・30代・…・70代・80歳以上） */
export function ageBands(minAge: number): AgeBand[] {
  const out: AgeBand[] = [];
  for (let from = minAge; from < 80; from = (Math.floor(from / 10) + 1) * 10)
    out.push({ from, to: Math.floor(from / 10) * 10 + 9 });
  out.push({ from: 80, to: null });
  return out;
}

const inBand = (age: number, b: AgeBand) => age >= b.from && (b.to === null || age <= b.to);

export interface AgeComparison {
  /** members は議員の人数、population は人口（人） */
  bands: (AgeBand & { members: number; population: number })[];
  /** 年代が決まった議員の人数（bands の members の合計） */
  known: number;
  /** 生年が分からない議員 */
  noBirth: number;
  /** 生年が年だけなどで、2つの年代にまたがる議員 */
  ambiguous: number;
  /** 立候補できる年齢の人口（bands の population の合計） */
  populationTotal: number;
  /** そのうち女性 */
  populationWomen: number;
}

export function compareAges(
  births: readonly (string | null)[],
  refDate: string,
  population: Population,
  minAge: number,
): AgeComparison {
  if (minAge > POPULATION_TOP_AGE) throw new Error(`年齢が人口の表より上：${minAge}`);
  const eligible = population.ages.filter((x) => x.age >= minAge);
  const bands = ageBands(minAge).map((b) => ({
    ...b,
    members: 0,
    population: eligible.filter((x) => inBand(x.age, b)).reduce((n, x) => n + x.total, 0),
  }));
  let noBirth = 0;
  let ambiguous = 0;
  for (const birth of births) {
    const r = ageRange(birth, refDate);
    if (!r) {
      noBirth++;
      continue;
    }
    const band = bands.find((b) => inBand(r.min, b) && inBand(r.max, b));
    if (band) band.members++;
    else ambiguous++;
  }
  return {
    bands,
    known: births.length - noBirth - ambiguous,
    noBirth,
    ambiguous,
    populationTotal: eligible.reduce((n, x) => n + x.total, 0),
    populationWomen: eligible.reduce((n, x) => n + x.women, 0),
  };
}
