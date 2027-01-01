import type { WordField } from "@gikai-lens/schema";

/** 会議の分野。色だけで区別しないよう、言葉を押したときと一覧に、名前も書く */
export const FIELD_LABEL: Record<WordField, string> = {
  foreign: "外交・安全保障",
  economy: "経済・エネルギー",
  living: "暮らし・教育・法務",
  land: "国土・災害・農林水産",
  governance: "地方・行政・国会",
};
/**
 * 落ち着いた5色。白い地に字で書いても読める濃さ（コントラスト 4.5:1 以上）で、
 * 色覚の違いがあっても見分けられるように、明るさにも差をつけている（test/words-color.test.ts）
 */
export const FIELD_COLOR: Record<WordField, string> = {
  foreign: "#4d73ac",
  economy: "#906f29",
  living: "#55336b",
  land: "#104d20",
  governance: "#5e5f61",
};
