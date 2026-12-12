/**
 * 人の名前を比べるための小さな道具（届出の名前・会議録の発言者名・サイトの氏名などを突き合わせるとき）。
 */

/** 異体字セレクタ（字形の指定。U+FE00–FE0F と U+E0100–E01EF） */
const VARIATION = /[︀-️]|\uDB40[\uDD00-\uDDEF]/g;

/**
 * 名前を比べるときだけ同じ字とみる字体（旧字体・異体字）。資料によって字体が違うことがある
 * （例：岩﨑と岩崎、國重と国重、濵地と浜地）。記録する名前は資料の表記のまま
 */
export const VARIANTS: Record<string, string> = {
  﨑: "崎", // 﨑
  嵜: "崎",
  國: "国",
  濵: "浜",
  濱: "浜",
  髙: "高",
  邊: "辺",
  邉: "辺",
  齋: "斎",
  齊: "斉",
  澤: "沢",
  嶋: "島",
  嶌: "島",
  廣: "広",
  櫻: "桜",
  眞: "真",
  惠: "恵",
  德: "徳",
  冨: "富",
  黑: "黒",
  龍: "竜",
  瀧: "滝",
  實: "実",
  榮: "栄",
  藏: "蔵",
  塚: "塚", // 塚
  "\u{20BB7}": "吉", // 𠮷
};

/** 異体字セレクタを除く（記録する名前にも使う） */
export const withoutVariationSelectors = (s: string) => s.replace(VARIATION, "");

/** 比べるための形：異体字セレクタと空白を除き、互換漢字（U+F900 など）を正規化（NFC）し、字体をそろえる */
export function comparableName(s: string): string {
  return [
    ...withoutVariationSelectors(s)
      .normalize("NFC")
      .replace(/[\s　]/g, ""),
  ]
    .map((c) => VARIANTS[c] ?? c)
    .join("");
}

/**
 * かな（ひらがな・カタカナ）の1字か。「三ッ林」「霞ヶ関」の「ッ」「ヶ」のような、
 * 漢字の名前の中に書く小さいカタカナは、かなとみない
 */
export function isKanaChar(c: string): boolean {
  return /^[ぁ-ゟ゠-ヿ]$/.test(c) && !/^[ッヵヶ]$/.test(c);
}

/** カタカナをひらがなにする */
export const toHiragana = (s: string) =>
  s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
