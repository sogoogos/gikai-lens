import type { District, ElectionPartyResult, Membership, Person } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  buildSangiinCandidateResults,
  type SangiinElectionCandidates,
} from "../src/normalize/sangiin-candidates.ts";
import { nameFixKey, noFixes } from "../src/sources/soumu-candidates.ts";
import {
  type NationalPrWinners,
  type PrefecturalCandidateRow,
  parseNationalPrWinners,
  parsePrefecturalCandidates,
  parsePrefecturalCandidatesSheet,
} from "../src/sources/soumu-sangiin-candidates.ts";
import type { PdfGlyph, PdfPage } from "../src/util/pdf.ts";
import type { Cell, Sheet } from "../src/util/xlsx.ts";

// 名前・党派はすべて架空。都道府県は、区を決めるために実在の名前を使う

const put = (s: string, x: number, y: number, pitch = 7.4): PdfGlyph[] =>
  [...s].map((text, i) => ({ text, x: x + i * pitch, y, width: 1, size: 7.4 }));
const right = (s: string, end: number, y: number) => put(s, end - s.length * 3.7, y, 3.7);

/** 選挙区の PDF の片側の見出し（第26回の形。性別の欄はない）。dx は右の表のずれ */
const header = (dx: number) => [
  ...put("当", 45 + dx, 517),
  ...put("候補者氏名", 91 + dx, 513),
  ...put("年齢", 164 + dx, 513),
  ...put("党派", 216 + dx, 513),
  ...put("新現", 268 + dx, 517),
  ...put("職業", 308 + dx, 513),
  ...put("得票数", 363 + dx, 513),
  ...put("落", 45 + dx, 507),
  ...put("元別", 268 + dx, 507),
];
interface C {
  mark: "当" | "落";
  name: string;
  ruby?: string;
  real?: string;
  age?: string;
  party: string;
  status: string;
  votes: string;
  hoketsu?: boolean;
}
const row = (c: C, dx: number, y: number) => [
  ...(c.ruby ? put(c.ruby, 55 + dx, y + 10) : []),
  ...put(c.mark, 45 + dx, y),
  ...put(c.name, 55 + dx, y),
  ...right(c.age ?? "50", 174 + dx, y),
  ...put(c.party, 178 + dx, y),
  ...put(c.status, 272 + dx, y),
  ...put("会社役員", 284 + dx, y),
  ...right(c.votes, 392 + dx, y),
  ...(c.hoketsu ? put("補欠", 41 + dx, y - 10) : []),
  ...(c.real ? put(`(${c.real})`, 55 + dx, y - 10) : []),
];
const page = (glyphs: PdfGlyph[]): PdfPage => ({ width: 842, height: 595, glyphs });

const PAGE = page([
  ...header(0),
  ...header(359),
  ...put("北海道　(定数2名)", 45, 490),
  ...row(
    {
      mark: "当",
      name: "架空　　はなこ",
      ruby: "かくう",
      real: "架空　　花子",
      party: "Ａ党",
      status: "現",
      votes: "300,000",
    },
    0,
    460,
  ),
  ...row(
    {
      mark: "当",
      name: "見本　　一郎",
      ruby: "みほん　　いちろう",
      party: "９条の会",
      status: "新",
      votes: "200,000.5",
    },
    0,
    430,
  ),
  ...put("青森県　(定数1名)", 45, 400),
  // 青森県の候補者は、右の表に続く
  ...row(
    {
      mark: "当",
      name: "例示　　次郎",
      ruby: "れいじ　　じろう",
      party: "Ａ党",
      status: "元",
      votes: "90,000",
    },
    359,
    480,
  ),
  ...row(
    {
      mark: "当",
      name: "試作　　三郎",
      ruby: "しさく　　さぶろう",
      party: "Ｂ党",
      status: "新",
      votes: "80,000",
      hoketsu: true,
    },
    359,
    450,
  ),
  ...row(
    {
      mark: "落",
      name: "仮置　　四郎",
      ruby: "かりおき　　しろう",
      party: "無所属",
      status: "新",
      votes: "1,000",
    },
    359,
    420,
  ),
]);

