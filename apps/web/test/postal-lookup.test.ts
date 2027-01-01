import { describe, expect, it } from "vitest";
import {
  decodePostalRows,
  encodePostalAreas,
  formatPostal,
  lookupPostal,
  normalizePostal,
  type PostalAreaInput,
  type PostalPayload,
  sourcesFor,
} from "../src/lib/postal-lookup.ts";

const area = (
  postal: string,
  place: string,
  town: string,
  districts: number[],
  ambiguity?: PostalAreaInput["ambiguity"],
  basis?: PostalAreaInput["basis"],
): PostalAreaInput => ({ postal, place, town, districts, ambiguity, basis });

const AREAS: PostalAreaInput[] = [
  // 郵便番号の順でなくても並べ直す。差が大きくても戻せる
  area("9999999", "Z県 Z1村", "", [1, 2, 3]),
  // 1つに決まる（町域名は配らない）
  area("0000001", "A県 A1市", "本町", [0, 2, 3]),
  // 市が2つの区にまたがり、郵便番号だけでは決まらない
  area("0000002", "A県 A2市", "", [0, 1, 2, 3], ["unnamed-town"]),
  // 同じ市でも町域で決まる
  area("0000003", "A県 A2市", "東町", [1, 2, 3]),
  // 同じ郵便番号が複数の町域に割り当てられ、町域ごとに区が違う
  area("0000004", "A県 A3市", "北町", [0, 2, 3]),
  area("0000004", "A県 A3市", "南町", [1, 2, 3]),
  // 丁目で分かれる町域と、決まる町域が同じ郵便番号（町域名に「,」があっても戻せる）
  area("0000005", "A県 A4市", "西町（1,2丁目）", [0, 1, 2, 3], ["split-by-chome"]),
  area("0000005", "A県 A4市", "東町", [1, 2, 3]),
  // 別表に名前がなく、国勢調査の町名の一覧で区を決めた町域
  area("0000006", "A県 A4市", "新町", [1, 2, 3], undefined, ["census-town"]),
];

const member = (name: string, kana: string, faction: string, color: string, url: string) => ({
  name,
  kana,
  faction,
  factionName: faction,
  color,
  party: faction,
  times: "1回",
  url,
  src: [],
});

const payload: PostalPayload = {
  v: 5,
  sources: [{ title: "t", url: "https://example.com/", retrievedAt: "2026-12-01" }],
  districts: [
    { name: "A県第1区", kind: "single-member", chamber: "衆議院", url: "/a1/", members: [0] },
    { name: "A県第2区", kind: "single-member", chamber: "衆議院", url: "/a2/", members: [1] },
    { name: "第1ブロック", kind: "pr-block", chamber: "衆議院", url: "/b1/", members: [] },
    {
      name: "A県選挙区",
      kind: "councillor-prefectural",
      chamber: "参議院",
      url: "/sa/",
      members: [],
    },
  ],
  members: [
    member("架空 一郎", "かくう いちろう", "A党", "c1", "/m1/"),
    member("見本 花子", "みほん はなこ", "B党", "c2", "/m2/"),
  ],
  memberSources: [],
  ...encodePostalAreas(AREAS),
};

describe("配る形に詰める", () => {
  it("郵便番号の順に並べ、市区町村と選挙区の組を表にする。展開すると元に戻る", () => {
    expect(payload.places).toEqual(["A県 A1市", "A県 A2市", "A県 A3市", "A県 A4市", "Z県 Z1村"]);
    expect(payload.sets.length).toBe(5);
    expect(payload.rows.split("\n")[0]).toBe("1,0,0");
    const rows = decodePostalRows(payload);
    expect([...rows.keys()]).toEqual([
      "0000001",
      "0000002",
      "0000003",
      "0000004",
      "0000005",
      "0000006",
      "9999999",
    ]);
    expect(rows.get("0000005")).toEqual([
      {
        place: "A県 A4市",
        town: "西町（1,2丁目）",
        districts: [0, 1, 2, 3],
        ambiguity: ["split-by-chome"],
        basis: [],
      },
      { place: "A県 A4市", town: "東町", districts: [1, 2, 3], ambiguity: [], basis: [] },
    ]);
    expect(rows.get("0000006")?.[0]).toMatchObject({ ambiguity: [], basis: ["census-town"] });
  });
  it("町域名は、1つの郵便番号に町域が複数あるとき、候補が複数のとき、決め方を断るときだけ", () => {
    const rows = decodePostalRows(payload);
    expect(rows.get("0000006")?.[0]?.town).toBe("新町");
    expect(rows.get("0000001")?.[0]?.town).toBe("");
    expect(rows.get("0000003")?.[0]?.town).toBe("");
    expect(rows.get("0000004")?.map((r) => r.town)).toEqual(["北町", "南町"]);
  });
});

describe("normalizePostal", () => {
  it.each([
    ["0000001", "0000001"],
    ["000-0001", "0000001"],
    ["〒000-0001", "0000001"],
    ["０００ー０００１", "0000001"],
    [" 000 0001 ", "0000001"],
    // ハイフンに見える文字（マイナス記号・ダッシュ・半角カナの長音・改行しないハイフン）
    ["000−0001", "0000001"],
    ["000–0001", "0000001"],
    ["000—0001", "0000001"],
    ["000ｰ0001", "0000001"],
    ["000‑0001", "0000001"],
    ["000‒0001", "0000001"],
    ["000─0001", "0000001"],
    ["000━0001", "0000001"],
    ["000﹣0001", "0000001"],
  ])("%s → %s", (input, expected) => {
    expect(normalizePostal(input)).toBe(expected);
  });

  it.each(["", "000001", "00000001", "abc-defg", "架空市"])("不正な入力 %s は null", (input) => {
    expect(normalizePostal(input)).toBeNull();
  });
});

