import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ESTAT_TOWNS_FILE, EstatTownsFile } from "../src/sources/estat-towns.ts";
import {
  OFFICE_AREAS_FILE,
  type OfficeAreas,
  OfficeAreasFile,
} from "../src/sources/koshoku/office-areas.ts";
import {
  buildOfficeTowns,
  censusChomes,
  districtByOffice,
  parseOfficeText,
  parseOfficeTown,
  unmatchedOfficeTowns,
} from "../src/sources/koshoku/offices.ts";
import {
  buildCoverage,
  muniKey,
  resolvePostal,
  splitTopLevel,
} from "../src/sources/koshoku/resolve.ts";
import { parseSingleMemberDistricts } from "../src/sources/koshoku/tables.ts";
import { item, sub, table, town } from "./fixtures/koshoku.ts";

// 第一区：本庁と東支所（大字川原の一部を除く）、南支所（港町三丁目だけ）。第二区：残り（北支所と、南支所の港町三丁目のほか）
const LAW = table("別表第一", [
  item("北海道"),
  item("第一区"),
  item(
    "例題市",
    sub(1, "本庁管内"),
    sub(1, "例題市東支所管内（大字川原（一番地から十番地までに限る。）に属する区域を除く。）"),
    sub(1, "例題市南支所管内（港町三丁目に属する区域に限る。）"),
  ),
  item("第二区"),
  item("例題市", sub(1, "第一区に属しない区域")),
]);
const index = buildCoverage(
  parseSingleMemberDistricts(LAW),
  new Map([["01", new Set(["例題市"])]]),
);
const KEY = muniKey("01", "例題市");
const entries = index.byMuni.get(KEY) ?? [];
const areas: OfficeAreas = {
  code: "01999",
  name: "例題市",
  ordinance: {
    title: "例題市支所設置条例",
    number: "昭和50年条例第1号",
    url: "https://example.lg.jp/",
    retrievedAt: "2027-01-01",
    note: "架空の条例",
  },
  offices: [
    { name: "例題市東支所", towns: ["東町", "大字川原", "丘一丁目", "緑町の一部"] },
    { name: "例題市南支所", towns: ["港町三丁目", "南町"] },
    {
      name: "例題市北支所",
      towns: ["北町", "森一丁目", "森二丁目", "林一丁目", "谷町の一部", "中山町", "境町"],
    },
  ],
};
const CENSUS = [
  ...["東町", "川原", "丘一丁目", "丘二丁目", "緑町", "港町三丁目", "南町", "北町", "中山町"],
  ...["森一丁目", "森二丁目", "林一丁目", "林二丁目", "谷町", "本町", "中山", "境町一丁目"],
];
const at = (name: string, a: OfficeAreas = areas, census: string[] = CENSUS) => {
  const built = new Map([[KEY, buildOfficeTowns(entries, a, census)]]);
  const [r] = resolvePostal([town("例題市", name, "0000001")], index, new Map(), built);
  return [r?.candidates.join(","), ...(r?.reasons ?? [])];
};

