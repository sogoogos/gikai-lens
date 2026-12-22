import type {
  CandidateResult,
  CuratedPdfText,
  District,
  ElectionPartyResult,
  Membership,
  Person,
} from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { pdfTextFixes, unusedPdfTextFixes } from "../src/curated/pdf-text.ts";
import {
  buildPastCandidateResults,
  type ElectionCandidatesInput,
  linkPastResults,
  partyInSummary,
  pastKey,
  recordedCandidateResults,
} from "../src/normalize/candidates.ts";
import {
  parsePrWinnersSheet,
  parseSingleMemberCandidatesSheet,
} from "../src/sources/soumu-candidates.ts";
import type { Cell, Sheet } from "../src/util/xlsx.ts";

// 名前・党派はすべて架空。都道府県とブロックは、区の番号を決めるために実在の名前を使う

const PUA = String.fromCodePoint(0xe060);

/** 候補者別得票数（小選挙区）の Excel：左右に10列ずつ、ページの下に注記 */
const half = (cells: Cell[]): Cell[] => [...cells, ...Array(10 - cells.length).fill(null)];
const row2 = (left: Cell[], right: Cell[] = []): Cell[] => [...half(left), ...half(right)];
const HEAD = [
  "当落",
  "候 補 者 氏 名",
  "性別",
  "年齢",
  "届 出 政 党 等",
  "新前",
  "職  業",
  "得票数",
  "重複",
  "惜敗率",
];
const singleSheet: Sheet = {
  name: "1",
  rows: [
    row2(["（13）候補者別得票数  (小選挙区)"]),
    row2(HEAD, HEAD),
    row2([null, null, null, null, null, "元別", null, null, null, "(%)"]),
    row2(["青森県  第1区", null, null, null, null, null, null, "供託物没収点", 1000]),
    row2([null, "かくう　いちろう"]),
    row2(["当", "架　空　　一　郎", "男", 50, "Ａ党", "前", "会社員", 9000, "重", 100]),
    row2([null, null], ["落", "見　本　　花　子", "女", 40, "（Ｂの", "新", "団体職員", 1000.5]),
    // 左の表の下の区の続きは、右の表の上（右の行）
    row2([null, "(架　空　　壱　郎)"], [null, null, null, null, "会）"]),
    row2(["(注)１ 「届出政党名等」欄の()は…"]),
    row2(["    ２「惜敗率｣欄に…"]),
    row2([]),
    // 次のページ
    row2(["青森県  第2区", null, null, null, null, null, null, "供託物没収点", 1000]),
    row2([null, "つじ　きよと"]),
    row2(["当", `${PUA}　　清　人`, "男", 45, "Ａ党", "新", "会社員", 7000]),
    row2(["(注)１ 「届出政党名等」欄の()は…"]),
  ],
};

describe("候補者別得票数（小選挙区）の Excel（第48回）", () => {
  it("左の表→右の表→次のページの順に読み、党派の折り返しをつなぎ、ルビから読みを作る。性別・年齢・職業は読まない", () => {
    const fixes = pdfTextFixes(undefined, "").fixes;
    const withPua = { ...fixes, chars: new Map([[PUA, "辻"]]) };
    const rows = parseSingleMemberCandidatesSheet([singleSheet], withPua);
    expect(
      rows.map((r) => [r.prefName, r.number, r.name, r.reading, r.party, r.votes, r.elected]),
    ).toEqual([
      ["青森県", 1, "架空 一郎", "かくういちろう", "Ａ党", 9000, true],
      ["青森県", 1, "見本 花子", null, "（Ｂの会）", 1000.5, false],
      ["青森県", 2, "辻 清人", "つじきよと", "Ａ党", 7000, true],
    ]);
    expect(rows[2]?.transcribed).toBe(true);
    expect(rows[0]?.locator).toBe("6行目");
    expect(JSON.stringify(rows)).not.toMatch(/壱郎|会社員|男|50/);
  });

  it("姓の中の大きいカタカナ（「仮ツ置」の「ツ」）は、漢字のまとまりの一部としてルビを当てる（#104）", () => {
    const rows = [...singleSheet.rows];
    rows[4] = row2([null, "かりつおき　いちろう"]);
    rows[5] = row2(["当", "仮　ツ　置　　一　郎", "男", 50, "Ａ党", "前", "会社員", 9000]);
    const withPua = { ...pdfTextFixes(undefined, "").fixes, chars: new Map([[PUA, "辻"]]) };
    const r = parseSingleMemberCandidatesSheet([{ ...singleSheet, rows }], withPua)[0];
    expect([r?.name, r?.reading]).toEqual(["仮ツ置 一郎", "かりつおきいちろう"]);
  });

  it("外字の登録がなければ止める", () => {
    expect(() => parseSingleMemberCandidatesSheet([singleSheet])).toThrow("U+E060");
  });
});

