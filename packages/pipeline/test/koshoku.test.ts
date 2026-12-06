import { describe, expect, it } from "vitest";
import type { LawNode } from "../src/sources/egov-law.ts";
import type { JapanPostTown } from "../src/sources/japanpost.ts";
import {
  buildCoverage,
  bureauShortName,
  matchListedMunicipality,
  parseTownRef,
  resolvePostal,
  splitTopLevel,
} from "../src/sources/koshoku/resolve.ts";
import {
  kanjiNumber,
  parseCouncillorDistricts,
  parsePrBlocks,
  parseSingleMemberDistricts,
} from "../src/sources/koshoku/tables.ts";

// 別表と同じ構造の架空の表（都道府県名は実在、市区町村・町名は架空）
const sentence = (tag: string, text: string): LawNode => ({
  tag,
  children: [{ tag: "Sentence", children: [text] }],
});
const item = (text: string, ...children: LawNode[]): LawNode => ({
  tag: "Item",
  children: [sentence("ItemSentence", text), ...children],
});
const sub = (level: number, text: string, ...children: LawNode[]): LawNode => ({
  tag: `Subitem${level}`,
  children: [sentence(`Subitem${level}Sentence`, text), ...children],
});
const table = (title: string, children: LawNode[]): LawNode => ({
  tag: "AppdxTable",
  children: [{ tag: "AppdxTableTitle", children: [title] }, ...children],
});
const row = (...cells: string[]): LawNode => ({
  tag: "TableRow",
  children: cells.map((c) => ({ tag: "TableColumn", children: [c] })),
});

const TABLE1 = table("別表第一", [
  item("北海道"),
  item("第一区"),
  item("見本市"),
  item(
    "模擬市",
    sub(1, "東区"),
    sub(
      1,
      "西区",
      sub(2, "桜町一丁目、桜町二丁目、松町（一番地から十番地までに限る。）、大字梅町"),
    ),
  ),
  item("例題市", sub(1, "本庁管内")),
  item("北海道甲振興局管内"),
  item("第二区"),
  item("試郡"),
  item("模擬市", sub(1, "西区", sub(2, "第一区に属しない区域")), sub(1, "北区")),
  item("例題市", sub(1, "第一区に属しない区域")),
  // 都道府県名が前の項目の子になっていても見分ける（実際の別表にもある）
  item("北海道乙振興局管内", sub(1, "青森県")),
  item("第一区"),
  item("見本町"),
]);

const town = (
  municipalityName: string,
  townRaw: string,
  postalCode: string,
  prefCode = "01",
): JapanPostTown => ({
  postalCode,
  municipalityCode: "99999",
  prefCode,
  prefName: "北海道",
  municipalityName,
  townRaw,
  town: townRaw === "以下に掲載がない場合" ? "" : townRaw,
  townNote: null,
  kind: townRaw === "以下に掲載がない場合" ? "other" : "named",
  townKana: "",
  multiPostal: false,
  koaza: false,
  chome: false,
  multiTown: false,
});

describe("漢数字", () => {
  it("一〜九千九百九十九を読む", () => {
    expect(
      ["一", "十", "十一", "二十三", "百五", "二百九十", "千三百十三"].map(kanjiNumber),
    ).toEqual([1, 10, 11, 23, 105, 290, 1313]);
  });
});

describe("別表第一", () => {
  const rows = parseSingleMemberDistricts(TABLE1);
  it("都道府県・区・区域の入れ子を読む", () => {
    expect(rows.map((r) => `${r.prefName}${r.number}`)).toEqual(["北海道1", "北海道2", "青森県1"]);
    expect(rows[0]?.areas.map((a) => a.text)).toEqual([
      "見本市",
      "模擬市",
      "例題市",
      "北海道甲振興局管内",
    ]);
    expect(rows[0]?.areas[1]?.children[1]?.children[0]?.text).toContain("桜町一丁目");
  });
  it("括弧の中の「、」では区切らず、丁目・大字・番地の限定を読む", () => {
    expect(
      splitTopLevel("甲町（一番地、二番地に限る。）、乙町（丙（丁、戊）に限る。）、己町"),
    ).toEqual(["甲町（一番地、二番地に限る。）", "乙町（丙（丁、戊）に限る。）", "己町"]);
    expect(parseTownRef("桜町十二丁目")).toMatchObject({
      base: "桜町",
      chome: 12,
      qualified: false,
    });
    expect(parseTownRef("大字梅町")).toMatchObject({ base: "梅町", chome: null, qualified: false });
    expect(parseTownRef("松町（一番地から十番地までに限る。）")).toMatchObject({
      base: "松町",
      qualified: true,
    });
  });
});

