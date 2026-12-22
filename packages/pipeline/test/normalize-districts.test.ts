import { describe, expect, it } from "vitest";
import {
  buildKokkaiDistricts,
  checkKokkaiDistricts,
  type KokkaiDistrictsInput,
  type Since,
} from "../src/normalize/kokkai-districts.ts";
import {
  contentInUse,
  contentSince,
  type LawNode,
  type LawRevision,
  mainProvisionArticle,
} from "../src/sources/egov-law.ts";
import { buildCoverage } from "../src/sources/koshoku/resolve.ts";
import {
  type Application,
  applicationOf,
  applicationProblems,
  REVIEWED_APPLICATIONS,
  type Waiting,
  waitingOf,
  waitingOver,
} from "../src/sources/koshoku/reviewed-application.ts";
import {
  type ChamberSeats,
  parseCouncillorDistricts,
  parsePrBlocks,
  parseSeatsArticle,
  parseSingleMemberDistricts,
} from "../src/sources/koshoku/tables.ts";
import { row, TABLE1, table, town } from "./fixtures/koshoku.ts";

const rev = (id: string, date: string | null, status = "PreviousEnforced"): LawRevision => ({
  law_revision_id: id,
  amendment_enforcement_date: date,
  amendment_law_title: `改正法${id}`,
  amendment_law_num: `架空${id}号`,
  current_revision_status: status,
});

describe("附則の経過措置の登録（#49）", () => {
  // 附則を読んで確かめた値。変えるときは、附則と選挙の期日を確かめ直す
  it("登録した表（改正法の番号・部分・使われ始めた日・初めて使われた選挙）", () => {
    const rows = Object.entries(REVIEWED_APPLICATIONS).flatMap(([lawNum, parts]) =>
      Object.entries(parts).map(([part, a]) => [
        lawNum,
        part,
        a.from,
        "waiting" in a ? "待ち" : a.electionId,
      ]),
    );
    expect(rows).toEqual([
      ["平成二十八年法律第四十九号", "shugiinSeats", "2017-10-22", "election-shugiin-48"],
      ["平成三十年法律第七十五号", "councillor", "2019-07-21", "election-sangiin-25"],
      ["平成三十年法律第七十五号", "nationalPr", "2019-07-21", "election-sangiin-25"],
      ["平成三十年法律第七十五号", "sangiinSeats", "2022-07-26", null],
      ["令和四年法律第八十九号", "singles", "2024-10-27", "election-shugiin-50"],
      ["令和四年法律第八十九号", "blocks", "2024-10-27", "election-shugiin-50"],
    ]);
  });

  it("改正法の番号と部分で引く。登録がなければ null（取り込みを止める）", () => {
    expect(applicationOf("令和四年法律第八十九号", "singles")?.from).toBe("2024-10-27");
    expect(applicationOf("平成三十年法律第七十五号", "singles")).toBeNull();
    expect(applicationOf("架空第一号", "singles")).toBeNull();
    expect(applicationOf(null, "singles")).toBeNull();
  });

  it("注記に、使われ始めた日が書いてある", () => {
    for (const a of Object.values(REVIEWED_APPLICATIONS).flatMap((x) => Object.values(x)))
      if (!("waiting" in a)) expect(a.note).toMatch(new RegExp(`${a.from}(の|から)`));
  });

  it("まだ使われていない改正（待ち）は、使われている改正としては引けない（#158）", () => {
    const waiting: Waiting = {
      waiting: true,
      chamberId: "kokkai-shugiin",
      from: null,
      note: "附則により、次の総選挙から",
    };
    const table = { 架空第二号: { singles: waiting } };
    expect(waitingOf("架空第二号", "singles", table)).toBe(waiting);
    expect(applicationOf("架空第二号", "singles", table)).toBeNull();
    expect(waitingOf("架空第二号", "blocks", table)).toBeNull();
    expect(waitingOf("令和四年法律第八十九号", "singles")).toBeNull();

    // 施行のあとの、その院の新しい選挙の結果が出たら知らせる
    const w = { registration: waiting, enforcedOn: "2030-01-01" };
    const e = { name: "架空の総選挙", date: "2030-06-01", chamberId: "kokkai-shugiin" };
    expect(waitingOver(w, [], "2030-07-01")).toBeNull();
    expect(waitingOver(w, [{ ...e, chamberId: "kokkai-sangiin" }], "2030-07-01")).toBeNull();
    expect(waitingOver(w, [{ ...e, date: "2029-12-01" }], "2030-07-01")).toBeNull();
    expect(waitingOver(w, [e], "2030-07-01")).toContain("架空の総選挙（2030-06-01）の結果が出た");
    // 日付で決まるもの
    const byDate = { ...w, registration: { ...waiting, chamberId: null, from: "2030-07-26" } };
    expect(waitingOver(byDate, [e], "2030-07-25")).toBeNull();
    expect(waitingOver(byDate, [], "2030-07-26")).toContain("2030-07-26");
  });

  it("選挙の期日と名前が、取り込んだ選挙と違えば知らせる", () => {
    const a: Application = {
      from: "2030-01-01",
      electionId: "election-x",
      note: "附則により、2030-01-01の架空の選挙から",
    };
    const e = { id: "election-x", name: "架空の選挙", date: "2030-01-01" };
    expect(applicationProblems([a, { ...a, electionId: null }], [e])).toEqual([]);
    expect(applicationProblems([a], [{ ...e, date: "2030-01-02" }])).toHaveLength(1);
    expect(applicationProblems([a], [{ ...e, name: "別の選挙" }])).toHaveLength(1);
    // 同じ登録を使う部分が複数あっても、1つにまとめる
    expect(applicationProblems([a, a], [])).toEqual([expect.stringContaining("election-x はない")]);
  });
});

