import { describe, expect, it } from "vitest";
import { EMPTY_CONDITIONS } from "../src/lib/custom-lens.ts";
import { conditionLines } from "../src/lib/custom-lens-image.ts";
import { sourceLines, wrapText } from "../src/lib/image-text.ts";

describe("画像に入れる、選んだ条件の行", () => {
  const labelOf = (key: string, value: string) =>
    key === "decade" ? `${value}代` : key === "faction" ? `${value.toUpperCase()}会` : value;

  it("条件がなければ「条件なし（議員全員）」", () => {
    expect(conditionLines(EMPTY_CONDITIONS, labelOf)).toEqual(["条件なし（議員全員）"]);
  });

  it("項目の順（会派・年代・当選回数…）に、値を「、」でつなぐ（名前の中の「・」と見分けるため）", () => {
    const c = { ...EMPTY_CONDITIONS, decade: [40, 50], faction: ["a", "b"] };
    expect(conditionLines(c, labelOf)).toEqual(["会派：A会、B会", "年代：40代、50代"]);
  });
});

describe("画像に入れる出典の行", () => {
  it("発行者ごとに取得日の幅を付け、院のウェブサイトは整理・整形したことを書く", () => {
    expect(
      sourceLines([
        { publisher: "衆議院", retrievedAt: "2026-12-13" },
        { publisher: "衆議院", retrievedAt: "2026-12-07" },
        { publisher: "総務省", retrievedAt: "2026-12-01" },
      ]),
    ).toEqual([
      "出典：衆議院のウェブサイト（取得日 2026年12月7日〜2026年12月13日）",
      "出典：総務省（取得日 2026年12月1日）",
      "衆議院のウェブサイトの情報をもとに、議会レンズが整理・整形しています。",
    ]);
  });

  it("参議院は「参議院ホームページ」と書く", () => {
    expect(sourceLines([{ publisher: "参議院ホームページ", retrievedAt: "2026-12-09" }])).toEqual([
      "出典：参議院ホームページ（取得日 2026年12月9日）",
      "参議院ホームページの情報をもとに、議会レンズが整理・整形しています。",
    ]);
  });

  it("院のウェブサイトがなければ、整理・整形の行は入れない", () => {
    expect(sourceLines([{ publisher: "架空の発行者", retrievedAt: "2026-01-02" }])).toEqual([
      "出典：架空の発行者（取得日 2026年1月2日）",
    ]);
  });
});

describe("文の折り返し", () => {
  const measure = (s: string) => [...s].length * 10;

  it("幅に収まるように字ごとに折る", () => {
    expect(wrapText("あいうえおかきくけこ", 40, measure)).toEqual(["あいうえ", "おかきく", "けこ"]);
  });

  it("句読点・閉じ括弧は行の頭に来ないよう、前の行に残す", () => {
    expect(wrapText("あいうえ、おか", 40, measure)).toEqual(["あいうえ、", "おか"]);
    expect(wrapText("（あいう）え", 40, measure)).toEqual(["（あいう）", "え"]);
  });

  it("行の後ろ半分に「・」があれば、その後ろで折る（語の途中で折らない）", () => {
    expect(wrapText("あいう・えおか", 50, measure)).toEqual(["あいう・", "えおか"]);
    expect(wrapText("あいうえ・おかきく", 50, measure)).toEqual(["あいうえ・", "おかきく"]);
    // 前半にしかなければ、字ごとに折る
    expect(wrapText("あ・いうえおか", 50, measure)).toEqual(["あ・いうえ", "おか"]);
  });

  it("URL は「&」「,」の後ろで折る", () => {
    expect(wrapText("?a=1,2&b=3", 60, measure)).toEqual(["?a=1,", "2&b=3"]);
  });

  it("空の文は行なし", () => {
    expect(wrapText("", 40, measure)).toEqual([]);
  });
});