describe("参議院の候補者別得票数（選挙区）", () => {
  it("PDF：左の表から右の表へ続けて読み、本名・年齢・職業は返さない", () => {
    const r = parsePrefecturalCandidates([PAGE]);
    expect(r.districts).toEqual([
      { district: "北海道", seats: 2 },
      { district: "青森県", seats: 1 },
    ]);
    expect(
      r.rows.map((x) => [x.district, x.name, x.party, x.status, x.votes, x.elected, x.substitute]),
    ).toEqual([
      ["北海道", "架空 はなこ", "Ａ党", "incumbent", 300000, true, false],
      ["北海道", "見本 一郎", "９条の会", "new", 200000.5, true, false],
      ["青森県", "例示 次郎", "Ａ党", "former", 90000, true, false],
      ["青森県", "試作 三郎", "Ｂ党", "new", 80000, true, true],
      ["青森県", "仮置 四郎", "無所属", "new", 1000, false, false],
    ]);
    expect(JSON.stringify(r)).not.toMatch(/花子|会社役員/);
  });

  it("PDF：姓と名の間の空白が2つに見える名前は、最初の空白だけを残す", () => {
    const r = parsePrefecturalCandidates([
      page([
        ...header(0),
        ...put("北海道　(定数1名)", 45, 490),
        ...row(
          { mark: "当", name: "カクウ　　洋　　一", party: "Ａ党", status: "現", votes: "3,000" },
          0,
          460,
        ),
      ]),
    ]);
    expect(r.rows[0]?.name).toBe("カクウ 洋一");
  });

  it("PDF：党派の折り返しの行を2人の候補者が使うときは止める", () => {
    const c = { mark: "当" as const, party: "Ａ党", status: "新" };
    expect(() =>
      parsePrefecturalCandidates([
        page([
          ...header(0),
          ...put("北海道　(定数2名)", 45, 490),
          ...row({ ...c, name: "架空　　一郎", votes: "3,000" }, 0, 460),
          ...put("続き", 178, 450),
          ...row({ ...c, name: "見本　　二郎", votes: "2,000" }, 0, 440),
        ]),
      ]),
    ).toThrow("折り返しの行");
  });

  it("PDF：登録のない外字は止め、登録した名前の書き起こしは使う", () => {
    const bad = (name: string) =>
      page([
        ...header(0),
        ...put("北海道　(定数1名)", 45, 490),
        ...row({ mark: "当", name, party: "Ａ党", status: "現", votes: "300,000" }, 0, 460),
      ]);
    expect(() =>
      parsePrefecturalCandidates([bad(`架${String.fromCodePoint(0xe060)}　　一郎`)]),
    ).toThrow("U+E060");
    const names = new Map([
      [nameFixKey(1, "北海道", 300000), { name: "架空 一郎", reading: "かくういちろう" }],
    ]);
    const r = parsePrefecturalCandidates([bad("")], { ...noFixes(), names });
    expect(r.rows[0]).toMatchObject({ name: "架空 一郎", transcribed: true });
  });

  it("Excel：印刷の1ページ（42行）ごとに、左の表→右の表の順に読む", () => {
    const pad = (cells: Cell[]) => [...cells, ...Array(7 - cells.length).fill(null)];
    const line = (l: Cell[], r: Cell[] = []) => [...pad(l), ...pad(r)];
    const HEAD = ["当落", "候補者氏名", "年齢", "党派", "新現\n元別", "職業", "得票数"];
    const rows: Cell[][] = [
      line(["（13）候補者別得票数（選挙区）"]),
      line(HEAD, HEAD),
      line([]),
      line(["北海道  (定数1名)"], [null, "れいじ　　じろう"]),
      line([], ["当", "例　示　　次　郎", 40, "Ａ党", "元", "農業", "90,000       "]),
      line([null, "かくう"], [null, "(例　示　　治　郎)"]),
      line(["当", "架　空　　はなこ", 50, "Ａ党", "現", "会社役員", "300,000       "]),
      line([null, "(架　空　　花　子)"], [null, null, null, "長い名"]),
      line(["青森県  (定数1名)"], ["落", "見　本　　三　郎", 40, "前の党", "新", "農業", 10]),
      line([], [null, "(見　本　　参　郎)", null, "です"]),
    ];
    while (rows.length < 45) rows.push(line([]));
    rows.push(line(["岩手県  (定数1名)"]));
    rows.push(line(["当", "試　作　　四　郎", 50, "Ｂ党", "新", "無職", 5]));
    const sheet: Sheet = { name: "1", rows };
    const r = parsePrefecturalCandidatesSheet([sheet]);
    expect(r.rows.map((x) => [x.district, x.name, x.reading, x.party, x.votes])).toEqual([
      ["北海道", "架空 はなこ", "かくうはなこ", "Ａ党", 300000],
      ["青森県", "例示 次郎", "れいじじろう", "Ａ党", 90000],
      ["青森県", "見本 三郎", null, "長い名前の党です", 10],
      ["岩手県", "試作 四郎", null, "Ｂ党", 5],
    ]);
  });
});

