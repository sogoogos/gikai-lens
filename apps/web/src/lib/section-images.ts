/**
 * 選挙の結果のページの、図・表ごとの共有用の画像（決定事項82）。
 *
 * - 画像だけが広まっても、何の数で、どこの資料によるのかが分かるように、題名・期間・速報の断り・出典（加工したことも）・ページの URL を入れる
 * - ページに畳まずに出している断りは、画像にも入れる
 * - 数・並び・色はページと同じにする。増減や順位は書かない
 * - 幅は 1200px、高さは中身に合わせる（スマホで1枚の画像として開いて読む大きさ）
 */
import { compareKana, turnoutRate } from "@gikai-lens/core";
import type { Chamber, ColorToken } from "@gikai-lens/schema";
import { siteConfig } from "../../../../gikai-lens.config.ts";
import { isSample, resolveSource } from "./data.ts";
import { electionSeats, type SeatBlock } from "./election-seats.ts";
import {
  colorsFor,
  electedBlocks,
  electionsOf,
  electionView,
  hasTimeline,
  kindsOf,
  partiesAcross,
  pastRoundsOf,
  resultsOf,
  shortName,
} from "./elections.ts";
import { formatDate, formatNumber, formatPercent } from "./format.ts";
import { labelColor, PALETTE } from "./palette.ts";
import { preliminaryNoteByRound } from "./preliminary.ts";
import { VIEW } from "./seat-view.ts";
import { electionShares } from "./section-share.ts";
import { STATUS_LABELS, statusShares } from "./status-breakdown.ts";
import { formatTurnout, turnoutKindLabel, turnoutOf } from "./turnout.ts";
import { turnoutLine } from "./turnout-line.ts";
import { votingAgeChange } from "./voting-age.ts";

type Child = El | string | null | false | undefined;
interface El {
  type: string;
  props: Record<string, unknown> & { children?: Child | Child[] };
}

const W = 1200;
const PAD = 64;
/** 図と表の幅 */
const INNER = W - PAD * 2;
const C = {
  text: "#1e293b",
  sub: "#5d6b80",
  border: "#dfe5ec",
  accent: "#6fae97",
  line: "#3f7f68",
};

const h = (style: Record<string, unknown>, ...children: Child[]): El => {
  const kids = children.filter((c) => c !== null && c !== false && c !== undefined);
  return {
    type: "div",
    props: {
      style: { display: "flex", ...style },
      ...(kids.length > 0 ? { children: kids.length === 1 ? kids[0] : kids } : {}),
    },
  };
};
const column = (gap: number, ...children: Child[]) =>
  h({ flexDirection: "column", gap }, ...children);

/** 文字のない図（文字は、読み込んだフォントで書くため、上に div で重ねる） */
function drawing(content: string, width: number, height: number, shown = width): El {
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

const swatch = (token: ColorToken, size = 26) =>
  h({
    width: size,
    height: size,
    flexShrink: 0,
    borderRadius: 6,
    background: PALETTE[token].fill,
    border: `2px solid ${PALETTE[token].line}`,
  });

interface Frame {
  title: string;
  lead: string;
  body: Child[];
  notes: (string | null | false)[];
  source: string;
  path: string;
}

function frame(f: Frame): El {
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
      { alignItems: "center", justifyContent: "space-between" },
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
      // 加工したことも書く（PDL1.0。docs/data-sources.md の「出典の示し方」）
      h({ width: INNER }, `${f.source}。この情報をもとに議会レンズが整形・抽出して作成`),
      h(
        { color: C.line, fontWeight: 700 },
        new URL(f.path, siteConfig.siteUrl).href.replace(/^https?:\/\//, ""),
      ),
    ),
  );
}

/** 党派の色と名前の見本。人数があれば添える */
const legend = (items: { name: string; color: ColorToken; n?: number }[]) =>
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