describe("支所の管内で分かれる市区町村の区を、条例の町名で決める（決定事項86）", () => {
  it("条例に名前のある町は、受け持つ支所の区", () => {
    expect(at("東町")).toEqual(["01-1", "office-town"]);
    expect(at("北町")).toEqual(["01-2", "office-town"]);
  });

  it("条例に名前がなく、国勢調査にある町は、本庁の区。国勢調査にもない町は決めない", () => {
    expect(at("本町")).toEqual(["01-1", "office-rest"]);
    expect(at("新しい町")).toEqual(["01-1,01-2", "split-by-office"]);
  });

  it("本庁と同じ区の支所が一部だけを受け持つ町は、残りも同じ区なので決める", () => {
    expect(at("丘")).toEqual(["01-1", "office-town"]);
    expect(at("緑町")).toEqual(["01-1", "office-town"]);
  });

  it("本庁と違う区の支所の町は、丁目がすべてそろうときだけ決める", () => {
    expect(at("森")).toEqual(["01-2", "office-town"]);
    // 林二丁目は条例になく、本庁（第一区）が受け持つおそれがある
    expect(at("林")).toEqual(["01-1,01-2", "split-by-office"]);
    expect(at("谷町")).toEqual(["01-1,01-2", "split-by-office"]);
    // 町名で書いてあっても、国勢調査に丁目があれば、その丁目まで確かめられない
    expect(at("境町")).toEqual(["01-1,01-2", "split-by-office"]);
  });

  it("ほかの区の町と名前が紛らわしい町は、本庁の区に決めない", () => {
    // 「中山町」は北支所（第二区）の受け持ち
    expect(at("中山")).toEqual(["01-1,01-2", "split-by-office"]);
  });

  it("別表が支所の中をさらに限っていれば、そのとおりに分ける", () => {
    // 南支所は港町三丁目だけが第一区
    expect(at("港町")).toEqual(["01-1", "office-town"]);
    const [east, south, ...others] = areas.offices;
    if (!east || !south) throw new Error("支所がない");
    const both = { ...south, towns: ["港町二丁目", "港町三丁目", "南町"] };
    expect(
      at("港町", { ...areas, offices: [east, both, ...others] }, [...CENSUS, "港町二丁目"]),
    ).toEqual(["01-1,01-2", "split-by-office"]);
    expect(at("南町")).toEqual(["01-2", "office-town"]);
    // 川原は番地で分かれる
    expect(at("川原")).toEqual(["01-1,01-2", "split-by-office"]);
  });

  it("全域に支所の受け持ちがある区は、条例にない町を決めず、丁目の確かめもいらない", () => {
    const all: OfficeAreas = { ...areas, coversAll: true };
    expect(at("林", all, [])).toEqual(["01-2", "office-town"]);
    expect(at("本町", all)).toEqual(["01-1,01-2", "split-by-office"]);
  });

  it("決めないと登録した町は決めない", () => {
    const url = "https://example.lg.jp/";
    const unsettled = [{ town: "北町", reason: "町の境が変わった", url }];
    expect(at("北町", { ...areas, unsettled })).toEqual(["01-1,01-2", "split-by-office"]);
  });

  it("受け持ちが重なる市では、別表が名前を挙げる支所の区にする", () => {
    const both: OfficeAreas = {
      ...areas,
      offices: [...areas.offices, { name: "例題市総合センター", towns: ["東町", "北町"] }],
    };
    expect(at("東町", both)).toEqual(["01-1,01-2", "split-by-office"]);
    expect(at("東町", { ...both, nested: true })).toEqual(["01-1", "office-town"]);
    expect(at("北町", { ...both, nested: true })).toEqual(["01-2", "office-town"]);
  });

  it("別表が名前を挙げる支所が条例の一覧になければ止める。本庁と同じ区で、登録してあれば止めない", () => {
    // 名前が変わっただけだと、その支所の町（第一区）が、残りの区（第二区）に入ってしまう
    const [east, ...others] = areas.offices;
    if (!east) throw new Error("支所がない");
    const renamed = { ...areas, offices: [{ ...east, name: "例題市東総合センター" }, ...others] };
    expect(() => buildOfficeTowns(entries, renamed, CENSUS)).toThrow("例題市東支所");
    // 別表の名前を書いておけば、その区になる
    const named = { ...east, name: "例題市東総合センター", lawName: "例題市東支所" };
    expect(at("東町", { ...areas, offices: [named, ...others] })).toEqual(["01-1", "office-town"]);

    const without = { ...areas, offices: others };
    const unlisted = [{ name: "例題市東支所", reason: "条例に載っていない" }];
    expect(() => buildOfficeTowns(entries, without, CENSUS)).toThrow("例題市東支所");
    expect(() => buildOfficeTowns(entries, { ...without, unlisted }, CENSUS)).not.toThrow();
    // 本庁と違う区の支所は、登録してあっても止める
    const other = entries.map((e) =>
      e.coverage.kind === "office" && e.coverage.name.startsWith("例題市東")
        ? { ...e, district: "01-3" }
        : e,
    );
    expect(() => buildOfficeTowns(other, { ...without, unlisted }, CENSUS)).toThrow("本庁と違う区");
    // 条例の一覧にある支所の登録は、書きまちがい
    expect(() => buildOfficeTowns(entries, { ...areas, unlisted }, CENSUS)).toThrow("登録した");
  });

  it("別表が町名で挙げる、本庁と違う区の町と紛らわしい町は、本庁の区に決めない", () => {
    const law = table("別表第一", [
      item("北海道"),
      item("第一区"),
      item("例題市", sub(1, "本庁管内"), sub(1, "例題市東支所管内")),
      item("第二区"),
      item("例題市", sub(1, "沢田町"), sub(1, "第一区に属しない区域")),
    ]);
    const list = buildCoverage(
      parseSingleMemberDistricts(law),
      new Map([["01", new Set(["例題市"])]]),
    ).byMuni.get(KEY);
    const east = { ...areas, offices: areas.offices.slice(0, 1) };
    const built = buildOfficeTowns(list ?? [], east, [...CENSUS, "沢田", "沢"]);
    expect(built.away.has("沢田町")).toBe(true);
    expect(districtByOffice("沢田", built)).toBeNull();
    expect(districtByOffice("本町", built)).toEqual({ district: "01-1", how: "office-rest" });
  });

  it("国勢調査の、秘匿でまとめた町名は、1つずつの町に分ける", () => {
    expect([...censusChomes(["本町一丁目，本町二丁目", "東町"])]).toEqual([
      ["本町", new Set([1, 2])],
      ["東町", new Set([null])],
    ]);
  });

  it("本庁の区ではない町の名前が、郵便番号データにも国勢調査にもなければ知らせる", () => {
    const odd: OfficeAreas = {
      ...areas,
      offices: [...areas.offices, { name: "例題市西支所", towns: ["西乃町"] }],
    };
    const built = buildOfficeTowns(entries, odd, CENSUS);
    expect(unmatchedOfficeTowns(built, new Set(["北町"]))).toEqual(["西乃町"]);
    expect(unmatchedOfficeTowns(built, new Set(["西乃町"]))).toEqual([]);
    // 決めないと登録した町の書きまちがいも知らせる（気づかないと、本庁の区に決まってしまう）
    const unsettled = [
      { town: "本丁", reason: "本町の書きまちがい", url: "https://example.lg.jp/" },
    ];
    const typo = buildOfficeTowns(entries, { ...areas, unsettled }, CENSUS);
    expect(unmatchedOfficeTowns(typo, new Set())).toEqual(["本丁"]);
  });
});

