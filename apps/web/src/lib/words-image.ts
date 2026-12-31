/**
 * 「国会で出た言葉」の共有用の画像（決定事項78）。会議録のように敷き詰めた言葉の上に、レンズを置く。
 * 薄い字は、その年のほかの言葉。題名とレンズは、LINE が切り取る真ん中の正方形（630px）に収める
 */
import type { PickedWord } from "@gikai-lens/schema";
import { backgroundRows, lensCloud } from "./word-cloud.ts";
import { FIELD_COLOR } from "./words.ts";

interface El {
  type: "div";
  props: { style: Record<string, unknown>; children?: string | El[] };
}
const div = (style: Record<string, unknown>, children?: string | El[]): El => ({
  type: "div",
  props: { style: { display: "flex", ...style }, ...(children ? { children } : {}) },
});

const W = 1200;
const H = 630;
const LENS = 492;
const ROW = 42;
const ROW_SIZE = 25;
const GREEN = "#1d4a3d";

export function wordsImage(o: {
  title: string;
  /** レンズの中の言葉（発言の数の多い順） */
  words: readonly PickedWord[];
  /** 後ろに敷く言葉 */
  background: readonly string[];
  logo: string;
}): El {
  const top = [...o.words].sort((a, b) => b.speeches - a.speeches).slice(0, 26);
  // 「ー」は縦書きで向きが変わるが、ここでは1字ずつ積むので、入っている言葉は横書きだけにする
  const placed = lensCloud(top, { diameter: LENS - 16, min: 19, max: 88, gap: 5, flat: /ー/ });
  const left = (W - LENS) / 2;
  const topOf = 16;
  return div(
    {
      position: "relative",
      width: W,
      height: H,
      overflow: "hidden",
      background: GREEN,
      fontFamily: "@body",
    },
    [
      ...backgroundRows(o.background, {
        width: W + 200,
        rows: Math.ceil(H / ROW),
        size: ROW_SIZE,
      }).map((r, i) =>
        div(
          {
            position: "absolute",
            top: i * ROW + 6,
            left: r.offset,
            gap: ROW_SIZE,
            fontSize: ROW_SIZE,
            lineHeight: 1.2,
            whiteSpace: "nowrap",
            color: "rgba(255,255,255,0.17)",
          },
          r.words.map((w) => div({ flexShrink: 0 }, w)),
        ),
      ),
      // 題名の後ろは、言葉の行を隠して読みやすくする
      div({
        position: "absolute",
        left: 0,
        top: 380,
        width: W,
        height: H - 380,
        backgroundImage: `linear-gradient(to bottom, rgba(29,74,61,0), ${GREEN} 62%)`,
      }),
      div(
        {
          position: "absolute",
          left,
          top: topOf,
          // 枠（8px）は、この外側に付く
          width: LENS - 16,
          height: LENS - 16,
          borderRadius: LENS,
          background: "#fff",
          border: "8px solid #8cc7b1",
          boxShadow: "0 14px 44px rgba(0,0,0,0.42)",
        },
        placed.map((p) => {
          const chars = [...p.item.word];
          const long = LENS;
          return div(
            {
              position: "absolute",
              left: p.vertical ? p.x - p.size / 2 : p.x - long / 2,
              top: p.vertical ? p.y - long / 2 : p.y - p.size / 2,
              width: p.vertical ? p.size : long,
              height: p.vertical ? long : p.size,
              flexDirection: p.vertical ? "column" : "row",
              alignItems: "center",
              justifyContent: "center",
              fontSize: p.size,
              lineHeight: 1,
              fontWeight: p.size > 24 ? 700 : 400,
              color: FIELD_COLOR[p.item.field],
            },
            p.vertical ? chars.map((c) => div({}, c)) : p.item.word,
          );
        }),
      ),
      div(
        {
          position: "absolute",
          left: 0,
          bottom: 24,
          width: W,
          justifyContent: "center",
          fontSize: 42,
          fontWeight: 700,
          lineHeight: 1.3,
          color: "#fff",
        },
        o.title,
      ),
      div(
        {
          position: "absolute",
          right: 40,
          bottom: 32,
          fontFamily: "@logo",
          fontSize: 34,
          fontWeight: 700,
          color: "#fff",
        },
        o.logo,
      ),
    ],
  );
}
