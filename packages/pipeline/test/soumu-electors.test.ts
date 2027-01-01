import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkIntegrity, electorsView, hasElectorCount, pageDataEntries } from "@gikai-lens/core";
import type { District } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { generateSampleDataset, SAMPLE_DATE } from "../src/sample/generate.ts";
import {
  ELECTORS_FILE,
  ELECTORS_SOURCE,
  ElectorsFile,
  electorsFrom,
  parseElectorTables,
} from "../src/sources/soumu-electors.ts";
import type { Cell, Sheet } from "../src/util/xlsx.ts";

const AS_OF = "2026-09-01";
const DATE = "（令和８年９月１日現在）";
const file = ElectorsFile.parse(
  JSON.parse(readFileSync(join(import.meta.dirname, "../../..", ELECTORS_FILE), "utf8")),
);
// 47の架空の県（1文字の名前＋「々県」）に2区ずつ。参議院は最後の2県が合区
const PREFS = Array.from({ length: 47 }, (_, i) => `${String.fromCharCode(0x4e00 + i)}々県`);
const e1 = (i: number) => 200_000 + i * 1_000;
const e2 = (i: number) => 300_000 + i * 1_000;
const SEATS = 2;

function sheets(edit: (s: Record<"s1" | "s1b" | "s2" | "s4" | "s5", Cell[][]>) => void = () => {}) {
  const block = (i: number): Cell[][] => [
    [null, `${PREFS[i]}第１区`, e1(i)],
    [null, `${PREFS[i]}第２区`, e2(i)],
    [null, "計", e1(i) + e2(i)],
  ];
  const cou = [
    ...PREFS.slice(0, 45).map((p, i) => ({ name: p, electors: e1(i) + e2(i) })),
    { name: `${PREFS[45]}・${PREFS[46]}`, electors: e1(45) + e2(45) + e1(46) + e2(46) },
  ];
  const total = cou.reduce((n, x) => n + x.electors, 0);
  const per = cou.map((x) => x.electors / SEATS);
  const t = {
    s1: [
      ["（参考資料１）小選挙区別（選挙区順）", null, DATE],
      ...PREFS.slice(0, 30).flatMap((_, i) => block(i)),
    ] as Cell[][],
    s1b: [[null, null, DATE], ...PREFS.slice(30).flatMap((_, i) => block(i + 30))] as Cell[][],
    s2: [
      ["（参考資料２）登録者数順", DATE],
      [1, "x", e2(46), e2(46) / e1(0)],
    ] as Cell[][],
    s4: [
      ["（参考資料４）"],
      [null, null, null, null, DATE],
      [null, "定　数", "登　録　者　数"],
      ...cou.map((x) => [x.name, SEATS, x.electors, null, x.electors / SEATS]),
      ["合　計", SEATS * cou.length, total, null, total / (SEATS * cou.length)],
    ] as Cell[][],
    s5: [
      ["（参考資料５）", DATE],
      [1, "x", 1, null, Math.max(...per) / Math.min(...per)],
    ] as Cell[][],
  };
  edit(t);
  return [t.s1, t.s1b, t.s2, t.s4, t.s5].map((rows, i): Sheet => ({ name: `${i}`, rows }));
}

describe("選挙人名簿登録者数の表（決定事項62）", () => {
  it("2枚に分かれた小選挙区の表と、合区のある参議院の表を読む", () => {
    const t = parseElectorTables(sheets(), AS_OF);
    expect(t.single).toHaveLength(94);
    expect(t.single[0]).toEqual({ name: `${PREFS[0]}第1区`, electors: 200_000 });
    expect(t.councillor).toHaveLength(46);
    expect(t.councillor.at(-1)?.name).toBe(`${PREFS[45]}・${PREFS[46]}`);
  });

  it("時点・計・較差が合わなければ止める", () => {
    expect(() => parseElectorTables(sheets(), "2025-09-01")).toThrow("令和7年9月1日現在の表でない");
    const set = (key: "s1" | "s2" | "s4" | "s5", r: number, c: number, v: Cell) => () =>
      parseElectorTables(
        sheets((s) => {
          (s[key][r] as Cell[])[c] = v;
        }),
        AS_OF,
      );
    expect(set("s1", 1, 2, 200_001)).toThrow("都道府県の計と合わない");
    // 2つの県の計が違っていて、全国の計は合っている表
    expect(() =>
      parseElectorTables(
        sheets((s) => {
          (s.s1[3] as Cell[])[2] = e1(0) + e2(0) + 10;
          (s.s1[6] as Cell[])[2] = e1(1) + e2(1) - 10;
        }),
        AS_OF,
      ),
    ).toThrow("都道府県の計と合わない");
    expect(set("s4", 3, 2, 1)).toThrow("表の合計と合わない");
    expect(set("s2", 1, 3, 2.5)).toThrow("参考資料2の較差");
    expect(set("s5", 1, 4, 2.5)).toThrow("参考資料5の較差");
  });
});

