/**
 * 「国会で出た言葉」の共有用の画像（決定事項78）。ページの図と同じく、淡い面にレンズを置く。
 * 題名とレンズは、LINE が切り取る真ん中の正方形（630px）に収める
 */
import type { PickedWord } from "@gikai-lens/schema";
import { lensCloud } from "./word-cloud.ts";
import { FIELD_COLOR } from "./word-fields.ts";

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
const LENS = 500;
const INK = "#24473c";

export function wordsImage(o: {
  title: string;
  /** レンズの中の言葉 */
  words: readonly PickedWord[];
  logo: string;
}): El {
  const top = [...o.words].sort((a, b) => b.speeches - a.speeches).slice(0, 18);
  const placed = lensCloud(top, { diameter: LENS, min: 21, max: 84, gap: 11 });
  return div(
    {
      position: "relative",
      width: W,
      height: H,
      overflow: "hidden",
      background: "#eaf1ee",
      fontFamily: "@body",
      color: INK,
    },
    [
      div(
        {
          position: "absolute",
          left: (W - LENS) / 2,
          top: 22,
          width: LENS,
          height: LENS,
          borderRadius: LENS,
          background: "#fff",
          boxShadow: "0 0 0 2px #c9dcd4, 0 10px 40px rgba(47,88,74,0.13)",
        },
        placed.map((p) =>
          div(
            {
              position: "absolute",
              left: p.x - LENS / 2,
              top: p.y - p.size / 2,
              width: LENS,
              justifyContent: "center",
              fontSize: p.size,
              lineHeight: 1,
              color: FIELD_COLOR[p.item.field],
            },
            p.item.word,
          ),
        ),
      ),
      div(
        {
          position: "absolute",
          left: 0,
          bottom: 22,
          width: W,
          justifyContent: "center",
          fontSize: 42,
          fontWeight: 700,
          lineHeight: 1.3,
        },
        o.title,
      ),
      div(
        {
          position: "absolute",
          right: 40,
          bottom: 32,
          fontFamily: "@logo",
          fontSize: 32,
          fontWeight: 700,
        },
        o.logo,
      ),
    ],
  );
}
