/** 公職選挙法の別表と同じ構造の架空の表・郵便番号データの行（テスト用） */
import type { LawNode } from "../../src/sources/egov-law.ts";
import type { JapanPostTown } from "../../src/sources/japanpost.ts";

// 別表と同じ構造の架空の表（都道府県名は実在、市区町村・町名は架空）
export const sentence = (tag: string, text: string): LawNode => ({
  tag,
  children: [{ tag: "Sentence", children: [text] }],
});
export const item = (text: string, ...children: LawNode[]): LawNode => ({
  tag: "Item",
  children: [sentence("ItemSentence", text), ...children],
});
export const sub = (level: number, text: string, ...children: LawNode[]): LawNode => ({
  tag: `Subitem${level}`,
  children: [sentence(`Subitem${level}Sentence`, text), ...children],
});
export const table = (title: string, children: LawNode[]): LawNode => ({
  tag: "AppdxTable",
  children: [{ tag: "AppdxTableTitle", children: [title] }, ...children],
});
export const row = (...cells: string[]): LawNode => ({
  tag: "TableRow",
  children: cells.map((c) => ({ tag: "TableColumn", children: [c] })),
});

export const TABLE1 = table("別表第一", [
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

export const town = (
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