describe("法令のその部分が今の内容になった改正", () => {
  const revisions = [
    rev("f", null, "UnEnforced"),
    rev("e", "2030-01-01", "UnEnforced"),
    rev("d", "2026-01-01", "CurrentEnforced"),
    rev("c", "2025-01-01"),
    rev("b", "2024-01-01"),
    rev("a", "2023-01-01"),
  ];
  const contents: Record<string, string> = { f: "X", e: "Y", d: "X", c: "X", b: "W", a: "X" };
  const load = async (id: string) => contents[id] ?? "";

  it("施行中の版からさかのぼり、最後に同じだった版を返す（間に違う版があればそこで止める）", async () => {
    const r = await contentSince(revisions, load);
    expect(r.since.law_revision_id).toBe("c");
    expect(r.reachedOldest).toBe(false);
  });
  it("施行前の版で内容が変わるものを返す", async () => {
    const r = await contentSince(revisions, load);
    expect(r.upcoming.map((x) => x.law_revision_id)).toEqual(["e"]);
  });
  it("いちばん古い版まで同じなら、いつからか分からないことを返す。読めない版は違う内容とする", async () => {
    const same = await contentSince(revisions, async () => "X");
    expect(same).toMatchObject({ reachedOldest: true, since: { law_revision_id: "a" } });
    const broken = await contentSince(revisions, async (id) => {
      if (id === "c") throw new Error("400");
      return "X";
    });
    expect(broken.since.law_revision_id).toBe("d");
    expect(broken.unreadable.map((x) => x.law_revision_id)).toEqual(["c"]);
    expect(same.unreadable).toEqual([]);
  });
  it("まだ使われていない改正があれば、その1つ前の版の内容を使う（#158）", async () => {
    const waiting =
      (...ids: string[]) =>
      (num: string | null) =>
        ids.some((i) => num === `架空${i}号`);
    // 待ちがなければ、施行中の版をそのまま使う
    const usual = await contentInUse(revisions, load, () => false);
    expect(usual).toMatchObject({ ...(await contentSince(revisions, load)), content: "X" });
    expect(usual.waiting).toEqual([]);
    // c の改正（X にした）が待ちなら、b の内容（W）を使う。施行前の改正は、施行中の版と比べたまま
    const one = await contentInUse(revisions, load, waiting("c"));
    expect(one.content).toBe("W");
    expect(one.since.law_revision_id).toBe("b");
    expect(one.waiting.map((x) => x.law_revision_id)).toEqual(["c"]);
    expect(one.upcoming.map((x) => x.law_revision_id)).toEqual(["e"]);
    // 内容を変えていない改正（d）の登録は、誤りなので止める
    await expect(contentInUse(revisions, load, waiting("d"))).rejects.toThrow("登録を外す");
    // 待ちの改正（b）のあとに、同じ部分を変える改正（c）が施行されたら、c も待ちにするまで止める
    await expect(contentInUse(revisions, load, waiting("b"))).rejects.toThrow(
      "改正法b（架空b号）の前の版に戻れない。あとから施行された 改正法c（架空c号）も",
    );
    // 待ちが重なっていれば、どちらより前の版まで戻る
    const two = await contentInUse(revisions, load, waiting("b", "c"));
    expect(two.content).toBe("X");
    expect(two.waiting.map((x) => x.law_revision_id)).toEqual(["c", "b"]);
    // 1つ前の版が読めなければ止める（施行中の版で代えない）
    const broken = async (id: string) => {
      if (id === "b") throw new Error("400");
      return contents[id] ?? "";
    };
    await expect(contentInUse(revisions, broken, waiting("c"))).rejects.toThrow("400");
  });

  it("施行済みの版が新しい順でなければ止める", async () => {
    const bad = [rev("d", "2026-01-01", "CurrentEnforced"), rev("x", "2027-01-01")];
    await expect(contentSince(bad, load)).rejects.toThrow("新しい順");
  });
});

