/**
 * 同い年の国会議員（決定事項91）の計算。ブラウザでも動かす（データセットを読み込まない）。
 * 年齢は、生まれた年だけで数える（その年の誕生日を迎えたあとの年齢）
 */

/** 選べる年のいちばん古い年。これより前に生まれた議員がいれば、その人の年まで広げる */
const OLDEST_CHOICE = 1930;
/** 選べるいちばん若い人の、その年の年齢 */
const YOUNGEST_AGE = 12;
/** 目盛りを書く年の間隔 */
const TICK_STEP = 20;

/** 選べる年の範囲（古い順） */
export function choiceYears(births: readonly number[], refYear: number): number[] {
  const from = Math.min(OLDEST_CHOICE, ...births);
  const to = Math.max(refYear - YOUNGEST_AGE, ...births);
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** 目盛りを書く年（20年おき。両端に近い年は、字が枠からはみ出すので書かない） */
export const tickYears = (years: readonly number[]): number[] =>
  years.filter((y, i) => y % TICK_STEP === 0 && i >= 4 && i < years.length - 4);

const ERAS = [
  { name: "令和", first: 2019 },
  { name: "平成", first: 1989 },
  { name: "昭和", first: 1926 },
  { name: "大正", first: 1912 },
] as const;

/** 「昭和49年」。元号の変わった年は、両方を書く（「昭和64・平成元年」） */
export function wareki(year: number): string {
  const i = ERAS.findIndex((e) => year >= e.first);
  const era = ERAS[i];
  if (!era) return `${year}年`;
  const before = ERAS[i + 1];
  if (year > era.first) return `${era.name}${year - era.first + 1}年`;
  return before ? `${before.name}${year - before.first + 1}・${era.name}元年` : `${era.name}元年`;
}

/** 院の名前と、その院に立候補できる年齢 */
export type Candidacy = readonly [chamber: string, age: number];

export interface SameAge {
  /** この年に生まれた議員の人数（院ごと） */
  counts: number[];
  total: number;
  older: number;
  younger: number;
  /** 同い年の議員がいなくて、どの院にもまだ立候補できない年だけ：院ごとの、できる年齢になる年 */
  candidacyFrom: { chamber: string; year: number }[] | null;
}

/** 選んだ年の結果。births は院ごとの、議員の生まれた年（分からない人は入れない） */
export function sameAge(
  year: number,
  births: readonly (readonly number[])[],
  refYear: number,
  candidacy: readonly Candidacy[],
): SameAge {
  const counts = births.map((xs) => xs.filter((y) => y === year).length);
  const all = births.flat();
  const total = counts.reduce((a, b) => a + b, 0);
  const tooYoung = candidacy.length > 0 && candidacy.every(([, age]) => year + age > refYear);
  return {
    counts,
    total,
    older: all.filter((y) => y < year).length,
    younger: all.filter((y) => y > year).length,
    candidacyFrom:
      total === 0 && tooYoung
        ? candidacy.map(([chamber, age]) => ({ chamber, year: year + age }))
        : null,
  };
}

/** 「立候補は、衆議院2030年・参議院2035年から」 */
export const candidacyText = (from: readonly { chamber: string; year: number }[]): string =>
  `立候補は、${from.map((f) => `${f.chamber}${f.year}年`).join("・")}から`;
