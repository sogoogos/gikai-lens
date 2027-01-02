/** 同い年の国会議員（決定事項91） */
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  type Candidacy,
  candidacyText,
  choiceYears,
  sameAge,
  tickYears,
  wareki,
} from "../src/lib/same-age.ts";

vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
const { allReady, birthCounts, sameAgeHall, sameAgeHalls, hasSameAge } = await import(
  "../src/lib/same-age-view.ts"
);
const { currentMembers, ds, personById } = await import("../src/lib/data.ts");

const candidacy: Candidacy[] = [
  ["甲院", 25],
  ["乙院", 30],
];

describe("和暦", () => {
  it.each([
    [1925, "大正14年"],
    [1926, "大正15・昭和元年"],
    [1927, "昭和2年"],
    [1974, "昭和49年"],
    [1988, "昭和63年"],
    [1989, "昭和64・平成元年"],
    [1990, "平成2年"],
    [2019, "平成31・令和元年"],
    [2020, "令和2年"],
  ])("%i年は%s", (year, text) => expect(wareki(year)).toBe(text));
});

describe("選べる年", () => {
  it("1930年から、その年に12歳になる人まで", () => {
    const years = choiceYears([1950, 1980], 2027);
    expect(years[0]).toBe(1930);
    expect(years.at(-1)).toBe(2015);
    expect(years).toHaveLength(86);
  });
  it("1930年より前に生まれた議員がいれば、その年まで広げる", () => {
    expect(choiceYears([1928], 2027)[0]).toBe(1928);
  });
  it("目盛りは20年おきで、両端に近い年には書かない", () => {
    expect(tickYears(choiceYears([], 2027))).toEqual([1940, 1960, 1980, 2000]);
    expect(tickYears(choiceYears([], 2034))).toEqual([1940, 1960, 1980, 2000]);
    expect(tickYears(choiceYears([], 2036))).toEqual([1940, 1960, 1980, 2000, 2020]);
  });
});

describe("選んだ年の結果", () => {
  const births = [
    [1960, 1974, 1974, 2000],
    [1974, 1980],
  ];
  it("院ごとの同い年の人数と、年上・年下の人数（足すと、生まれた年の分かる全員）", () => {
    const r = sameAge(1974, births, 2027, candidacy);
    expect(r).toEqual({ counts: [2, 1], total: 3, older: 1, younger: 2, candidacyFrom: null });
    expect(r.total + r.older + r.younger).toBe(births.flat().length);
  });
  it("どの院にもまだ立候補できない年は、できる年齢になる年を出す", () => {
    const r = sameAge(2005, births, 2027, candidacy);
    expect(r.candidacyFrom).toEqual([
      { chamber: "甲院", year: 2030 },
      { chamber: "乙院", year: 2035 },
    ]);
    expect(candidacyText(r.candidacyFrom ?? [])).toBe("立候補は、甲院2030年・乙院2035年から");
  });
  it("その年に立候補できる年齢になる人には出さない", () => {
    expect(sameAge(2003, births, 2027, candidacy).candidacyFrom).not.toBeNull();
    expect(sameAge(2002, births, 2027, candidacy).candidacyFrom).toBeNull();
  });
  it("同い年の議員がいれば、まだ立候補できない年でも出さない", () => {
    expect(sameAge(2005, [[2005], []], 2027, candidacy).candidacyFrom).toBeNull();
  });
});

describe("表示用データ（サンプル）", () => {
  it("両院のデータがそろっている", () => {
    expect(hasSameAge).toBe(true);
    expect(sameAgeHalls.map((h) => h.minAge)).toEqual([25, 30]);
  });
  it("年ごとの人数（ページの棒と共有用の画像）は、生まれ年の記載がある両院の議員の数と合う", () => {
    const born = sameAgeHalls.flatMap((h) => h.people.flatMap((p) => p.born ?? []));
    const bars = birthCounts(sameAgeHalls);
    expect(bars.reduce((sum, b) => sum + b.n, 0)).toBe(born.length);
    for (const { year, n } of bars) expect(n).toBe(born.filter((b) => b === year).length);
    // 議員のいない年も、0人の年として並べる
    expect(bars.map((b) => b.year)).toEqual(bars.map((_, i) => (bars[0]?.year ?? 0) + i));
  });
  it.each(sameAgeHalls.map((h) => [h.chamber.name, h] as const))(
    "%s：席と一覧は同じ人数で、一覧は五十音順、生まれた年は議員のデータと同じ",
    (_, h) => {
      const members = currentMembers(h.chamber);
      const seated = h.seats.filter((s) => s.member);
      expect(seated).toHaveLength(members.length);
      expect(h.people).toHaveLength(members.length);
      const born = (xs: { born: number | null }[]) =>
        xs.map((x) => x.born ?? 0).sort((a, b) => a - b);
      expect(born(h.people)).toEqual(born(seated));
      for (const s of seated)
        expect(String(s.born ?? "")).toBe((s.member?.person.birthDate.value ?? "").slice(0, 4));
      const kana = h.people.map((p) => {
        const id = h.seats.find((s) => s.member?.href === p.href)?.member?.person.id ?? "";
        return personById.get(id)?.nameKana.value ?? "";
      });
      const collator = new Intl.Collator("ja");
      expect(kana).toEqual([...kana].sort(collator.compare));
    },
  );
  it("どちらかの院がそろっていなければ、ページを出さない", () => {
    const [a, b] = ds.chambers;
    if (!a || !b) throw new Error("院が2つない");
    expect(allReady([{ chamber: a }, { chamber: b }], [a, b])).toBe(true);
    expect(allReady([{ chamber: a }], [a, b])).toBe(false);
    expect(allReady([{ chamber: b }], [a, b])).toBe(false);
    expect(allReady([], [])).toBe(false);
  });
  it("生年が準備中の議員がいる院は出さない（人数を少なく見せない）", () => {
    const chamber = ds.chambers[0];
    const member = chamber && currentMembers(chamber)[0];
    const person = member && personById.get(member.personId);
    if (!chamber || !person) throw new Error("サンプルに議員がいない");
    const before = person.birthDate;
    person.birthDate = { ...before, value: null, pending: true } as typeof before;
    try {
      expect(sameAgeHall(chamber)).toBeNull();
    } finally {
      person.birthDate = before;
    }
    expect(sameAgeHall(chamber)).not.toBeNull();
  });
});