describe("第四条（議員の定数）", () => {
  // 第四条と同じ書き方の架空の数
  const article = (num: string, ...paragraphs: string[]): LawNode => ({
    tag: "Article",
    attr: { Num: num },
    children: paragraphs.map((p, i) => ({
      tag: "Paragraph",
      attr: { Num: String(i + 1) },
      children: [{ tag: "ParagraphSentence", children: [p] }],
    })),
  });
  const a4 = article(
    "4",
    "衆議院議員の定数は、十人とし、そのうち、六人を小選挙区選出議員、四人を比例代表選出議員とする。",
    "参議院議員の定数は八人とし、そのうち、三人を比例代表選出議員、五人を選挙区選出議員とする。",
  );
  it("衆議院・参議院の定数と内訳を読む", () => {
    expect(parseSeatsArticle(a4)).toEqual({
      shugiin: { total: 10, singleMember: 6, pr: 4 },
      sangiin: { total: 8, pr: 3, prefectural: 5 },
    });
    expect(() => parseSeatsArticle(article("4", "別の文"))).toThrow("読めません");
  });
  it("附則の同じ番号の条ではなく、本則の条を選ぶ", () => {
    const root: LawNode = {
      tag: "LawBody",
      children: [
        { tag: "MainProvision", children: [a4] },
        { tag: "SupplProvision", children: [article("4", "附則の文")] },
      ],
    };
    expect(mainProvisionArticle(root, "4")).toBe(a4);
  });
});