describe("置いてある表（data/reference/electors.json）", () => {
  const districts: District[] = ["shugiin", "sangiin"].flatMap((c) =>
    JSON.parse(
      readFileSync(
        join(import.meta.dirname, "../../..", `data/normalized/kokkai/${c}/districts.json`),
        "utf8",
      ),
    ),
  );

  it("いまの設定の表で、公表の平均・較差と同じ数になる", () => {
    expect(file.asOf).toBe(ELECTORS_SOURCE.asOf);
    const base = { ...file };
    const { electors } = electorsFrom(base, fixed(districts));
    const v = (id: string) => electorsView({ electors, districts: fixed(districts) }, id);
    expect(v("kokkai-shugiin")?.average).toBeCloseTo(357_217.54, 2);
    expect(v("kokkai-shugiin")?.ratio.toFixed(3)).toBe("2.123");
    expect(v("kokkai-sangiin")?.average).toBeCloseTo(697_539.66, 2);
    expect(v("kokkai-sangiin")?.ratio.toFixed(3)).toBe("3.175");
  });

  it("区割り・定数が表と合わない院は載せず、わけを書く（もう一方の院は載せる）", () => {
    const now = fixed(districts);
    const later = now.map((d) =>
      d.kind === "single-member" && d.number === 1 ? { ...d, validFrom: "2027-01-01" } : d,
    );
    const a = electorsFrom(file, later);
    expect(a.notes).toHaveLength(1);
    expect(a.notes[0]).toContain("衆議院の小選挙区");
    // 全部の区が合わなくても、名前は5つまで
    const all = electorsFrom(
      file,
      now.map((d) => ({ ...d, validFrom: "2027-01-01" })),
    ).notes;
    expect(all[0]).toContain("合わない区 289（");
    expect(all[0]?.length).toBeLessThan(300);
    expect(a.electors?.districts).toHaveLength(file.councillor.length);
    const seats = now.map((d) =>
      d.kind === "councillor-prefectural" ? { ...d, seats: { ...d.seats, value: 99 } } : d,
    );
    expect(electorsFrom(file, seats).electors?.districts).toHaveLength(file.single.length);
    const none = electorsFrom(file, []);
    expect(none.electors).toBeUndefined();
    expect(none.sources).toEqual([]);
  });
});

/** 表にある区だけの選挙区（夜間の更新で区割りが変わっても、このテストが止まらないように、表の側から作る） */
function fixed(districts: District[]): District[] {
  const like = (kind: District["kind"]) =>
    districts.find((d) => d.kind === kind && !d.abolished) as District;
  const make = (kind: District["kind"], name: string, seats: number, i: number): District => {
    const d = like(kind);
    return { ...d, id: `${kind}-${i}`, name, number: i, seats: { ...d.seats, value: seats } };
  };
  return [
    ...file.single.map((x, i) => make("single-member", x.name, 1, i + 1)),
    ...file.councillor.map((x, i) =>
      make("councillor-prefectural", `${x.name}選挙区`, x.seats, i + 1),
    ),
  ];
}

describe("選挙区ごとの有権者の数（サンプル）", () => {
  const ds = generateSampleDataset();
  const electors = ds.electors as NonNullable<typeof ds.electors>;

  it("一部の区にしかない・比例代表にあるときは、検証で止める", () => {
    expect(checkIntegrity(ds, SAMPLE_DATE).filter((e) => e.includes("electors"))).toEqual([]);
    const cut = { ...ds, electors: { ...electors, districts: electors.districts.slice(1) } };
    expect(checkIntegrity(cut, SAMPLE_DATE).some((e) => e.includes("一部"))).toBe(true);
    const block = ds.districts.find((d) => !hasElectorCount(d)) as District;
    const extra = [...electors.districts, { districtId: block.id, electors: 1 }];
    expect(
      checkIntegrity({ ...ds, electors: { ...electors, districts: extra } }, SAMPLE_DATE).some(
        (e) => e.includes("有権者の数を出す選挙区でない"),
      ),
    ).toBe(true);
    // 一部しかない院は、画面にも出さない
    expect(electorsView(cut, "kokkai-shugiin")).toBeNull();
  });

  it("データがなければ、選挙区のページの更新日のもとは、これまでと同じ", () => {
    const { electors: _e, ...without } = ds;
    const smd = ds.districts.find((d) => d.kind === "single-member") as District;
    const block = ds.districts.find((d) => d.kind === "pr-block") as District;
    const at = (x: typeof without) => pageDataEntries(x, SAMPLE_DATE);
    expect(at(without).get(`district:${smd.id}`)).not.toHaveProperty("electors");
    expect(at(ds).get(`district:${smd.id}`)).toHaveProperty("electors");
    expect(at(ds).get(`district:${block.id}`)).not.toHaveProperty("electors");
  });
});