describe("別表第二・第三", () => {
  it("ブロックと所属する都道府県を読む", () => {
    const blocks = parsePrBlocks(
      table("別表第二", [
        row("選挙区", "議員数"),
        row("北海道", "八人"),
        row("東北", "十二人"),
        row("青森県", "　"),
        row("岩手県", ""),
      ]),
    );
    expect(blocks).toEqual([
      { name: "北海道", seats: 8, prefNames: ["北海道"] },
      { name: "東北", seats: 12, prefNames: ["青森県", "岩手県"] },
    ]);
  });
  it("合区を2つの都道府県に分ける", () => {
    const ds = parseCouncillorDistricts(
      table("別表第三", [row("選挙区", "議員数"), row("鳥取県及び島根県", "二人")]),
    );
    expect(ds).toEqual([{ name: "鳥取県及び島根県", seats: 2, prefNames: ["鳥取県", "島根県"] }]);
  });
});

describe("郵便番号との突き合わせ", () => {
  const rows = parseSingleMemberDistricts(TABLE1);
  const munis = new Map([
    [
      "01",
      new Set([
        "見本市",
        "模擬市東区",
        "模擬市西区",
        "模擬市中央区", // 別表にない新しい区
        "例題市",
        "試郡甲町",
        "試郡乙村",
        "甲振興局の町",
        "乙振興局の村",
      ]),
    ],
  ]);
  const index = buildCoverage(rows, munis);
  const towns = [
    town("見本市", "以下に掲載がない場合", "0000001"),
    town("模擬市西区", "梅町", "0000002"),
    town("模擬市西区", "桜町", "0000003"),
    town("模擬市西区", "松町", "0000004"),
    town("模擬市西区", "竹町", "0000005"),
    town("模擬市西区", "以下に掲載がない場合", "0000006"),
    town("例題市", "どこか", "0000007"),
    town("試郡甲町", "以下に掲載がない場合", "0000008"),
    town("模擬市中央区", "新町", "0000009"),
    town("甲振興局の町", "以下に掲載がない場合", "0000010"),
  ];
  const got = new Map(resolvePostal(towns, index).map((p) => [p.postalCode, p]));
  const c = (postal: string) => got.get(postal)?.candidates;
  const r = (postal: string) => got.get(postal)?.reasons;

  it("市区町村がまるごと1つの区なら決まる", () => {
    expect(c("0000001")).toEqual(["01-1"]);
    expect(c("0000008")).toEqual(["01-2"]); // 郡の全域
  });
  it("町名で判別できれば決まる（大字は除いて照合、載っていない町名は「属しない区域」へ）", () => {
    expect(c("0000002")).toEqual(["01-1"]);
    expect(c("0000005")).toEqual(["01-2"]);
    expect(r("0000005")).toEqual(["remainder"]);
  });
  it("丁目・番地で分かれる町名は候補を複数にする", () => {
    expect(c("0000003")).toEqual(["01-1", "01-2"]);
    expect(c("0000004")).toEqual(["01-1", "01-2"]);
    expect(r("0000003")).toEqual(["split-by-chome"]);
  });
  it("町名のない行・出張所の管轄で分かれる所は候補を複数にする", () => {
    expect(c("0000006")).toEqual(["01-1", "01-2"]);
    expect(c("0000007")).toEqual(["01-1", "01-2"]);
    expect(r("0000007")).toEqual(["split-by-office"]);
  });
  it("別表にない新しい区は、その市の一部でも含む区をすべて候補にする（推測で決めない）", () => {
    expect(c("0000009")).toEqual(["01-1", "01-2"]);
    expect(r("0000009")).toEqual(["renamed-area"]);
  });
  it("振興局の管内が複数の区にあると、管内の市町村の一覧がない限り決めない", () => {
    expect(c("0000010")).toEqual(["01-1", "01-2"]);
    expect(r("0000010")).toEqual(["bureau-unresolved"]);
  });
});