describe("党派別当選人数（比例代表）の Excel（第48回）", () => {
  const g = (cells: Cell[]): Cell[] => [...cells, ...Array(7 - cells.length).fill(null)];
  const sheet: Sheet = {
    name: "1",
    rows: [
      ["東北選挙区", ...Array(13).fill(null)],
      [...g(["政党等名", null, "Ａ党"]), ...g(["政党等名", null, "Ｂ党"])],
      [...g(["当選人数", null, "2 人　　"]), ...g(["当選人数", null, "1 人　　"])],
      [
        ...g(["名簿", "氏名", null, null, "順位", "小選挙区", "惜敗率"]),
        ...g(["名簿", "氏名", null, null, "順位", "小選挙区", "惜敗率"]),
      ],
      [
        ...g([1, "架　空　　一　郎", null, null, null, "当", 100]),
        ...g([1, "例　題　　六　郎", null, null, 1, " "]),
      ],
      [...g([1, "見　本　　花　子", null, null, 1, "落", 90.5]), ...g([])],
      [...g([2, "見　本　　四　郎", null, null, 2, " "]), ...g([])],
      [...g([3, null, null, null, null, " "]), ...g([])],
    ],
  };
  it("当選の順位がある人だけを当選人として読み、党派ごとの当選人数も読む", () => {
    const r = parsePrWinnersSheet([sheet]);
    expect(r.winners.map((w) => [w.block, w.party, w.name, w.order, w.lostSingle])).toEqual([
      ["東北", "Ｂ党", "例題 六郎", 1, false],
      ["東北", "Ａ党", "見本 花子", 1, true],
      ["東北", "Ａ党", "見本 四郎", 2, false],
    ]);
    expect(r.seats).toEqual([
      { block: "東北", party: "Ａ党", seats: 2 },
      { block: "東北", party: "Ｂ党", seats: 1 },
    ]);
  });
});

// ---------------------------------------------------------------- 過去の回の区と照らし合わせ

const district = (
  id: string,
  name: string,
  kind: District["kind"],
  parentId: string | null,
  seats: number,
  prefCodes: string[] = ["02"],
) =>
  ({
    id,
    chamberId: "kokkai-shugiin",
    slug: id,
    kind,
    name,
    prefCodes,
    number: null,
    parentId,
    seats: { value: seats, sourceId: "src-a" },
    municipalities: { value: [], sourceId: "src-a" },
    validFrom: "2022-12-28",
    validTo: null,
  }) as District;
const districts = [
  district("d1", "青森県第1区", "single-member", "blk", 1),
  district("blk", "東北ブロック", "pr-block", null, 12, ["02"]),
];
const srow = (o: Partial<ElectionCandidatesInput["single"][number]>) => ({
  prefName: "青森県",
  number: 1,
  name: "",
  reading: null,
  party: "Ａ党",
  status: "new" as const,
  votes: 0,
  elected: false,
  dualCandidacy: false,
  transcribed: false,
  locator: "1ページ",
  ...o,
});
const party = (name: string, kind: "single-member" | "pr-block", votes: number, seats: number) =>
  ({
    electionId: "e1",
    party: name,
    kind,
    votes: { value: votes, sourceId: "src-a" },
    elected: { value: { total: { total: seats } }, sourceId: "src-a" },
  }) as ElectionPartyResult;