describe("条例と別表の書き方を読む", () => {
  it("町の一部だけを指す書き方を見分ける", () => {
    const q = (s: string) => {
      const { base, chome, qualified } = parseOfficeTown(s);
      return [base, chome, qualified];
    };
    expect(q("港町三丁目")).toEqual(["港町", 3, false]);
    expect(q("大字川原の一部")).toEqual(["川原", null, true]);
    expect(q("港町三丁目5番から9番の全部および10番の一部")).toEqual(["港町", 3, true]);
    expect(q("北町22番から26番の全部")).toEqual(["北町", null, true]);
    expect(q("北町（1番の全部を除く。）")).toEqual(["北町", null, true]);
    expect(q("西町四丁目五番地―九番地")).toEqual(["西町", 4, true]);
  });

  it("別表の支所の限り方を読む。読めない書き方は止める", () => {
    expect(parseOfficeText("本庁管内")).toEqual({ name: "本庁", limit: null });
    const r = parseOfficeText(
      "南支所管内（港町二丁目（一番及び八番に限る。）及び港町三丁目に属する区域に限る。）",
    );
    expect(r.limit?.kind).toBe("only");
    expect(r.limit?.towns.map((t) => [t.base, t.chome, t.qualified])).toEqual([
      ["港町", 2, true],
      ["港町", 3, false],
    ]);
    expect(() => parseOfficeText("南支所管内（港町のほか）")).toThrow();
  });
});

describe("置いてある一覧", () => {
  const root = join(import.meta.dirname, "../../..");
  const read = (f: string) => JSON.parse(readFileSync(join(root, f), "utf8"));
  const { municipalities } = OfficeAreasFile.parse(read(OFFICE_AREAS_FILE));

  it("同じ市区町村・支所が2度なく、町名に読み残しの記号がない", () => {
    expect(new Set(municipalities.map((m) => m.code)).size).toBe(municipalities.length);
    for (const m of municipalities) {
      expect(new Set(m.offices.map((o) => o.name)).size, m.name).toBe(m.offices.length);
      for (const t of m.offices.flatMap((o) => o.towns)) {
        expect(t, m.name).not.toMatch(/[|[\]〔<>]|^同|改正|附則/);
        expect(parseOfficeTown(t).base, `${m.name} ${t}`).not.toBe("");
      }
    }
  });

  it("いまの別表が名前を挙げる支所が、どれも一覧にある", () => {
    const districts: { municipalities?: { value: { code: string; note?: string }[] | null } }[] =
      read("data/normalized/kokkai/shugiin/districts.json");
    const named = districts
      .flatMap((d) => d.municipalities?.value ?? [])
      .flatMap((m) =>
        splitTopLevel(m.note ?? "")
          .filter((t) => /管内(（|$)/.test(t))
          .map((t): [string, string] => [m.code, parseOfficeText(t).name]),
      )
      .filter(([, name]) => name !== "本庁");
    expect(named.length).toBeGreaterThan(100);
    for (const m of municipalities) {
      const own = named.filter(([code]) => code === m.code).map(([, name]) => name);
      expect(own.length, m.name).toBeGreaterThan(0);
      const listed = new Set(
        [
          ...m.offices.map((o) => o.lawName ?? o.name),
          ...(m.unlisted ?? []).map((u) => u.name),
        ].map((n) => parseOfficeText(`${n}管内`).name),
      );
      expect(
        own.filter((n) => !listed.has(n)),
        m.name,
      ).toEqual([]);
    }
  });

  it("全域に支所の受け持ちがある区のほかは、国勢調査の町名もある", () => {
    const census = new Set(
      EstatTownsFile.parse(read(ESTAT_TOWNS_FILE)).municipalities.map((m) => m.code),
    );
    for (const m of municipalities) if (!m.coversAll) expect(census.has(m.code), m.name).toBe(true);
  });
});