describe("振興局の所管区域の一覧", () => {
  const rows = parseSingleMemberDistricts(TABLE1);
  const munis = new Map([
    [
      "01",
      new Set([
        "見本市",
        "模擬市東区",
        "模擬市西区",
        "例題市",
        "試郡甲町",
        "試郡乙村",
        "丙郡丁町",
        "戊郡泊村",
        "己郡泊村",
        "庚郡辛町",
      ]),
    ],
  ]);

  it("一覧の名前を郵便番号データの市区町村名に当てる（郡名・指定都市の区）", () => {
    const all = munis.get("01") ?? [];
    expect(matchListedMunicipality("丁町", all)).toEqual(["丙郡丁町"]);
    expect(matchListedMunicipality("戊郡泊村", all)).toEqual(["戊郡泊村"]);
    expect(matchListedMunicipality("泊村", all)).toEqual(["戊郡泊村", "己郡泊村"]);
    expect(matchListedMunicipality("模擬市", all)).toEqual(["模擬市東区", "模擬市西区"]);
    expect(matchListedMunicipality("見本市", all)).toEqual(["見本市"]);
    expect(bureauShortName("北海道甲振興局管内", "北海道")).toBe("甲振興局");
  });

  const areas = new Map([
    // 別表で名前を挙げた市（見本市）は、一覧にあっても別表の割り当てのまま
    ["01:甲振興局", ["見本市", "模擬市", "丁町", "戊郡泊村", "泊村", "存在しない町"]],
    ["01:乙振興局", ["己郡泊村", "丁町"]],
  ]);
  const index = buildCoverage(rows, munis, areas);
  const got = new Map(
    resolvePostal(
      [
        town("丙郡丁町", "以下に掲載がない場合", "0000011"),
        town("戊郡泊村", "以下に掲載がない場合", "0000012"),
        town("己郡泊村", "以下に掲載がない場合", "0000013"),
        town("庚郡辛町", "以下に掲載がない場合", "0000014"),
        town("見本市", "以下に掲載がない場合", "0000015"),
      ],
      index,
    ).map((p) => [p.postalCode, p]),
  );

  it("一覧にある町村は、その管内を含む区に決まる", () => {
    expect(got.get("0000012")).toMatchObject({ candidates: ["01-1"], reasons: ["bureau-area"] });
    expect(got.get("0000013")).toMatchObject({ candidates: ["01-2"], reasons: ["bureau-area"] });
    expect(got.get("0000015")).toMatchObject({
      candidates: ["01-1"],
      reasons: ["whole-municipality"],
    });
  });
  it("2つの管内の一覧にある町村は先の管内のまま警告し、どの一覧にもない町村は決めない", () => {
    expect(got.get("0000011")?.candidates).toEqual(["01-1"]);
    expect(got.get("0000014")).toMatchObject({
      candidates: ["01-1", "01-2"],
      reasons: ["bureau-unresolved"],
    });
    expect(index.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("「泊村」に当たる市町村が郵便番号データに複数あります"),
        expect.stringContaining("「存在しない町」に当たる市町村が郵便番号データにありません"),
        expect.stringContaining("「丙郡丁町」が北海道甲振興局管内と北海道乙振興局管内の両方"),
        expect.stringContaining("「庚郡辛町」は別表にも振興局・支庁の所管区域の一覧にもありません"),
      ]),
    );
    // 指定都市が区ごとに当たるのは「複数」の警告にしない
    expect(index.warnings.filter((w) => w.includes("「模擬市」"))).toEqual([]);
  });
});
