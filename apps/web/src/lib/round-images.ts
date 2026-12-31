/** 1回分の選挙の結果のページの、図・表ごとの共有用の画像（決定事項82） */
import type { Chamber, Election } from "@gikai-lens/schema";
import {
  C,
  type Cell,
  type Child,
  drawing,
  type Frame,
  frame,
  h,
  halfNote,
  INNER,
  labelNotes,
  legend,
  type SectionImage,
  sourceLine,
  table,
} from "./card-image.ts";
import { ds, get, resolveSource } from "./data.ts";
import { electionView, kindsOf, resultsOf } from "./elections.ts";
import { formatDate, formatNumber, formatPercent, NO_DATA } from "./format.ts";
import { labelColor, PALETTE } from "./palette.ts";
import { preliminaryNote } from "./preliminary.ts";
import { roundShares } from "./section-share.ts";
import { formatTurnout, turnoutKindLabel, turnoutOf } from "./turnout.ts";

const votes = (n: number) => new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 3 }).format(n);

const ORDER = "党派は、当選者の多い順です（同じ数の党派の並びに、意味はありません）。";

/** 数を大きく並べた行（女性・新人・前職・元職など） */
const facts = (items: [label: string, value: string, sub?: string][]) =>
  h(
    { gap: 20, width: INNER },
    ...items.map(([label, value, sub]) =>
      h(
        {
          flex: 1,
          flexDirection: "column",
          padding: "16px 22px",
          borderRadius: 16,
          background: "#f5f7fa",
          lineHeight: 1.35,
        },
        h({ fontSize: 26, color: C.sub }, label),
        h(
          { alignItems: "baseline", gap: 8 },
          h({ fontSize: 38, fontWeight: 700 }, value),
          sub !== undefined && h({ fontSize: 26, color: C.sub }, sub),
        ),
      ),
    ),
  );

