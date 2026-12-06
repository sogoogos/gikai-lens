import { describe, expect, it } from "vitest";
import {
  buildKokkaiDistricts,
  checkKokkaiDistricts,
  type KokkaiDistrictsInput,
} from "../src/normalize/kokkai-districts.ts";
import {
  contentSince,
  type LawNode,
  type LawRevision,
  mainProvisionArticle,
} from "../src/sources/egov-law.ts";
import { buildCoverage } from "../src/sources/koshoku/resolve.ts";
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
  const since = { date: "2020-01-01", lawTitle: "架空の改正法", lawNum: "架空第一号" };
  const input: KokkaiDistrictsInput = {
    singles,
    blocks,
    councillor,
    seats,
    index,
    towns,
    since: { singles: since, blocks: since, councillor: since, nationalPr: since },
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
