import { describe, expect, it } from "vitest";
import { censusTownBases } from "../src/sources/estat-towns.ts";
import {
  alignedCensusTowns,
  buildCoverage,
  bureauShortName,
  matchListedMunicipality,
  muniKey,
  normalizeTown,
  parseTownRef,
  resolvePostal,
  splitTopLevel,
  unmatchedTownRefs,
  usesCensusTowns,
} from "../src/sources/koshoku/resolve.ts";
import {
  kanjiNumber,
  parseCouncillorDistricts,
  parsePrBlocks,
  parseSingleMemberDistricts,
} from "../src/sources/koshoku/tables.ts";

import { item, row, sub, TABLE1, table, town } from "./fixtures/koshoku.ts";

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
    // 丁目のあとに方角が付くもの（郵便番号データでは「柳通（南）」）
    expect(parseTownRef("柳通十一丁目南")).toMatchObject({ base: "柳通", chome: 11 });
    // ッ/ツ・ヶ/ケ の表記ゆれをそろえる
    expect(normalizeTown("二ッ谷")).toBe(normalizeTown("二ツ谷"));
    expect(normalizeTown("見本ヶ丘")).toBe("見本ケ丘");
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
  it("町名で判別できれば決まる（大字は除いて照合）", () => {
    expect(c("0000002")).toEqual(["01-1"]);
  });
  it("別表に名前のない町名は「属しない区域」の区に決めず、その市区町村を含む区をすべて候補にする", () => {
    // 別表のあとにできた町名や表記の違いもあり、別表に名前がないことからは区を決められない
    expect(c("0000005")).toEqual(["01-1", "01-2"]);
    expect(r("0000005")).toEqual(["unlisted-town"]);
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

describe("国勢調査の町丁・字の名前で、別表に名前のない町域を決める（#72）", () => {
  const rows = parseSingleMemberDistricts(TABLE1);
  const index = buildCoverage(rows, new Map([["01", new Set(["模擬市西区", "例題市"])]]));
  const towns = [
    town("模擬市西区", "梅町", "0000002"),
    town("模擬市西区", "桜町", "0000003"),
    town("模擬市西区", "竹町", "0000005"),
    town("模擬市西区", "以下に掲載がない場合", "0000006"),
    town("模擬市西区", "新しい町", "0000011"),
  ];
  const west = muniKey("01", "模擬市西区");
  // 別表の第一区の町名（桜町一丁目・桜町二丁目・松町・梅町）がすべてある
  const full = censusTownBases([
    "梅町",
    "桜町一丁目",
    "桜町二丁目",
    "桜町三丁目",
    "松町",
    "竹町一丁目",
  ]);
  const resolve = (census: ReadonlyMap<string, ReadonlySet<string>>) =>
    new Map(resolvePostal(towns, index, census).map((p) => [p.postalCode, p]));

  it("別表の町名がすべて一覧にあれば、一覧にあって別表に名前のない町は「属しない区域」の区に決める", () => {
    const { aligned, misaligned } = alignedCensusTowns(index, new Map([[west, full]]));
    expect([...aligned.keys()]).toEqual([west]);
    expect(misaligned).toEqual([]);
    const got = resolve(aligned);
    expect(got.get("0000005")).toMatchObject({ candidates: ["01-2"], reasons: ["census-town"] });
    // 別表に名前のある町、丁目で分かれる町、町名のない行は、これまでどおり
    expect(got.get("0000002")).toMatchObject({ candidates: ["01-1"], reasons: ["town"] });
    expect(got.get("0000003")?.reasons).toEqual(["split-by-chome"]);
    expect(got.get("0000006")?.reasons).toEqual(["unnamed-town"]);
  });

  it("一覧にない町（国勢調査のあとにできた町名など）は、候補が複数のまま", () => {
    const { aligned } = alignedCensusTowns(index, new Map([[west, full]]));
    expect(resolve(aligned).get("0000011")).toMatchObject({
      candidates: ["01-1", "01-2"],
      reasons: ["unlisted-town"],
    });
  });

  it("別表の町名が一覧にない市区町村（町名の書き方や区切り方が違う所）は使わない", () => {
    const partial = censusTownBases(["桜町一丁目", "桜町二丁目", "松町", "竹町一丁目"]);
    const { aligned, misaligned } = alignedCensusTowns(index, new Map([[west, partial]]));
    expect(aligned.size).toBe(0);
    expect(misaligned).toEqual([{ muni: west, missing: ["梅町"] }]);
    expect(resolve(aligned).get("0000005")?.reasons).toEqual(["unlisted-town"]);
  });

  it("別表が挙げる町の中の字（「梅町字北」）は、一覧にあっても別の町としない", () => {
    const withAza = censusTownBases([...full, "梅町字北", "竹町字南"]);
    const { aligned } = alignedCensusTowns(index, new Map([[west, withAza]]));
    const got = new Map(
      resolvePostal(
        [town("模擬市西区", "梅町字北", "0000012"), town("模擬市西区", "竹町字南", "0000013")],
        index,
        aligned,
      ).map((p) => [p.postalCode, p]),
    );
    // 梅町は別表が第一区に挙げる町なので、その中の字は決めない
    expect(got.get("0000012")?.reasons).toEqual(["unlisted-town"]);
    // 竹町は別表に名前のない町なので、その中の字は残りの区
    expect(got.get("0000013")).toMatchObject({ candidates: ["01-2"], reasons: ["census-town"] });
  });

  it("本庁・支所の管内で分かれる市区町村は、国勢調査の町名を使わない", () => {
    const rei = muniKey("01", "例題市");
    expect(usesCensusTowns(index.byMuni.get(west) ?? [])).toBe(true);
    expect(usesCensusTowns(index.byMuni.get(rei) ?? [])).toBe(false);
    const { aligned, misaligned } = alignedCensusTowns(
      index,
      new Map([[rei, censusTownBases(["どこか"])]]),
    );
    expect(aligned.size).toBe(0);
    expect(misaligned).toEqual([]);
  });

  it("町丁・字の名前は、丁目を除き、まとめた区域（「甲町，乙町」）を分けて数える", () => {
    expect(
      [...censusTownBases(["甲町，乙町", "丙町一丁目", "丙町二丁目", "大字丁"])].sort(),
    ).toEqual(["丁", "丙町", "乙町", "甲町"].sort());
  });
});

describe("別表と郵便番号データの表記の違い", () => {
  const rows = parseSingleMemberDistricts(
    table("別表第一", [
      item("北海道"),
      item("第一区"),
      item("模擬市", sub(1, "西区", sub(2, "柳通一丁目南、柳通二丁目北、二ッ谷、甲埇、架空町"))),
      item("例題市", sub(1, "甲支所管内（乙町一番地に限る。）")),
      item("第二区"),
      item("模擬市", sub(1, "西区", sub(2, "第一区に属しない区域"))),
      item("例題市", sub(1, "第一区に属しない区域")),
    ]),
  );
  const munis = new Map([["01", new Set(["模擬市西区", "例題市"])]]);
  const aliases = new Map([[muniKey("01", "模擬市西区"), new Map([["甲埇", "甲そね"]])]]);
  const index = buildCoverage(rows, munis, new Map(), aliases);
  const towns = [
    town("模擬市西区", "柳通", "0000101"),
    town("模擬市西区", "二ツ谷", "0000102"),
    town("模擬市西区", "甲そね", "0000103"),
    town("模擬市西区", "架空町", "0000104"),
    town("例題市", "乙町", "0000105"),
  ];
  const got = new Map(resolvePostal(towns, index).map((p) => [p.postalCode, p]));

  it("丁目と方角で挙げた町は、丁目で分かれる町として候補を複数にする", () => {
    expect(got.get("0000101")).toMatchObject({
      candidates: ["01-1", "01-2"],
      reasons: ["split-by-chome"],
    });
  });
  it("ッ/ツ の違いと、確かめた表記の対応（甲埇 → 甲そね）で照合する", () => {
    expect(got.get("0000102")).toMatchObject({ candidates: ["01-1"], reasons: ["town"] });
    expect(got.get("0000103")).toMatchObject({ candidates: ["01-1"], reasons: ["town"] });
  });
  it("番地で限った支所の管内は、町名では判別できない", () => {
    expect(got.get("0000105")).toMatchObject({
      candidates: ["01-1", "01-2"],
      reasons: ["split-by-office"],
    });
  });
  it("別表の町名が郵便番号データに当たらないものを返す", () => {
    expect(unmatchedTownRefs(index, towns)).toEqual([]);
    expect(
      unmatchedTownRefs(
        index,
        towns.filter((t) => t.town !== "架空町"),
      ),
    ).toEqual([{ muni: "01:模擬市西区", district: "01-1", raw: "架空町" }]);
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