describe("参議院の比例代表の名簿", () => {
  const six = (...cells: Cell[]) => [...cells, ...Array(6 - cells.length).fill(null)];
  const sheet = (votes: Cell): Sheet => ({
    name: "1",
    rows: [
      [...six("政党等の名称"), ...six("政党等の名称")],
      [...six(null, null, null, "Ａ党"), ...six(null, null, null, "長い名前の")],
      [...six(), ...six(null, null, null, "政党")],
      [...six("得票総数(a)+(b)", null, null, "1,000"), ...six("得票総数(a)+(b)", null, null, "9")],
      [...six("当選人数", null, null, 2), ...six("当選人数", null, null, 0)],
      [
        ...six(1, "当", "架　空　　一　郎", null, null, "-       "),
        ...six(1, "", "例　示　　花　子", null, null, 9),
      ],
      [...six(2, "当", "見　本　　次　郎", null, null, votes), ...six()],
      [...six(3, "", "落　選　　三　郎", null, null, "10       "), ...six()],
    ],
  });
  it("当選人だけを読む。特定枠の人の得票数は null。2行に分かれた党派の名前はつなぐ", () => {
    const r = parseNationalPrWinners([sheet("1,234.5       ")]);
    expect(r.winners.map((w) => [w.party, w.name, w.votes])).toEqual([
      ["Ａ党", "架空 一郎", null],
      ["Ａ党", "見本 次郎", 1234.5],
    ]);
    expect(r.seats).toEqual([
      { party: "Ａ党", seats: 2 },
      { party: "長い名前の政党", seats: 0 },
    ]);
    expect(JSON.stringify(r)).not.toContain("落選");
  });
  it("得票数の欄が空なら止める", () => {
    expect(() => parseNationalPrWinners([sheet(null)])).toThrow("得票数が読めない");
  });
});