describe("lookupPostal", () => {
  it("1つに決まる郵便番号", () => {
    const r = lookupPostal(payload, "000-0001");
    expect(r.status).toBe("found");
    if (r.status !== "found") return;
    // 1つの町域だけで候補も1つなら、町域名は配らず市区町村名だけ
    expect(r.places).toEqual(["A県 A1市"]);
    expect(r.groups.map((g) => [g.kind, g.districts, g.ambiguous, g.reasons])).toEqual([
      ["single-member", [0], false, []],
      ["pr-block", [2], false, []],
      ["councillor-prefectural", [3], false, []],
    ]);
  });

  it("複数の選挙区にまたがる市は「候補が複数」", () => {
    const r = lookupPostal(payload, "0000002");
    if (r.status !== "found") throw new Error(r.status);
    const smd = r.groups.find((g) => g.kind === "single-member");
    expect(smd?.districts).toEqual([0, 1]);
    expect(smd?.ambiguous).toBe(true);
    expect(smd?.reasons).toEqual(["unnamed-town"]);
    // 比例ブロック・参院選挙区は1つに決まる
    expect(r.groups.find((g) => g.kind === "pr-block")?.ambiguous).toBe(false);
  });

  it("町域で判別できる場合は確定する", () => {
    const r = lookupPostal(payload, "0000003");
    if (r.status !== "found") throw new Error(r.status);
    expect(r.places).toEqual(["A県 A2市"]);
    expect(r.groups.find((g) => g.kind === "single-member")?.districts).toEqual([1]);
  });

  it("同じ郵便番号の町域ごとに区が違えば候補が複数", () => {
    const r = lookupPostal(payload, "0000004");
    if (r.status !== "found") throw new Error(r.status);
    expect(r.places).toEqual(["A県 A3市 北町", "A県 A3市 南町"]);
    expect(r.groups.find((g) => g.kind === "single-member")?.ambiguous).toBe(true);
    expect(r.groups.find((g) => g.kind === "single-member")?.reasons).toEqual(["multiple-towns"]);
  });

  it("町域の理由を集め、1つの町域が候補をすべて含むときは町域による違いとしない", () => {
    const r = lookupPostal(payload, "0000005");
    if (r.status !== "found") throw new Error(r.status);
    expect(r.groups.find((g) => g.kind === "single-member")?.reasons).toEqual(["split-by-chome"]);
  });

  it("国勢調査の町名で決めた区は、小選挙区にだけ決め方を添える", () => {
    const r = lookupPostal(payload, "0000006");
    if (r.status !== "found") throw new Error(r.status);
    expect(r.groups.map((g) => [g.kind, g.ambiguous, g.bases])).toEqual([
      ["single-member", false, ["census-town"]],
      ["pr-block", false, []],
      ["councillor-prefectural", false, []],
    ]);
    // 決め方のない郵便番号には添えない
    const plain = lookupPostal(payload, "0000003");
    if (plain.status !== "found") throw new Error(plain.status);
    expect(plain.groups.every((g) => g.bases.length === 0)).toBe(true);
  });

  it("市区町村の条例の出典は、条例で区を決めた市区町村を調べたときだけ出す", () => {
    const src = (title: string, place?: string) => ({
      title,
      url: `https://example.com/${title}`,
      retrievedAt: "2026-12-01",
      ...(place ? { place } : {}),
    });
    const p: PostalPayload = {
      ...payload,
      sources: [src("法律"), src("B市の条例", "A県 B市"), src("B市場町の条例", "A県 B市場町")],
      ...encodePostalAreas([
        area("0000011", "A県 B市", "本町", [0, 2, 3], undefined, ["office-town"]),
        area("0000012", "A県 B市場町", "", [1, 2, 3], undefined, ["office-rest"]),
        area("0000013", "A県 B市", "東町", [0, 1, 2, 3], ["split-by-office"]),
        area("0000014", "A県 B市", "西町", [0, 2, 3]),
      ]),
    };
    const titles = (postal: string) => {
      const r = lookupPostal(p, postal);
      if (r.status !== "found") throw new Error(r.status);
      return sourcesFor(p, r).map((s) => s.title);
    };
    expect(titles("0000011")).toEqual(["法律", "B市の条例"]);
    expect(titles("0000012")).toEqual(["法律", "B市場町の条例"]);
    // 条例で決めていない結果には出さない
    expect(titles("0000013")).toEqual(["法律"]);
    expect(titles("0000014")).toEqual(["法律"]);
  });

  it("見つからない・不正な入力", () => {
    expect(lookupPostal(payload, "0009999")).toEqual({ status: "not-found", postal: "0009999" });
    expect(lookupPostal(payload, "12")).toEqual({ status: "invalid" });
  });

  it("表示形式", () => {
    expect(formatPostal("0000001")).toBe("000-0001");
  });
});
