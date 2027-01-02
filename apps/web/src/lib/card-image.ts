/**
 * 図・表ごとの共有用の画像（決定事項82）の部品。
 *
 * - 画像だけが広まっても、何の数で、どこの資料によるのかが分かるように、題名・期間・断り・出典・ページの URL を入れる
 * - 数・並び・色はページと同じにする。増減や順位は書かない
 * - 幅は 1200px、高さは中身に合わせる（スマホで1枚の画像として開いて読む大きさ）
 */
import type { Chamber, ColorToken } from "@gikai-lens/schema";
import { siteConfig } from "../../../../gikai-lens.config.ts";
import { isSample, resolveSource } from "./data.ts";
import { LABEL_NOTES } from "./elections.ts";
import { formatDate, formatNumber } from "./format.ts";
import { PALETTE } from "./palette.ts";

export type Child = El | string | null | false | undefined;
export interface El {
  type: string;
  props: Record<string, unknown> & { children?: Child | Child[] };
}

export const W = 1200;
export const PAD = 64;
/** 図と表の幅 */
export const INNER = W - PAD * 2;
export const C = {
  text: "#1e293b",
  sub: "#5d6b80",
  border: "#dfe5ec",
  accent: "#6fae97",
  line: "#3f7f68",
};

export const h = (style: Record<string, unknown>, ...children: Child[]): El => {
  const kids = children.filter((c) => c !== null && c !== false && c !== undefined);
  return {
    type: "div",
    props: {
      style: { display: "flex", ...style },
      ...(kids.length > 0 ? { children: kids.length === 1 ? kids[0] : kids } : {}),
    },
  };
};
export const column = (gap: number, ...children: Child[]) =>
  h({ flexDirection: "column", gap }, ...children);