describe("過去の回の候補者ごとの結果", () => {
  const e1: ElectionCandidatesInput = {
    electionId: "e1",
    single: [
      srow({ name: "架空 一郎", votes: 900, elected: true }),
      srow({ name: "見本 ひでき", votes: 800, dualCandidacy: true, locator: "2ページ" }),
      // いまの区割りにない区
      srow({ number: 9, name: "例題 六郎", party: "（Ａ党）", votes: 500, elected: true }),
    ],
    pr: {
      // 比例代表の名簿では、届出の名前の書き方が違う（「秀樹」と「ひでき」）
      winners: [
        {
          block: "東北",
          party: "Ａ党",
          name: "見本 秀樹",
          order: 1,
          lostSingle: true,
          transcribed: false,
          locator: "3ページ",
        },
      ],
      seats: [{ block: "東北", party: "Ａ党", seats: 1 }],
    },
    sourceIds: { single: "src-single-e1", pr: "src-pr-e1" },
  };
  const partyResults = [party("Ａ党", "single-member", 2200, 2), party("Ａ党", "pr-block", 0, 1)];

  it("いまの区割りにない区は廃止された区として置き、比例復活は姓か名が同じ落選者に結ぶ。ブロックの当選人の数はその回の当選人数と比べる", () => {
    const r = buildPastCandidateResults({ elections: [e1], districts, partyResults });
    expect(r.problems).toEqual([]);
    expect(r.abolishedDistricts).toEqual([
      expect.objectContaining({
        id: "shugiin-02-9",
        slug: "aomori-9",
        name: "青森県第9区",
        parentId: "blk",
        abolished: true,
        validFrom: null,
        municipalities: expect.objectContaining({ value: null }),
      }),
    ]);
    const revived = r.candidateResults.find((x) => x.name === "見本 ひでき");
    expect(revived?.prWinner).toBe(true);
    expect(r.candidateResults.find((x) => x.kind === "pr-block")?.lostInDistrictId).toBe("d1");
    // 括弧書きの党派は、党派別の表にある党派ならその党派として数える（第46回の「（自由民主党）」など）
    expect(partyInSummary("（Ａ党）", new Set(["Ａ党"]))).toBe("Ａ党");
  });

  it("党派別の表と合わなければ止める", () => {
    const r = buildPastCandidateResults({
      elections: [e1],
      districts,
      partyResults: [party("Ａ党", "single-member", 2201, 2), party("Ａ党", "pr-block", 0, 1)],
    });
    expect(r.problems).toEqual([
      "e1：小選挙区の得票数：Ａ党 の候補者の合計 2200 が党派別の表の 2201 と違う",
    ]);
  });
});

// ---------------------------------------------------------------- 過去の回と議員を結ぶ

const person = (id: string, name: string, kana: string): Person =>
  ({
    id,
    name: { value: name, sourceId: "src-a" },
    nameKana: { value: kana, sourceId: "src-a" },
  }) as Person;
const membership = (personId: string, districtId: string, times: number): Membership =>
  ({
    id: `ms-${personId}`,
    personId,
    chamberId: "kokkai-shugiin",
    electionId: "e3",
    from: "2026-02-08",
    to: null,
    districtId: { value: districtId, sourceId: "src-a" },
    timesElected: { value: times, sourceId: "src-a" },
  }) as Membership;
const result = (o: Partial<CandidateResult>): CandidateResult => ({
  electionId: "e1",
  districtId: "d1",
  kind: "single-member",
  name: "架空 一郎",
  party: "Ａ党",
  status: "incumbent",
  votes: 100,
  elected: true,
  dualCandidacy: false,
  personId: null,
  sourceId: "src-single",
  locator: "1ページ",
  ...o,
});