describe("サイトが読む形の選挙区と郵便番号", () => {
  const singles = parseSingleMemberDistricts(TABLE1);
  const blocks = parsePrBlocks(
    table("別表第二", [row("北海道", "二人"), row("東北", "一人"), row("青森県", "")]),
  );
  const councillor = parseCouncillorDistricts(
    table("別表第三", [row("北海道", "二人"), row("青森県", "二人")]),
  );
  const seats: ChamberSeats = {
    shugiin: { total: 6, singleMember: 3, pr: 3 },
    sangiin: { total: 5, pr: 1, prefectural: 4 },
  };
  const munis = new Map([
    ["01", new Set(["見本市", "模擬市東区", "模擬市西区", "模擬市中央区", "例題市", "試郡甲町"])],
    ["02", new Set(["見本町"])],
  ]);
  const index = buildCoverage(
    singles,
    munis,
    new Map([
      ["01:甲振興局", []],
      ["01:乙振興局", []],
    ]),
  );
  const towns = [
    { ...town("見本市", "以下に掲載がない場合", "0000001"), municipalityCode: "01201" },
    { ...town("模擬市西区", "梅町", "0000002"), municipalityCode: "01102" },
    { ...town("模擬市西区", "桜町", "0000003"), municipalityCode: "01102" },
    { ...town("模擬市西区", "桜町", "0000003"), municipalityCode: "01102" }, // まったく同じ行
    { ...town("模擬市東区", "以下に掲載がない場合", "0000004"), municipalityCode: "01101" },
    { ...town("模擬市中央区", "新町", "0000005"), municipalityCode: "01103" },
    { ...town("例題市", "以下に掲載がない場合", "0000006"), municipalityCode: "01202" },
    { ...town("試郡甲町", "以下に掲載がない場合", "0000007"), municipalityCode: "01301" },
    {
      ...town("見本町", "以下に掲載がない場合", "0300001", "02"),
      municipalityCode: "02301",
    },
  ];
  const since = (from: string): Since => ({
    date: "2019-12-01",
    lawTitle: "架空の改正法",
    lawNum: "架空第一号",
    applied: { from, electionId: null, note: `附則により、${from}の架空の選挙から` },
  });
  const input: KokkaiDistrictsInput = {
    singles,
    blocks,
    councillor,
    seats,
    index,
    towns,
    since: {
      singles: since("2020-01-01"),
      blocks: since("2020-01-02"),
      councillor: since("2020-01-03"),
      nationalPr: since("2020-01-04"),
    },
    sourceIds: { law: "src-law", japanpost: "src-jp", hokkaidoBureau: "src-hkd" },
  };
  const out = buildKokkaiDistricts(input);
  const byId = new Map(out.districts.map((d) => [d.id, d]));

  it("ID・URL 用の名前・名前・親のブロック", () => {
    expect(out.districts.map((d) => d.id)).toEqual([
      "shugiin-01-1",
      "shugiin-01-2",
      "shugiin-02-1",
      "shugiin-block-hokkaido",
      "shugiin-block-tohoku",
      "sangiin-01",
      "sangiin-02",
      "sangiin-national",
    ]);
    expect(byId.get("shugiin-01-1")).toMatchObject({
      slug: "hokkaido-1",
      name: "北海道第1区",
      parentId: "shugiin-block-hokkaido",
      validFrom: "2020-01-01",
    });
    expect(byId.get("shugiin-block-tohoku")).toMatchObject({
      slug: "block-tohoku",
      name: "東北ブロック",
    });
    expect(byId.get("sangiin-national")?.seats.value).toBe(1);
  });

  it("始まりは、施行日ではなく初めて使われた選挙の日（附則の経過措置。#49）", () => {
    const from = (id: string) => byId.get(id)?.validFrom;
    expect([
      from("shugiin-01-1"),
      from("shugiin-block-tohoku"),
      from("sangiin-01"),
      from("sangiin-national"),
    ]).toEqual(["2020-01-01", "2020-01-02", "2020-01-03", "2020-01-04"]);
    expect(byId.get("shugiin-block-tohoku")?.municipalities.note).toContain(
      "架空の改正法（架空第一号）による（2019-12-01施行。附則により、2020-01-02の架空の選挙から）",
    );
  });

  it("区割りの市区町村：一部だけなら法律の文言、今はない区域はコードなし", () => {
    const one = byId.get("shugiin-01-1")?.municipalities.value ?? [];
    expect(one.find((m) => m.name === "見本市")).toEqual({
      code: "01201",
      name: "見本市",
      partial: false,
    });
    expect(one.find((m) => m.name === "模擬市西区")).toMatchObject({
      code: "01102",
      partial: true,
      note: expect.stringContaining("桜町一丁目"),
    });
    const two = byId.get("shugiin-01-2")?.municipalities.value ?? [];
    expect(two.find((m) => m.name === "模擬市北区")).toMatchObject({ code: null, partial: false });
    // 今の区（模擬市中央区）は、どの区に含まれるか分からないので載せない
    expect(two.some((m) => m.name === "模擬市中央区")).toBe(false);
  });

  it("郵便番号：候補が複数なら理由を付け、まったく同じ行は1つにする", () => {
    const areas = out.postal.find((t) => t.prefCode === "01")?.areas ?? [];
    expect(areas.filter((a) => a.postalCode === "0000003")).toEqual([
      {
        postalCode: "0000003",
        municipalityCode: "01102",
        municipalityName: "模擬市西区",
        townName: "桜町",
        districtIds: ["shugiin-01-1", "shugiin-01-2", "shugiin-block-hokkaido", "sangiin-01"],
        ambiguity: ["split-by-chome"],
      },
    ]);
    expect(areas.find((a) => a.postalCode === "0000001")).toMatchObject({
      townName: "",
      districtIds: ["shugiin-01-1", "shugiin-block-hokkaido", "sangiin-01"],
    });
    expect(areas.find((a) => a.postalCode === "0000005")?.ambiguity).toEqual(["renamed-area"]);
    expect(out.postal.find((t) => t.prefCode === "01")?.districtSourceIds).toEqual([
      "src-law",
      "src-hkd",
    ]);
  });

  it("確かめ：定数と合えば問題なし。合わなければ知らせる", () => {
    expect(checkKokkaiDistricts(out, seats)).toEqual([]);
    const wrong = { ...seats, shugiin: { total: 7, singleMember: 4, pr: 3 } };
    expect(checkKokkaiDistricts(out, wrong)).toEqual(
      expect.arrayContaining([expect.stringContaining("小選挙区の数 3 ≠ 第四条の 4")]),
    );
  });
});