/** 文字のない図（文字は、読み込んだフォントで書くため、上に div で重ねる） */
export function drawing(content: string, width: number, height: number, shown = width): El {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${content}</svg>`;
  return {
    type: "img",
    props: {
      src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
      width: shown,
      height: Math.round((shown * height) / width),
      style: {},
    },
  };
}

export const swatch = (token: ColorToken, size = 26) =>
  h({
    width: size,
    height: size,
    flexShrink: 0,
    borderRadius: 6,
    background: PALETTE[token].fill,
    border: `2px solid ${PALETTE[token].line}`,
  });

export interface Frame {
  title: string;
  lead: string;
  body: Child[];
  notes: (string | null | false | undefined)[];
  source: string;
  path: string;
}

export function frame(f: Frame): El {
  return h(
    {
      width: W,
      flexDirection: "column",
      gap: 28,
      padding: `52px ${PAD}px 44px`,
      background: "#fff",
      fontFamily: "@body",
      color: C.text,
    },
    h(
      { width: INNER, alignItems: "center", justifyContent: "space-between" },
      h({ fontFamily: "@logo", fontSize: 34, fontWeight: 700 }, siteConfig.logoText),
      isSample &&
        h(
          {
            padding: "4px 18px",
            borderRadius: 999,
            border: "2px solid #f0dfb0",
            background: "#fff6df",
            color: "#5c4a14",
            fontSize: 26,
            fontWeight: 700,
          },
          "サンプルデータ（架空）",
        ),
    ),
    column(
      6,
      h({ width: INNER, fontSize: 52, fontWeight: 700, lineHeight: 1.3 }, f.title),
      h({ width: INNER, fontSize: 30, color: C.sub, lineHeight: 1.4 }, f.lead),
    ),
    ...f.body,
    h(
      {
        width: INNER,
        flexDirection: "column",
        gap: 6,
        paddingTop: 22,
        borderTop: `2px solid ${C.border}`,
        fontSize: 28,
        lineHeight: 1.5,
        color: C.sub,
      },
      ...f.notes.filter((n): n is string => Boolean(n)).map((n) => h({ width: INNER }, n)),
      h({ width: INNER }, f.source),
      h(
        { color: C.line, fontWeight: 700 },
        new URL(f.path, siteConfig.siteUrl).href.replace(/^https?:\/\//, ""),
      ),
    ),
  );
}

/** 党派の色と名前の見本。人数があれば添える */
export const legend = (items: { name: string; color: ColorToken; n?: number }[]) =>
  h(
    { width: INNER, flexWrap: "wrap", gap: "12px 30px" },
    ...items.map((p) =>
      h(
        { alignItems: "center", gap: 12, fontSize: 30, lineHeight: 1.3 },
        swatch(p.color),
        p.name,
        p.n !== undefined && h({ fontWeight: 700 }, `${formatNumber(p.n)}`),
      ),
    ),
  );

export interface Cell {
  text: string;
  sub?: string | undefined;
  bold?: boolean;
  /** 棒の長さ（0〜1） */
  bar?: number;
}
/** 表。1列目は左寄せ、ほかは右寄せで、列の幅はそろえる */
export function table(o: {
  first: number;
  head: Cell[];
  rows: { label: Cell; color?: ColorToken; cells: Cell[]; total?: boolean }[];
}): El {
  const n = o.head.length - 1;
  const w = (INNER - o.first) / n;
  const cell = (c: Cell, size: number) =>
    h(
      {
        width: w,
        flexDirection: "column",
        alignItems: "flex-end",
        justifyContent: "center",
        lineHeight: 1.25,
      },
      h({ fontSize: size, fontWeight: c.bold ? 700 : 400 }, c.text),
      c.sub !== undefined && h({ fontSize: 24, color: C.sub }, c.sub),
      c.bar !== undefined &&
        h({
          width: Math.max(2, c.bar * (w - 40)),
          height: 10,
          marginTop: 6,
          borderRadius: 3,
          background: C.accent,
        }),
    );
  return h(
    { flexDirection: "column", width: INNER },
    h(
      { padding: "0 0 12px", borderBottom: `3px solid ${C.border}`, color: C.sub },
      h({ width: o.first, alignItems: "flex-end", fontSize: 26 }, o.head[0]?.text ?? ""),
      ...o.head.slice(1).map((c) => cell(c, n > 6 ? 24 : 26)),
    ),
    ...o.rows.map((r) =>
      h(
        {
          alignItems: "center",
          padding: "11px 0",
          ...(r.total ? {} : { borderBottom: `1px solid ${C.border}` }),
        },
        h(
          { width: o.first, alignItems: "center", gap: 14, paddingRight: 12 },
          r.color && swatch(r.color),
          h(
            {
              flexDirection: "column",
              flexShrink: 1,
              fontSize: 28,
              fontWeight: r.total ? 700 : 400,
              lineHeight: 1.25,
            },
            r.label.text,
            r.label.sub !== undefined && h({ fontSize: 24, color: C.sub }, r.label.sub),
          ),
        ),
        ...r.cells.map((c) => cell(r.total ? { ...c, bold: true } : c, 30)),
      ),
    ),
  );
}

export const year = (iso: string) => iso.slice(0, 4);

/** 加工したことも書く（PDL1.0。docs/data-sources.md の「出典の示し方」） */
export const MADE = "この情報をもとに議会レンズが整形・抽出して作成";

/** 出典の行。資料が1つなら名前と取得日、いくつもあれば件数（資料ごとの名前と取得日はリンク先で読める） */
export function sourceLine(ids: readonly string[]): string {
  const sources = [...new Set(ids)].map(resolveSource);
  const [only] = sources;
  if (only && sources.length === 1)
    return `出典：${only.publisher}「${only.title}」（${formatDate(only.retrievedAt)}取得）。${MADE}`;
  return `出典：${[...new Set(sources.map((s) => s.publisher))].join("・")}の資料${sources.length}件（それぞれの名前と取得日は、下のページにあります）。${MADE}`;
}

/** 参議院の当選者の数に付ける断り（ページの「この結果の見方」と同じ文） */
export const halfNote = (chamber: Chamber): string | null =>
  chamber.slug === "sangiin"
    ? "参議院は3年ごとに定数の半数を選びます。ここでの人数は各回の当選者の数で、参議院全体の議席の構成ではありません。"
    : null;

/** 画像に出る党派の名前のうち、資料の区分の名前（無所属・諸派など）の説明。ページの「この結果の見方」と同じ文 */
export const labelNotes = (names: readonly string[]): string | null =>
  Object.entries(LABEL_NOTES)
    .filter(([label]) => names.includes(label))
    .map(([label, { text }]) => `${label}：${text}`)
    .join("") || null;

export interface SectionImage {
  file: string;
  element: El;
}