interface Cell {
  text: string;
  sub?: string | undefined;
  bold?: boolean;
  /** 棒の長さ（0〜1） */
  bar?: number;
}
/** 表。1列目は左寄せ、ほかは右寄せで、列の幅はそろえる */
function table(o: {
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
      ...o.head.slice(1).map((c) => cell(c, 26)),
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

const year = (iso: string) => iso.slice(0, 4);

/** 出典の行。資料が1つなら名前と取得日、いくつもあれば件数（資料ごとの名前と取得日はリンク先で読める） */
function sourceLine(ids: readonly string[]): string {
  const sources = [...new Set(ids)].map(resolveSource);
  const [only] = sources;
  if (only && sources.length === 1)
    return `出典：${only.publisher}「${only.title}」（${formatDate(only.retrievedAt)}取得）`;
  return `出典：${[...new Set(sources.map((s) => s.publisher))].join("・")}の資料${sources.length}件（それぞれの名前と取得日は、下のページにあります）`;
}

export interface SectionImage {
  file: string;
  element: El;
}

export function electionSectionImages(chamber: Chamber): SectionImage[] {
  const shares = electionShares(chamber);
  const elections = electionsOf(chamber);
  const views = elections.map((e) => electionView(chamber, e));
  const seatSource = (i: number) => {
    const e = elections[i];
    return (e && resultsOf(e).find((r) => r.elected.value)?.elected.sourceId) ?? null;
  };
  const seatSources = elections.flatMap((_, i) => seatSource(i) ?? []);
  const kindName =
    ({ general: "総選挙", regular: "通常選挙" } as Record<string, string>)[
      elections.at(-1)?.kind ?? ""
    ] ?? "選挙";
  const [first, last] = [views[0], views.at(-1)];
  if (!first || !last) return [];
  const span = `${shortName(first.election)}（${year(first.election.date)}年）から${shortName(last.election)}（${year(last.election.date)}年）まで`;
  const preliminary = preliminaryNoteByRound(
    "当選者数",
    elections.flatMap((e, i) => {
      const id = seatSource(i);
      return id ? [{ round: shortName(e), source: resolveSource(id) }] : [];
    }),
  );
  const half =
    chamber.slug === "sangiin" &&
    "参議院は3年ごとに定数の半数を選びます。ここでの人数は各回の当選者の数で、参議院全体の議席の構成ではありません。";
  const colors = colorsFor(chamber);
  const past = hasTimeline(chamber) ? pastRoundsOf(chamber) : null;
  const images: SectionImage[] = [];
  const add = (share: { image: string; path: string }, f: Omit<Frame, "path">) =>
    images.push({ file: share.image.slice(1), element: frame({ ...f, path: share.path }) });

  // 回ごとの議席図
  const rounds = [
    ...(past?.rounds ?? []).map((r) => ({
      name: r.name,
      date: r.date,
      total: r.total,
      parties: r.parties.map((p) => ({ name: p.party, n: p.seats, color: p.colorToken })),
      blocks: r.parties.map((p): SeatBlock => [p.seats, p.colorToken]),
      sourceId: past?.sourceId ?? null,
    })),
    ...views.map((v, i) => ({
      name: v.election.name,
      date: v.election.date,
      total: v.total.total,
      parties: v.rows.flatMap((r) => {
        const n = r.elected?.total ?? 0;
        return n > 0 ? [{ name: r.party, n, color: r.colorToken }] : [];
      }),
      blocks: electedBlocks(v),
      sourceId: seatSource(i),
    })),
  ];
  for (const [i, share] of shares.rounds.entries()) {
    const r = rounds[i];
    if (!r) throw new Error(`${share.title}: 回がない`);
    add(share, {
      title: r.name,
      lead: `${formatDate(r.date)}執行・当選者${formatNumber(r.total)}人の党派`,
      body: [
        h(
          { width: INNER, justifyContent: "center" },
          drawing(
            electionSeats(r.blocks)
              .map(
                (s) =>
                  `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="${PALETTE[s.color].fill}" stroke="${PALETTE[s.color].line}" stroke-width="2"/>`,
              )
              .join(""),
            VIEW.width,
            VIEW.height,
            980,
          ),
        ),
        legend(r.parties),
      ],
      notes: [
        r.sourceId
          ? preliminaryNoteByRound("当選者数", [
              { round: /第\d+回/.exec(r.name)?.[0] ?? r.name, source: resolveSource(r.sourceId) },
            ])
          : null,
        "選挙の時点の当選者を、1人1席で表した模式図です。席の位置は実際の座席と違い、左右の位置や色に政治的な意味はありません。",
      ],
      source: sourceLine(r.sourceId ? [r.sourceId] : []),
    });
  }

  // 党派別の当選者数の変遷（積み上げた棒）
  {
    const max = Math.max(...views.map((v) => v.total.total));
    const BAR = 840;
    const HEIGHT = 74;
    const parties = partiesAcross(views).filter((p) => (colors.get(p) ?? "neutral") !== "neutral");
    add(shares.chart, {
      title: `${chamber.name}の党派別の当選者数`,
      lead: `${span}・${views.length}回の${kindName}`,
      body: [
        h(
          { flexDirection: "column", gap: 18 },
          ...views.map((v) => {
            let x = 0;
            const segments = v.rows.flatMap((r) => {
              const n = r.elected?.total ?? 0;
              if (n === 0) return [];
              const w = (n / max) * BAR;
              const seg = { x, w, n, party: r.party, color: r.colorToken };
              x += w;
              return [seg];
            });
            return h(
              { alignItems: "center", gap: 18 },
              h(
                { flexDirection: "column", width: 120, lineHeight: 1.25 },
                h({ fontSize: 28, fontWeight: 700 }, shortName(v.election)),
                h({ fontSize: 24, color: C.sub }, `${year(v.election.date)}年`),
              ),
              h(
                { position: "relative", width: BAR, height: HEIGHT },
                drawing(
                  segments
                    .map(
                      (s) =>
                        `<rect x="${s.x + 1}" y="1" width="${Math.max(1, s.w - 2)}" height="${HEIGHT - 2}" fill="${PALETTE[s.color].fill}" stroke="${PALETTE[s.color].line}" stroke-width="1.5"/>`,
                    )
                    .join(""),
                  BAR,
                  HEIGHT,
                ),
                ...segments.map((s) => {
                  const size = 22;
                  const named = s.party.length * size + 12 <= s.w;
                  if (!named && s.w < 40) return null;
                  return h(
                    {
                      position: "absolute",
                      left: s.x,
                      top: 0,
                      width: s.w,
                      height: HEIGHT,
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      color: labelColor(s.color),
                      lineHeight: 1.2,
                    },
                    named && h({ fontSize: size }, s.party),
                    h({ fontSize: 26, fontWeight: 700 }, formatNumber(s.n)),
                  );
                }),
              ),
              h(
                { fontSize: 30, fontWeight: 700 },
                `${formatNumber(v.total.total)}`,
                h({ fontSize: 24, fontWeight: 400 }, "人"),
              ),
            );
          }),
        ),
        legend([
          ...parties.map((p) => ({ name: p, color: colors.get(p) ?? ("neutral" as const) })),
          { name: "そのほかの党派・無所属・諸派", color: "neutral" as const },
        ]),
      ],
      notes: [
        half,
        preliminary,
        "棒は、すべての回で1人あたり同じ長さです。党派は、その回の当選者の多い順に左から並べています。",
      ],
      source: sourceLine(seatSources),
    });
  }

  // 党派別の当選者数の表
  add(shares.table, {
    title: `${chamber.name}の党派別の当選者数`,
    lead: `${span}・${views.length}回の${kindName}`,
    body: [
      table({
        first: 360,
        head: [
          { text: "党派" },
          ...elections.map((e) => ({ text: shortName(e), sub: `${year(e.date)}年`, bold: true })),
        ],
        rows: [
          ...partiesAcross(views)
            // 縦に長くなりすぎないように、当選者のいた党派だけにする（ほかの党派はページの表にある）
            .filter((p) =>
              views.some((v) => (v.rows.find((r) => r.party === p)?.elected?.total ?? 0) > 0),
            )
            .map((p) => ({
              label: { text: p },
              color: colors.get(p) ?? ("neutral" as const),
              cells: views.map((v): Cell => {
                const row = v.rows.find((r) => r.party === p);
                return {
                  text: !row ? "—" : row.elected ? formatNumber(row.elected.total) : "データなし",
                };
              }),
            })),
          {
            label: { text: "計" },
            total: true,
            cells: views.map((v) => ({ text: formatNumber(v.total.total) })),
          },
        ],
      }),
    ],
    notes: [
      half,
      preliminary,
      "当選者のいた党派だけを載せています。ほかの党派は、下のページの表にあります。「—」は、その回の資料にその名前がないことを表します。",
    ],
    source: sourceLine(seatSources),
  });

  // もっと前の総選挙の表
  if (past && shares.past) {
    const totals = new Map<string, number>();
    for (const p of past.rounds.flatMap((r) => r.parties))
      totals.set(p.party, (totals.get(p.party) ?? 0) + p.seats);
    const parties = [...totals]
      .sort(([a, x], [b, y]) => y - x || compareKana(a, b))
      .map(([p]) => p);
    const of = (r: (typeof past.rounds)[number], p: string) => r.parties.find((x) => x.party === p);
    add(shares.past, {
      title: `${chamber.name}の党派別の当選者数`,
      lead: `${year(past.rounds[0]?.date ?? "")}年から${year(past.rounds.at(-1)?.date ?? "")}年まで・${past.rounds.length}回の総選挙`,
      body: [
        table({
          first: 400,
          head: [
            { text: "党派" },
            ...past.rounds.map((r) => ({
              text: /第\d+回/.exec(r.name)?.[0] ?? r.name,
              sub: `${year(r.date)}年`,
              bold: true,
            })),
          ],
          rows: [
            ...parties.map((p) => ({
              label: { text: p },
              color:
                past.rounds.map((r) => of(r, p)).find((x) => x)?.colorToken ?? ("neutral" as const),
              cells: past.rounds.map((r) => ({
                text: of(r, p) ? formatNumber(of(r, p)?.seats ?? 0) : "—",
              })),
            })),
            {
              label: { text: "計" },
              total: true,
              cells: past.rounds.map((r) => ({ text: formatNumber(r.total) })),
            },
          ],
        }),
      ],
      notes: [
        "「—」は、その回にその名前の当選者がいないことを表します。同じ名前の行でも、同じ団体とは限りません。",
        "第41回からは小選挙区と比例代表による選挙で、それより前とは選び方が違います。",
      ],
      source: sourceLine([past.sourceId]),
    });
  }

  // 新人・前職・元職
  {
    const max = Math.max(1, ...views.map((v) => v.total.total));
    add(shares.status, {
      title: `${chamber.name}の当選者の新人・前職・元職`,
      lead: `${span}・${kindsOf(chamber)
        .map((k) => k.label)
        .join("と")}の合計`,
      body: [
        table({
          first: 200,
          head: [
            { text: "回" },
            ...STATUS_LABELS.map(([, label]) => ({ text: label, bold: true })),
            { text: "当選者", bold: true },
          ],
          rows: views.map((v) => ({
            label: { text: shortName(v.election), sub: `${year(v.election.date)}年` },
            cells: [
              ...statusShares(v.total, `${v.election.name}：`).map((s) => ({
                text: `${formatNumber(s.count)}人`,
                sub: formatPercent(s.percent),
                bar: s.count / max,
              })),
              { text: `${formatNumber(v.total.total)}人` },
            ],
          })),
        }),
      ],
      notes: [
        half,
        preliminary,
        "％は、当選者に占める割合です。棒は、すべて1人あたり同じ長さです。",
      ],
      source: sourceLine(seatSources),
    });
  }

  // 投票率
  const turnouts = elections.map((e) => turnoutOf(e));
  const known = turnouts.filter((t) => t !== null);
  const ageChange = votingAgeChange(elections.filter((_, i) => turnouts[i]));
  if (shares.turnout && known[0]) {
    const H = 520;
    const box = { left: 110, right: INNER - 50, top: 30, bottom: H - 90 };
    const { points, path } = turnoutLine(
      turnouts.map((t) => (t ? turnoutRate(t.national) : null)),
      box,
    );
    const y = (v: number) => box.bottom - ((box.bottom - box.top) * v) / 100;
    const label = (x: number, top: number, style: Record<string, unknown>, ...text: Child[]) =>
      h(
        {
          position: "absolute",
          left: x - 80,
          top,
          width: 160,
          flexDirection: "column",
          alignItems: "center",
          lineHeight: 1.25,
          ...style,
        },
        ...text,
      );
    add(shares.turnout, {
      title: `${chamber.name}の選挙の投票率`,
      lead: `全国・${turnoutKindLabel(known[0])}・${span}`,
      body: [
        h(
          { position: "relative", width: INNER, height: H },
          drawing(
            [0, 50, 100]
              .map(
                (v) =>
                  `<path d="M${box.left - 30} ${y(v)}H${INNER}" stroke="${C.border}" stroke-width="2"/>`,
              )
              .join("") +
              `<path d="${path}" fill="none" stroke="${C.line}" stroke-width="5" stroke-linejoin="round"/>` +
              points
                .map((p) =>
                  p
                    ? `<circle cx="${p.x}" cy="${p.y}" r="10" fill="${C.line}" stroke="#fff" stroke-width="3"/>`
                    : "",
                )
                .join(""),
            INNER,
            H,
          ),
          ...[0, 50, 100].map((v) =>
            h(
              {
                position: "absolute",
                left: 0,
                top: y(v) - 18,
                width: 70,
                justifyContent: "flex-end",
                fontSize: 24,
                color: C.sub,
              },
              `${v}%`,
            ),
          ),
          ...points.map((p, i) => {
            const t = turnouts[i];
            return (
              p &&
              t &&
              label(p.x, p.y - 56, { fontSize: 28, fontWeight: 700 }, formatTurnout(t.national))
            );
          }),
          ...elections.map((e, i) =>
            label(
              elections.length > 1
                ? box.left + ((box.right - box.left) * i) / (elections.length - 1)
                : (box.left + box.right) / 2,
              H - 72,
              { fontSize: 26 },
              h({}, shortName(e)),
              h({ fontSize: 24, color: C.sub }, `${year(e.date)}年`),
            ),
          ),
        ),
      ],
      notes: [
        preliminaryNoteByRound(
          "有権者数と投票者数",
          elections.flatMap((e, i) => {
            const t = turnouts[i];
            return t ? [{ round: shortName(e), source: resolveSource(t.sourceId) }] : [];
          }),
        ),
        "投票者数÷当日の有権者数です。在外投票を含みます。",
        ageChange &&
          `${shortName(ageChange)}から、選挙権の年齢が20歳以上から18歳以上になりました（総務省の資料。名前と取得日は、下のページにあります）。`,
      ],
      source: sourceLine(known.map((t) => t.sourceId)),
    });
  }
  return images;
}