describe("参議院の候補者と議員の突き合わせ", () => {
  const src = (value: unknown) => ({ value, sourceId: "s" });
  const district = (id: string, name: string, kind = "councillor-prefectural") =>
    ({ id, name, kind, slug: id, chamberId: "kokkai-sangiin" }) as unknown as District;
  const districts = [
    district("sangiin-01", "北海道選挙区"),
    district("sangiin-31-32", "鳥取県・島根県選挙区"),
    district("sangiin-national", "比例代表（全国）", "councillor-national-pr"),
  ];
  const person = (id: string, name: string, kana: string) =>
    ({ id, name: src(name), nameKana: src(kana) }) as unknown as Person;
  const member = (
    personId: string,
    electionId: string | null,
    districtId: string,
    years: number[],
    more: object = {},
  ) =>
    ({
      personId,
      electionId,
      from: "2025-07-29",
      to: null,
      districtId: src(districtId),
      electedVia: src("district"),
      electedIn: src(years.map((year) => ({ year }))),
      ...more,
    }) as unknown as Membership;
  const cand = (
    d: string,
    name: string,
    reading: string | null,
    elected: boolean,
    more: Partial<PrefecturalCandidateRow> = {},
  ): PrefecturalCandidateRow => ({
    district: d,
    name,
    reading,
    party: "Ａ党",
    status: "new",
    votes: 100,
    elected,
    substitute: false,
    transcribed: false,
    locator: "1ページ",
    ...more,
  });
  const none: NationalPrWinners = { winners: [], seats: [] };
  const round = (
    n: number,
    rows: PrefecturalCandidateRow[],
    national: NationalPrWinners = none,
  ): SangiinElectionCandidates => ({
    electionId: `e${n}`,
    prefectural: {
      rows,
      districts: [...new Set(rows.map((r) => r.district))].map((d) => ({
        district: d,
        seats: rows.filter((r) => r.district === d && r.elected && !r.substitute).length,
      })),
    },
    national,
    sourceIds: { prefectural: `p${n}`, national: `n${n}` },
  });
  const run = (
    elections: SangiinElectionCandidates[],
    people: Person[],
    memberships: Membership[],
    partyResults: ElectionPartyResult[] = elections.map(
      (e) =>
        ({
          electionId: e.electionId,
          kind: "councillor-prefectural",
          party: "Ａ党",
          votes: src(e.prefectural.rows.reduce((n, r) => n + r.votes, 0)),
          elected: src(null),
        }) as unknown as ElectionPartyResult,
    ),
  ) =>
    buildSangiinCandidateResults({
      elections,
      electionDates: new Map([
        ["e1", "2013-07-21"],
        ["e2", "2019-07-21"],
        ["e3", "2022-07-10"],
        ["e4", "2025-07-20"],
      ]),
      districts,
      partyResults,
      people,
      memberships,
    });
  const of = (r: ReturnType<typeof run>, e: string) =>
    r.candidateResults.filter((x) => x.electionId === e).map((x) => [x.name, x.personId]);

  it("直近の2回は候補者全員、それより前の回は当選人と、いまの議員と結んだ落選者だけを記録する", () => {
    const r = run(
      [
        round(1, [
          cand("北海道", "架空 太郎", "かくうたろう", false),
          cand("北海道", "別人 一郎", "べつじんいちろう", true),
          cand("北海道", "落選 二郎", "らくせんじろう", false),
        ]),
        round(3, [cand("北海道", "落選 三郎", "らくせんさぶろう", false)]),
        round(4, [cand("北海道", "架空 たろう", "かくうたろう", true)]),
      ],
      [person("m1", "架空 太郎", "かくう たろう")],
      [member("m1", "e4", "sangiin-01", [2025])],
    );
    expect(r.problems).toEqual([]);
    expect(of(r, "e1")).toEqual([
      ["架空 太郎", "m1"],
      ["別人 一郎", null],
    ]);
    expect(of(r, "e3")).toEqual([["落選 三郎", null]]);
    expect(of(r, "e4")).toEqual([["架空 たろう", "m1"]]);
  });

  it("当選した年が合わない同じ名前の候補者とは結ばない", () => {
    const r = run(
      [
        round(1, [cand("北海道", "架空 太郎", "かくうたろう", true)]),
        round(3, []),
        round(4, [cand("北海道", "架空 太郎", "かくうたろう", true)]),
      ],
      [person("m1", "架空 太郎", "かくう たろう")],
      [member("m1", "e4", "sangiin-01", [2025])],
    );
    expect(of(r, "e1")).toEqual([["架空 太郎", null]]);
  });

  it("同じ読みの議員が2人いれば、いまの区が同じほうと結ぶ", () => {
    const r = run(
      [
        round(1, [
          cand("北海道", "架空 たかえ", "かくうたかえ", true),
          cand("鳥取県・島根県", "架空 たかえ", "かくうたかえ", true),
        ]),
        round(3, []),
        round(4, []),
      ],
      [person("m1", "架空 孝江", "かくう たかえ"), person("m2", "架空 孝恵", "かくう たかえ")],
      [member("m1", null, "sangiin-01", [2013]), member("m2", null, "sangiin-31-32", [2013])],
    );
    expect(of(r, "e1")).toEqual([
      ["架空 たかえ", "m1"],
      ["架空 たかえ", "m2"],
    ]);
  });

  it("補欠の当選人は定数に数えず、当選した年で結ぶ。名前の一部だけの届出は、その区で残った1人とする", () => {
    const r = run(
      [
        round(4, [
          cand("北海道", "はな", "はな", true),
          cand("北海道", "見本 あや", "みほんあや", true, {
            substitute: true,
            status: "incumbent",
          }),
        ]),
      ],
      [person("m1", "架空 花香", "かくう はなか"), person("m2", "見本 あや", "みほん あや")],
      [member("m1", "e4", "sangiin-01", [2025]), member("m2", null, "sangiin-01", [2019, 2025])],
    );
    expect(r.problems).toEqual([]);
    expect(of(r, "e4")).toEqual([
      ["はな", "m1"],
      ["見本 あや", "m2"],
    ]);
    expect(r.candidateResults[1]).toMatchObject({ substitute: true });
    expect(r.review.join()).toContain("残った1人の議員 m1");
    // その年に当選したと書かれていない議員（あとから入った人）は、残った1人でも結ばない
    const late = run(
      [round(4, [cand("北海道", "はな", "はな", true)])],
      [person("m1", "架空 花香", "かくう はなか")],
      [member("m1", "e4", "sangiin-01", [2026])],
    );
    expect(of(late, "e4")).toEqual([["はな", null]]);
  });

  it("党派別の表で別の党派に数えられている候補者は、党派の名前を変えずに、その党派を添える", () => {
    const r = buildSangiinCandidateResults({
      elections: [
        {
          ...round(4, [cand("埼玉県", "架空 太郎", null, true, { party: "日本保守党" })]),
          electionId: "election-sangiin-27",
        },
      ],
      electionDates: new Map([["election-sangiin-27", "2025-07-20"]]),
      districts: [...districts, district("sangiin-11", "埼玉県選挙区")],
      partyResults: [
        {
          electionId: "election-sangiin-27",
          kind: "councillor-prefectural",
          party: "諸派",
          votes: src(100),
          elected: src(null),
        } as unknown as ElectionPartyResult,
      ],
      people: [],
      memberships: [],
    });
    expect(r.problems).toEqual([]);
    expect(r.candidateResults[0]).toMatchObject({ party: "日本保守党", countedAs: "諸派" });
  });

  it("いまない選挙区は、廃止された区として置く", () => {
    const r = run([round(1, [cand("島根県", "架空 太郎", null, true)])], [], []);
    expect(r.abolishedDistricts).toMatchObject([
      { id: "sangiin-32", name: "島根県選挙区", slug: "shimane", abolished: true },
    ]);
    expect(r.candidateResults[0]?.districtId).toBe("sangiin-32");
  });

  it("定数・党派別の表と合わない・当選人の表にいない議員は、問題として返す", () => {
    const e = round(4, [cand("北海道", "架空 太郎", null, true)]);
    e.prefectural.districts = [{ district: "北海道", seats: 2 }];
    e.national = { winners: [], seats: [{ party: "Ａ党", seats: 1 }] };
    const r = run(
      [e],
      [person("m9", "見本 花子", "みほん はなこ")],
      [member("m9", "e4", "sangiin-31-32", [2025])],
      [
        {
          electionId: "e4",
          kind: "councillor-prefectural",
          party: "Ａ党",
          votes: src(999),
          elected: src({ total: { total: 3 } }),
        } as unknown as ElectionPartyResult,
      ],
    );
    const all = r.problems.join("\n");
    expect(all).toContain("当選人 1人が定数 2 と違う");
    expect(all).toContain("合計 100 が党派別の表の 999 と違う");
    expect(all).toContain("Ａ党 が 1人で、党派別の表の 3人と違う");
    expect(all).toContain("比例代表の当選人：Ａ党 が 0人");
    expect(r.review.join()).toContain("議員 m9（見本 花子）が、当選人の表にいない");
  });
});