describe("過去の回の候補者を、いまの議員と確かなときだけ結ぶ", () => {
  const people = [person("m1", "架空 一郎", "かくう いちろう")];
  const base = {
    latestElectionId: "e3",
    electionOrder: ["e1", "e2", "e3"],
    electionTerms: new Map([
      ["e1", 1],
      ["e2", 2],
      ["e3", 3],
    ]),
    districts,
    people,
  };
  const latest = result({ electionId: "e3", personId: "m1" });

  it("名前と読みが合い、同じブロックで、当選回数と矛盾しなければ結ぶ", () => {
    const rows = [
      result({ electionId: "e1", status: "new" }),
      result({ electionId: "e2" }),
      latest,
    ];
    const readings = new Map([[pastKey(rows[0] as CandidateResult), "かくういちろう"]]);
    const r = linkPastResults({
      ...base,
      candidateResults: rows,
      readings,
      memberships: [membership("m1", "d1", 3)],
    });
    expect(r.candidateResults.map((x) => x.personId)).toEqual(["m1", "m1", "m1"]);
    expect(r.warnings).toEqual([]);
  });

  it("在職が終わった人は、当選した回だけを結び、落選の行は結ばない（記録もしない。決定事項25・35）", () => {
    const rows = [
      result({ electionId: "e1", elected: false }),
      result({ electionId: "e2", elected: true }),
      latest,
    ];
    const link = (to: string | null) =>
      linkPastResults({
        ...base,
        candidateResults: rows,
        readings: new Map(),
        memberships: [{ ...membership("m1", "d1", 3), to }],
      }).candidateResults;
    expect(link(null).map((x) => x.personId)).toEqual(["m1", "m1", "m1"]);
    const ended = link("2026-12-15");
    expect(ended.map((x) => x.personId)).toEqual([null, "m1", "m1"]);
    expect(recordedCandidateResults(ended, "e3").map((x) => x.electionId)).toEqual(["e2", "e3"]);
    // 同じ院に戻った人（在職が2つ）は、新しいほうの在職で見る。並びの順によらない
    const old = {
      ...membership("m1", "d1", 1),
      id: "ms-m1-old",
      from: "2020-01-01",
      to: "2024-01-01",
    };
    for (const memberships of [
      [old, membership("m1", "d1", 3)],
      [membership("m1", "d1", 3), old],
    ])
      expect(
        linkPastResults({
          ...base,
          candidateResults: rows,
          readings: new Map(),
          memberships,
        }).candidateResults.map((x) => x.personId),
      ).toEqual(["m1", "m1", "m1"]);
  });

  it("いまの在職に当選した回がなければ（総選挙のあと、個別のページができるまで）、前の在職の記録で結ぶ", () => {
    const rows = [
      result({ electionId: "e1", elected: true, status: "new" }),
      result({ electionId: "e2", elected: true, status: "new" }),
      latest,
    ];
    const [t1, t2] = [base.electionTerms.get("e1"), base.electionTerms.get("e2")];
    const old = {
      ...membership("m1", "d1", 1),
      id: "ms-m1-old",
      from: "2020-01-01",
      to: "2024-01-01",
      // e2 だけで当選した
      electedIn: { value: [{ term: t2 as number, via: "general" as const }], sourceId: "src-x" },
    };
    expect(t1).toBeDefined();
    const r = linkPastResults({
      ...base,
      candidateResults: rows,
      readings: new Map(),
      memberships: [old, membership("m1", "d1", 3)],
    });
    // e1 の当選人は、当選した回が合わないので別の人
    expect(r.candidateResults.map((x) => x.personId)).toEqual([null, "m1", "m1"]);
    expect(r.missing).toEqual([]);
  });

  it("読みが違う、当選回数を超える、「新」の前に当選がある、のどれかなら結ばない", () => {
    const rows = [result({ electionId: "e1" }), result({ electionId: "e2" }), latest];
    const wrongReading = linkPastResults({
      ...base,
      candidateResults: rows,
      readings: new Map([[pastKey(rows[0] as CandidateResult), "かくうかずお"]]),
      memberships: [membership("m1", "d1", 3)],
    });
    expect(wrongReading.candidateResults.map((x) => x.personId)).toEqual([null, "m1", "m1"]);

    const tooMany = linkPastResults({
      ...base,
      candidateResults: rows,
      readings: new Map(),
      memberships: [membership("m1", "d1", 2)],
    });
    expect(tooMany.candidateResults.map((x) => x.personId)).toEqual([null, null, "m1"]);
    expect(tooMany.warnings[0]).toContain("結んだ当選 3回が当選回数 2回を超える");

    const newAfterWin = linkPastResults({
      ...base,
      candidateResults: [
        rows[0] as CandidateResult,
        result({ electionId: "e2", status: "new" }),
        latest,
      ],
      readings: new Map(),
      memberships: [membership("m1", "d1", 5)],
    });
    expect(newAfterWin.candidateResults.map((x) => x.personId)).toEqual([null, null, "m1"]);
  });

  it("読みがない行は、かなを交ぜた届出の名前でも、漢字の部分が氏名に、かなの部分がふりがなに合えば結ぶ（#104）", () => {
    const rows = [
      result({ electionId: "e1", districtId: "blk", kind: "pr-block", name: "架空 いちろう" }),
      result({ electionId: "e2", districtId: "blk", kind: "pr-block", name: "かくう 一郎" }),
      latest,
    ];
    const r = linkPastResults({
      ...base,
      candidateResults: rows,
      readings: new Map(),
      memberships: [membership("m1", "d1", 3)],
    });
    expect(r.candidateResults.map((x) => x.personId)).toEqual(["m1", "m1", "m1"]);
    expect(r.warnings).toEqual([]);
  });

  it("読みがない行で、かなの部分がふりがなと違う・漢字の部分が氏名と違うときは結ばない", () => {
    const rows = [
      result({ electionId: "e1", districtId: "blk", kind: "pr-block", name: "架空 かずお" }),
      result({ electionId: "e2", districtId: "blk", kind: "pr-block", name: "加空 いちろう" }),
      latest,
    ];
    const r = linkPastResults({
      ...base,
      candidateResults: rows,
      readings: new Map(),
      memberships: [membership("m1", "d1", 3)],
    });
    expect(r.candidateResults.map((x) => x.personId)).toEqual([null, null, "m1"]);
  });

  it("かなの届出の名前が2人の議員に合うときは結ばない", () => {
    const two = [...people, person("m2", "架空 市郎", "かくう いちろう")];
    const rows = [
      result({ electionId: "e1", districtId: "blk", kind: "pr-block", name: "かくう いちろう" }),
      latest,
    ];
    const r = linkPastResults({
      ...base,
      people: two,
      candidateResults: rows,
      readings: new Map(),
      memberships: [membership("m1", "d1", 3), membership("m2", "d1", 3)],
    });
    expect(r.candidateResults.map((x) => x.personId)).toEqual([null, "m1"]);
    expect(r.warnings[0]).toContain("合う議員が 2人いるので結ばない");
  });

  it("読みがない行は、部分の前後だけが合う名前（姓と名に分かれていない・かなと漢字が交じった部分）では結ばない", () => {
    const kenta = [person("m1", "架空 健太郎", "かくう けんたろう")];
    const unsplit = linkPastResults({
      ...base,
      people: kenta,
      candidateResults: [
        result({ electionId: "e1", districtId: "blk", kind: "pr-block", name: "かくう太郎" }),
        result({ electionId: "e3", name: "架空 健太郎", personId: "m1" }),
      ],
      readings: new Map(),
      memberships: [membership("m1", "d1", 3)],
    });
    expect(unsplit.candidateResults.map((x) => x.personId)).toEqual([null, "m1"]);

    const yuki = [person("m1", "架空 勇気子", "かくう ゆうきこ")];
    const mixed = linkPastResults({
      ...base,
      people: yuki,
      candidateResults: [
        result({ electionId: "e1", districtId: "blk", kind: "pr-block", name: "架空 ゆう子" }),
        result({ electionId: "e3", name: "架空 勇気子", personId: "m1" }),
      ],
      readings: new Map(),
      memberships: [membership("m1", "d1", 3)],
    });
    expect(mixed.candidateResults.map((x) => x.personId)).toEqual([null, "m1"]);
  });

  it("比例復活の比例代表の行は、名前で合う議員と、落選した小選挙区の行の議員が違えば結ばない", () => {
    const two = [...people, person("m2", "見本 二郎", "みほん じろう")];
    const rows = [
      result({ electionId: "e1", elected: false, dualCandidacy: true, prWinner: true }),
      result({
        electionId: "e1",
        districtId: "blk",
        kind: "pr-block",
        name: "見本 二郎",
        status: null,
        votes: null,
        dualCandidacy: true,
        lostInDistrictId: "d1",
        sourceId: "src-pr",
      }),
      latest,
      result({
        electionId: "e3",
        districtId: "blk",
        kind: "pr-block",
        name: "見本 二郎",
        personId: "m2",
      }),
    ];
    const r = linkPastResults({
      ...base,
      people: two,
      candidateResults: rows,
      readings: new Map(),
      memberships: [membership("m1", "d1", 2), membership("m2", "blk", 2)],
    });
    expect(r.candidateResults.map((x) => x.personId)).toEqual(["m1", null, "m1", "m2"]);
    expect(r.warnings).toContain(
      "e1：比例代表の「見本 二郎」は、名前で合う議員 m2 と、落選した小選挙区の行の議員 m1 が違うので結ばない",
    );
  });

  it("比例復活の比例代表の行は、名前の書き方が違っても、落選した小選挙区の行と同じ議員に結ぶ", () => {
    const rows = [
      result({ electionId: "e1", elected: false, dualCandidacy: true, prWinner: true }),
      result({
        electionId: "e1",
        districtId: "blk",
        kind: "pr-block",
        name: "かくう 一郎",
        status: null,
        votes: null,
        dualCandidacy: true,
        lostInDistrictId: "d1",
        sourceId: "src-pr",
      }),
      latest,
    ];
    const r = linkPastResults({
      ...base,
      candidateResults: rows,
      readings: new Map(),
      memberships: [membership("m1", "d1", 2)],
    });
    expect(r.candidateResults.map((x) => x.personId)).toEqual(["m1", "m1", "m1"]);
  });

  it("過去の回は、当選人・比例復活の人と、いまの議員と結んだ落選者だけを記録する", () => {
    const rows = [
      result({ electionId: "e1", name: "架空 当選" }),
      result({ electionId: "e1", name: "架空 復活", elected: false, prWinner: true }),
      result({ electionId: "e1", name: "架空 議員", elected: false, personId: "m1" }),
      result({ electionId: "e1", name: "架空 落選", elected: false }),
      result({ electionId: "e3", name: "見本 落選", elected: false }),
    ];
    expect(recordedCandidateResults(rows, "e3").map((x) => x.name)).toEqual([
      "架空 当選",
      "架空 復活",
      "架空 議員",
      "見本 落選",
    ]);
  });

  it("同じ回に同じ名前の候補者が2人いれば、その回だけ結ばない", () => {
    const rows = [
      result({ electionId: "e1" }),
      result({ electionId: "e2", elected: false }),
      result({
        electionId: "e2",
        districtId: "d1",
        party: "Ｂ党",
        elected: false,
        locator: "2ページ",
      }),
      latest,
    ];
    const r = linkPastResults({
      ...base,
      candidateResults: rows,
      readings: new Map(),
      memberships: [membership("m1", "d1", 3)],
    });
    expect(r.candidateResults.map((x) => x.personId)).toEqual(["m1", null, null, "m1"]);
    expect(r.warnings).toEqual(["議員 m1：e2 は同じ名前の候補者が2人以上いるので結ばない"]);
  });
});

