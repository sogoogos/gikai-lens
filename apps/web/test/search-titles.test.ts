import { describe, expect, it } from "vitest";
import {
  NAME_VARIANTS,
  normalizeSearchKey,
  rankSearchEntries,
  type SearchEntry,
  toSearchEntry,
} from "../src/lib/search-titles.ts";

// 架空の議員と、選挙区・会派の題名の索引
const entries: SearchEntry[] = [
  toSearchEntry("/kokkai/shugiin/members/m463-x/", {
    title: "見本 花子（みほん はなこ）衆議院議員",
    sub: "衆議院議員（甲会派、架空県第2区、当選1回）",
    keys: ["見本 花子", "みほん はなこ"],
  }),
  toSearchEntry("/kokkai/shugiin/members/m15-x/", {
    title: "架空 一郎（かくう いちろう）衆議院議員",
    sub: "衆議院議員（甲会派、岡山県第1区、当選3回）",
    keys: ["架空 一郎", "かくう いちろう"],
  }),
  toSearchEntry("/kokkai/shugiin/members/m59-x/", {
    title: "試作 次郎（しさく じろう）衆議院議員",
    sub: "衆議院議員（乙会派、東京都ブロック、当選1回）",
    keys: ["試作 次郎", "しさく じろう"],
  }),
  ...[
    "岡山県第1区",
    "岡山県第2区",
    "東京都第1区",
    "東京都第10区",
    "東京都第2区",
    "東京都ブロック",
  ].map((name, i) =>
    toSearchEntry(`/kokkai/shugiin/districts/d${i}/`, {
      title: name,
      sub: "衆議院・小選挙区",
      keys: [name],
    }),
  ),
  toSearchEntry("/kokkai/shugiin/factions/a/", {
    title: "甲会派・無所属の会",
    sub: "衆議院の会派・所属議員 3人",
    keys: ["甲会派・無所属の会", "甲会派"],
  }),
];
const titles = (q: string) => rankSearchEntries(entries, q).map((e) => e.title);

describe("検索の題名の索引", () => {
  it("比べる形：全角・半角、空白と「・」、カタカナ、都道府県の「県・都・府」、数字の前の「第」をそろえる", () => {
    for (const q of ["岡山県第1区", "岡山1区", "岡山 1区", "岡山県１区", "岡山県 第1区"])
      expect(normalizeSearchKey(q)).toBe("岡山1区");
    expect(normalizeSearchKey("東京都第1区")).toBe(normalizeSearchKey("東京1区"));
    expect(normalizeSearchKey("京都府第1区")).toBe("京都1区");
    expect(normalizeSearchKey("北海道第1区")).toBe("北海道1区");
    expect(normalizeSearchKey("カクウ イチロウ")).toBe("かくういちろう");
    expect(normalizeSearchKey("鳥取県・島根県選挙区")).toBe("鳥取島根選挙区");
  });

  it("選挙区名がそのまま合う区を先頭に出す（「N区」「県・都」の省略も受ける）", () => {
    for (const q of ["岡山1区", "岡山県第1区", "岡山 1区"])
      expect(titles(q)[0]).toBe("岡山県第1区");
    expect(titles("東京1区")).toEqual(["東京都第1区"]);
    // 語で始まるものは、数字を数として並べる（第2区は第10区より前）
    expect(titles("東京").filter((t) => t.includes("区"))).toEqual([
      "東京都第1区",
      "東京都第2区",
      "東京都第10区",
    ]);
    expect(titles("東京")).toContain("東京都ブロック");
  });

  it("読みがそのまま合う・読みで始まる議員を先に出し、読みの途中だけが合う議員は出さない", () => {
    expect(titles("かくう")).toEqual(["架空 一郎（かくう いちろう）衆議院議員"]);
    expect(titles("カクウ イチロウ")).toEqual(["架空 一郎（かくう いちろう）衆議院議員"]);
    // 「くう」は読みの途中だけが合う（Pagefind の結果に任せる）
    expect(titles("くう")).toEqual([]);
    expect(titles("見本")).toEqual(["見本 花子（みほん はなこ）衆議院議員"]);
  });

  it("そのまま合うものを、語で始まるものより先にする。会派の略称でも探せる", () => {
    expect(titles("甲会派")).toEqual(["甲会派・無所属の会"]);
    const both = rankSearchEntries(
      [
        toSearchEntry("/a/", {
          title: "架空委員会の小委員会",
          sub: "",
          keys: ["架空委員会の小委員会"],
        }),
        toSearchEntry("/b/", { title: "架空委員会", sub: "", keys: ["架空委員会"] }),
      ],
      "架空委員会",
    );
    expect(both.map((e) => e.url)).toEqual(["/b/", "/a/"]);
  });

  it("空の検索語・空の語は何も返さない。語は重ねない", () => {
    expect(rankSearchEntries(entries, "  ")).toEqual([]);
    expect(
      toSearchEntry("/x/", { title: "x", sub: "", keys: ["架空", "架 空", " "] }).keys,
    ).toEqual(["架空"]);
  });
});

describe("検索の題名の索引：字体・漢数字・読みの順", () => {
  it("氏名の字体（髙・﨑・濵・澤など）をそろえて比べる。表は取り込みの突き合わせと同じ", async () => {
    expect(normalizeSearchKey("髙橋 一郎")).toBe(normalizeSearchKey("高橋一郎"));
    expect(normalizeSearchKey("岩\uFA11 花子")).toBe("岩崎花子");
    expect(normalizeSearchKey("濵田")).toBe("浜田");
    expect(normalizeSearchKey("葛\u{E0100}城")).toBe("葛城");
    const { VARIANTS } = await import("../../../packages/pipeline/src/util/japanese-name.ts");
    expect(NAME_VARIANTS).toEqual(VARIANTS);
  });

  it("区の前の漢数字を数字にする（「岡山一区」「東京都第二十五区」）", () => {
    expect(normalizeSearchKey("岡山一区")).toBe("岡山1区");
    expect(normalizeSearchKey("東京都第二十五区")).toBe("東京25区");
    expect(normalizeSearchKey("東京十区")).toBe("東京10区");
    expect(normalizeSearchKey("北海道十二区")).toBe("北海道12区");
    // 区の前でなければそのまま（氏名の「一郎」など）
    expect(normalizeSearchKey("架空 一郎")).toBe("架空一郎");
  });

  it("同じ順位の中の議員は、議員の一覧と同じ読みの順（姓と名のあいだの空白も効く）", () => {
    const m = (url: string, name: string, kana: string) =>
      toSearchEntry(url, { title: name, sub: "", keys: [name, kana], sort: kana });
    const ranked = rankSearchEntries(
      [
        m("/a/", "山田 一郎", "やまだ いちろう"),
        m("/b/", "山 花子", "やま はなこ"),
        m("/c/", "八巻 次郎", "やまき じろう"),
      ],
      "やま",
    );
    expect(ranked.map((e) => e.url)).toEqual(["/b/", "/c/", "/a/"]);
  });
});