export function roundSectionImages(chamber: Chamber, election: Election): SectionImage[] {
  const shares = roundShares(chamber, election);
  const view = electionView(chamber, election);
  const kinds = kindsOf(chamber);
  const results = resultsOf(election);
  const seatSources = [...new Set(results.map((r) => r.elected.sourceId))];
  const voteSources = kinds.flatMap(
    (k) => results.find((r) => r.kind === k.kind)?.votes.sourceId ?? [],
  );
  const preliminary = preliminaryNote("当選者数", seatSources.map(resolveSource));
  const total = view.total.total;
  const pct = (n: number) => formatPercent(total > 0 ? (n / total) * 100 : null);
  const date = `${formatDate(election.date)}執行`;
  const seated = view.rows.flatMap((r) => {
    const n = r.elected?.total ?? 0;
    return n > 0 ? [{ name: r.party, n, color: r.colorToken }] : [];
  });
  const byKind = kinds
    .map((k) => `${k.label}${formatNumber(view.byKind.get(k.kind) ?? 0)}`)
    .join("・");
  const images: SectionImage[] = [];
  const add = (share: { image: string; path: string }, f: Omit<Frame, "path" | "title">) =>
    images.push({
      file: share.image.slice(1),
      element: frame({ ...f, title: election.name, path: share.path }),
    });

  // 党派別の当選者数（1本の帯）
  {
    const HEIGHT = 128;
    let x = 0;
    const segments = seated.map((s) => {
      const w = (s.n / total) * INNER;
      const seg = { ...s, x, w };
      x += w;
      return seg;
    });
    add(shares.chart, {
      lead: `${date}・当選者${formatNumber(total)}人（${byKind}）`,
      body: [
        h(
          { position: "relative", width: INNER, height: HEIGHT },
          drawing(
            segments
              .map(
                (s) =>
                  `<rect x="${s.x + 1}" y="1" width="${Math.max(1, s.w - 2)}" height="${HEIGHT - 2}" fill="${PALETTE[s.color].fill}" stroke="${PALETTE[s.color].line}" stroke-width="1.5"/>`,
              )
              .join(""),
            INNER,
            HEIGHT,
          ),
          ...segments.map((s): Child => {
            const size = 26;
            const named = s.name.length * size + 16 <= s.w;
            if (!named && s.w < 52) return null;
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
                lineHeight: 1.25,
              },
              named && h({ fontSize: size }, s.name),
              h({ fontSize: 36, fontWeight: 700 }, formatNumber(s.n)),
            );
          }),
        ),
        legend(seated),
        facts([
          ["女性", `${formatNumber(view.total.female)}人`, pct(view.total.female)],
          ["新人", `${formatNumber(view.total.new)}人`],
          ["前職", `${formatNumber(view.total.incumbent)}人`],
          ["元職", `${formatNumber(view.total.former)}人`],
        ]),
      ],
      notes: [
        halfNote(chamber),
        preliminary,
        "帯の長さは、1人あたり同じです。党派は、当選者の多い順に左から並べています。左右の位置や色に政治的な意味はありません。",
        labelNotes(seated.map((p) => p.name)),
      ],
      source: sourceLine(seatSources),
    });
  }

  // 当選人数の表
  const concurrent = view.rows.flatMap((r) =>
    kinds.flatMap((k) => {
      const n = r.byKind[k.kind]?.elected.value?.concurrentByElection?.total.total ?? 0;
      return n > 0 ? [`${r.party}（${k.label}）${n}人`] : [];
    }),
  );
  const numbers = (c: {
    total: number;
    female: number;
    new: number;
    incumbent: number;
    former: number;
  }) => [c.total, c.female, c.new, c.incumbent, c.former].map((n) => ({ text: formatNumber(n) }));
  add(shares.seats, {
    lead: `${date}・党派別の当選者数（区分・男女・新前元）`,
    body: [
      table({
        first: 300,
        head: [
          { text: "党派" },
          ...[...kinds.map((k) => k.label), "計", "うち女性", "新人", "前職", "元職"].map(
            (text) => ({
              text,
              bold: true,
            }),
          ),
        ],
        rows: [
          ...view.rows.flatMap((r) =>
            r.elected && r.elected.total > 0
              ? [
                  {
                    label: { text: r.party },
                    color: r.colorToken,
                    cells: [
                      ...kinds.map((k): Cell => {
                        const v = r.byKind[k.kind];
                        const n = v?.elected.value?.total.total;
                        return { text: !v ? "—" : n === undefined ? NO_DATA : formatNumber(n) };
                      }),
                      ...numbers(r.elected).map((c, i) => (i === 0 ? { ...c, bold: true } : c)),
                    ],
                  },
                ]
              : [],
          ),
          {
            label: { text: "計" },
            total: true,
            cells: [
              ...kinds.map((k) => ({ text: formatNumber(view.byKind.get(k.kind) ?? 0) })),
              ...numbers(view.total),
            ],
          },
        ],
      }),
    ],
    notes: [
      halfNote(chamber),
      preliminary,
      "当選者のいた党派だけを載せています。ほかの党派は、下のページの表にあります。「—」は、その区分の資料にその名前がないことを表します。",
      ORDER,
      labelNotes(seated.map((p) => p.name)),
      concurrent.length > 0 &&
        `このほか、同時に行われた補欠選挙で${concurrent.join("、")}が当選しました（表の人数には含めていません）。`,
    ],
    source: sourceLine(seatSources),
  });

  // 得票数
  add(shares.votes, {
    lead: `${date}・党派別の得票数`,
    body: [
      table({
        first: 480,
        head: [{ text: "党派" }, ...kinds.map((k) => ({ text: k.label, bold: true }))],
        rows: [
          ...view.rows.map((r) => ({
            label: { text: r.party },
            color: r.colorToken,
            cells: kinds.map((k): Cell => {
              const v = r.byKind[k.kind];
              return { text: !v ? "—" : v.votes.value === null ? NO_DATA : votes(v.votes.value) };
            }),
          })),
          {
            label: { text: "計" },
            total: true,
            cells: kinds.map((k) => {
              const v = view.votesByKind.get(k.kind);
              return { text: v === undefined ? NO_DATA : votes(v) };
            }),
          },
        ],
      }),
    ],
    notes: [
      preliminaryNote("得票数", voteSources.map(resolveSource)),
      "「—」は、その区分の資料にその名前がないことを表します。",
      `${ORDER}得票数の順ではありません。`,
      labelNotes(view.rows.map((r) => r.party)),
      results.some((r) => r.votes.value !== null && !Number.isInteger(r.votes.value)) &&
        "小数点以下の数は、どの候補者の票か決められない票を、得票数に応じて分けたことによるものです。",
    ],
    source: sourceLine(voteSources),
  });

  // 投票率（全国と都道府県。並びは都道府県コードの順だけ）
  const turnout = turnoutOf(election);
  if (turnout && shares.turnout) {
    const names = new Map(ds.prefectures.map((p) => [p.code, p.name]));
    const COLUMNS = 4;
    const per = Math.ceil(turnout.prefectures.length / COLUMNS);
    add(shares.turnout, {
      lead: `${date}・投票率（${turnoutKindLabel(turnout)}）`,
      body: [
        facts([
          ["全国の投票率", formatTurnout(turnout.national)],
          ["投票者数", `${formatNumber(turnout.national.voters)}人`],
          ["当日の有権者数", `${formatNumber(turnout.national.electors)}人`],
        ]),
        h(
          { width: INNER, justifyContent: "space-between" },
          ...Array.from({ length: COLUMNS }, (_, i) =>
            h(
              { flexDirection: "column", width: 242 },
              ...turnout.prefectures.slice(i * per, (i + 1) * per).map((p) =>
                h(
                  {
                    justifyContent: "space-between",
                    padding: "9px 0",
                    borderBottom: `1px solid ${C.border}`,
                    fontSize: 27,
                    lineHeight: 1.3,
                  },
                  h({}, get(names, p.prefCode)),
                  h({ fontWeight: 700 }, formatTurnout(p.counts)),
                ),
              ),
            ),
          ),
        ),
      ],
      notes: [
        preliminaryNote("有権者数と投票者数", [resolveSource(turnout.sourceId)]),
        "投票者数÷当日の有権者数です。在外投票を含みます。都道府県は、都道府県コードの順です。",
      ],
      source: sourceLine([turnout.sourceId]),
    });
  }
  return images;
}