// ---------------------------------------------------------------- 書き起こしの登録

describe("外字・文字になっていない名前の書き起こし（data/curated/pdf-text/）", () => {
  const entry: CuratedPdfText = {
    url: "https://example.com/main_content/000000001.pdf",
    sha256: "a".repeat(64),
    title: "架空の資料",
    gaiji: [{ code: "E060", char: "辻", seenAt: ["1ページ・架空県第1区"] }],
    names: [
      { page: 2, where: "架空県第2区", row: 1234, name: "架空 一郎", reading: "かくう いちろう" },
    ],
    checkedAt: "2026-12-08",
  };

  it("原本が変わっていれば止め、使われなかった登録も止める", () => {
    expect(pdfTextFixes(entry, "b".repeat(64)).problems).toEqual([
      expect.stringContaining("原本が書き起こしのときと変わった"),
    ]);
    const { fixes, problems } = pdfTextFixes(entry, "a".repeat(64));
    expect(problems).toEqual([]);
    expect(fixes.chars.get(PUA)).toBe("辻");
    expect(fixes.names.get("2|架空県第2区|1234")).toEqual({
      name: "架空 一郎",
      reading: "かくういちろう",
    });
    expect(unusedPdfTextFixes(entry, fixes)).toEqual([
      expect.stringContaining("外字 E060 の登録が、記録する名前・党派に使われていない"),
      expect.stringContaining("名前の書き起こしが、どの行にも当たらない"),
    ]);
  });
});

describe("衆議院のサイトの「当選した回」で、過去の回を確かめて結ぶ（#104、決定事項39）", () => {
  const twoBlocks = [
    district("blk", "pr-block", "架空ブロック", null),
    district("d1", "single-member", "架空県第1区", "blk"),
    district("d2", "single-member", "架空県第2区", "blk"),
    district("blk2", "pr-block", "別ブロック", null),
    district("f1", "single-member", "別県第1区", "blk2"),
    district("f2", "single-member", "別県第2区", "blk2"),
  ];
  function district(id: string, kind: District["kind"], name: string, parentId: string | null) {
    return { id, kind, name, parentId, chamberId: "kokkai-shugiin" } as District;
  }
  const member = (
    id: string,
    districtId: string,
    won: (number | [number, "by-election" | "replacement"])[],
  ): Membership => ({
    ...membership(id, districtId, won.length),
    electedIn: {
      value: won.map((w) =>
        typeof w === "number" ? { term: w, via: "general" as const } : { term: w[0], via: w[1] },
      ),
      sourceId: "src-a",
    },
  });
  const link = (
    rows: CandidateResult[],
    memberships: Membership[],
    o: { people?: Person[]; readings?: [CandidateResult, string][] } = {},
  ) => {
    const r = linkPastResults({
      candidateResults: [...rows, result({ electionId: "e3", personId: "m1" })],
      readings: new Map((o.readings ?? []).map(([row, reading]) => [pastKey(row), reading])),
      latestElectionId: "e3",
      electionOrder: ["e1", "e2", "e3"],
      electionTerms: new Map([
        ["e1", 1],
        ["e2", 2],
        ["e3", 3],
      ]),
      districts: twoBlocks,
      people: o.people ?? [person("m1", "架空 一郎", "かくう いちろう")],
      memberships,
    });
    return {
      ids: r.candidateResults.slice(0, -1).map((x) => x.personId),
      warnings: r.warnings,
      missing: r.missing,
    };
  };
  const pr = (o: Partial<CandidateResult>) =>
    result({ kind: "pr-block", districtId: "blk2", status: null, votes: null, ...o });

  it("いまと別のブロックの当選も、当選した回で名前が合えば結ぶ。当選した回でなければ結ばない", () => {
    const rows = [pr({ electionId: "e1" }), pr({ electionId: "e2" })];
    expect(link(rows, [member("m1", "d1", [1, 2, 3])])).toEqual({
      ids: ["m1", "m1"],
      warnings: [],
      missing: [],
    });
    expect(link(rows, [member("m1", "d1", [2, 3])]).ids).toEqual([null, "m1"]);
    // 繰上当選・補欠選挙の回は、総選挙の当選人の行とは結ばない
    expect(link(rows, [member("m1", "d1", [[1, "replacement"], 2, 3])]).ids).toEqual([null, "m1"]);
    // 「当選した回」がまだない議員は、これまでどおり、いまのブロックだけ
    expect(link(rows, [membership("m1", "d1", 3)]).ids).toEqual([null, null]);
  });

  it("別のブロックの行は、読みが同じでも、漢字の部分が違えば結ばない。いまのブロックなら、読みで結ぶ", () => {
    const away = result({ districtId: "f1", name: "架空 市郎", status: "new" });
    const home = { ...away, districtId: "d2" };
    const m = [member("m1", "d1", [1, 3])];
    expect(link([away], m, { readings: [[away, "かくういちろう"]] }).ids).toEqual([null]);
    expect(link([home], m, { readings: [[home, "かくういちろう"]] }).ids).toEqual(["m1"]);
  });

  it("当選した回の落選、当選のあとの「新」、当選より前の「前」「元」は、同じブロックで名前が合っても結ばない", () => {
    const lost = (status: CandidateResult["status"]) =>
      result({ electionId: "e2", districtId: "d2", elected: false, status });
    expect(link([lost("incumbent")], [member("m1", "d1", [1, 2, 3])]).ids).toEqual([null]);
    expect(link([lost("new")], [member("m1", "d1", [1, 3])]).ids).toEqual([null]);
    expect(link([lost("former")], [member("m1", "d1", [3])]).ids).toEqual([null]);
    expect(link([lost("incumbent")], [member("m1", "d1", [1, 3])]).ids).toEqual(["m1"]);
    expect(link([lost("new")], [member("m1", "d1", [3])]).ids).toEqual(["m1"]);
  });

  it("別のブロックの落選は、そのブロックで当選した回があるときだけ結ぶ", () => {
    const won = result({ electionId: "e1", districtId: "f1", status: "new" });
    const lost = result({ electionId: "e2", districtId: "f2", elected: false });
    expect(link([won, lost], [member("m1", "d1", [1, 3])]).ids).toEqual(["m1", "m1"]);
    expect(link([lost], [member("m1", "d1", [1, 3])]).ids).toEqual([null]);
  });

  it("同じ回に同じ名前の当選人が2人いれば、いまのブロックの人。どちらも別のブロックなら結ばず、知らせる", () => {
    const at = (districtId: string) => result({ electionId: "e1", districtId, status: "new" });
    const m = [member("m1", "d1", [1, 3])];
    expect(link([at("d2"), at("f1")], m).ids).toEqual(["m1", null]);
    const both = link([at("f1"), at("f2")], m);
    expect(both.ids).toEqual([null, null]);
    expect(both.warnings).toEqual(["議員 m1：e1 は同じ名前の候補者が2人以上いるので結ばない"]);
    expect(both.missing).toEqual(["議員 m1：第1回で当選しているが、当選人の行と結べていない"]);
    // 小選挙区の当選と比例代表の当選も、1人の結果としては合わない
    expect(link([at("f1"), pr({ electionId: "e1" })], m).ids).toEqual([null, null]);
    // 決められない回があっても、ほかの回は結ぶ
    expect(
      link(
        [at("f1"), pr({ electionId: "e1" }), pr({ electionId: "e2" })],
        [member("m1", "d1", [1, 2, 3])],
      ).ids,
    ).toEqual([null, null, "m1"]);
    // どちらが本人か決まらないブロックの落選も結ばない
    const lost = result({ electionId: "e2", districtId: "f2", elected: false });
    expect(link([at("f1"), at("f2"), lost], m).ids).toEqual([null, null, null]);
  });

  it("同じ回に、別のブロックに漢字も合う人、いまのブロックに読みだけが同じ人がいれば、どちらとも結ばない", () => {
    const m = [member("m1", "d1", [1, 3])];
    const away = result({ electionId: "e1", districtId: "f1", status: "new" });
    const home = result({ electionId: "e1", districtId: "d2", name: "かくう 市郎", status: "new" });
    const readings: [CandidateResult, string][] = [
      [away, "かくういちろう"],
      [home, "かくういちろう"],
    ];
    const r = link([home, away], m, { readings });
    expect(r.ids).toEqual([null, null]);
    expect(r.warnings).toHaveLength(1);
    // いまのブロックの人だけなら、読みで結ぶ
    expect(link([home], m, { readings }).ids).toEqual(["m1"]);
  });

  it("比例復活の小選挙区の行と比例代表の行は、同じブロックのときだけ1人とみる", () => {
    const m = [member("m1", "d1", [1, 3])];
    const lost = result({
      electionId: "e1",
      districtId: "f1",
      status: "new",
      elected: false,
      prWinner: true,
      dualCandidacy: true,
    });
    const won = (districtId: string) => pr({ electionId: "e1", districtId, dualCandidacy: true });
    expect(link([lost, won("blk2")], m).ids).toEqual(["m1", "m1"]);
    // 別のブロックなら2人いるので、いまのブロックの行だけにする
    expect(link([lost, won("blk")], m).ids).toEqual([null, "m1"]);
  });

  it("同じ名前の議員が2人いれば、その行のブロックの議員。どちらのブロックでもなければ結ばない", () => {
    const people = [
      person("m1", "架空 一郎", "かくう いちろう"),
      person("m2", "架空 一郎", "かくう いちろう"),
    ];
    const ms = [member("m1", "d1", [1, 3]), member("m2", "f1", [1, 3])];
    const rows = [
      result({ electionId: "e1", districtId: "d2", status: "new" }),
      result({ electionId: "e1", districtId: "f2", status: "new" }),
    ];
    expect(link(rows, ms, { people }).ids).toEqual(["m1", "m2"]);
    const elsewhere = [member("m1", "d1", [1, 3]), member("m2", "d1", [1, 3])];
    expect(link([rows[1] as CandidateResult], elsewhere, { people }).ids).toEqual([null]);
  });

  it("当選した回の当選人が見つからなければ知らせる。補欠選挙・繰上当選と、取り込んでいない回は知らせない", () => {
    const terms = (won: Parameters<typeof member>[2]) =>
      link([], [member("m1", "d1", won)]).missing;
    expect(terms([2, 3])).toEqual(["議員 m1：第2回で当選しているが、当選人の行と結べていない"]);
    expect(terms([[1, "by-election"], [2, "replacement"], 3])).toEqual([]);
    const outside = member("m1", "d1", [3]);
    outside.electedIn?.value?.unshift({ term: 0, via: "general" });
    expect(link([], [outside]).missing).toEqual([]);
  });

  it("長音の書き方が違う届出の名前（「イチロー」と「いちろう」）も、かなの部分が合えば結ぶ", () => {
    const row = pr({ electionId: "e1", districtId: "blk", name: "かくう イチロー" });
    expect(link([row], [member("m1", "d1", [1, 3])]).ids).toEqual(["m1"]);
    expect(link([{ ...row, name: "かくう イチーロ" }], [member("m1", "d1", [1, 3])]).ids).toEqual([
      null,
    ]);
  });
});
