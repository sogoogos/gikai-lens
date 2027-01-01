/** 選挙の結果のページ（回をまとめた一覧）の、図・表ごとの共有用の画像（決定事項82） */
import { compareKana, turnoutRate } from "@gikai-lens/core";
import type { Chamber } from "@gikai-lens/schema";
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
  year,
} from "./card-image.ts";
import { resolveSource } from "./data.ts";
import { ringSeats } from "./election-seats.ts";
import {
  colorsFor,
  electionsOf,
  electionView,
  electsHalves,
  hasTimeline,
  kindsOf,
  partiesAcross,
  pastRoundsOf,
  resultsOf,
  ringsOf,
  shortName,
  type TimelineGroup,
  timelineRounds,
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
  const colors = colorsFor(chamber);
  const past = hasTimeline(chamber) ? pastRoundsOf(chamber) : null;
  const images: SectionImage[] = [];
  const add = (share: { image: string; path: string }, f: Omit<Frame, "path">) =>
    images.push({ file: share.image.slice(1), element: frame({ ...f, path: share.path }) });

  // 回ごとの議席図。半数ずつ選ぶ院は、外側の輪にその回、内側の輪に前の回の当選者を置く（決定事項87）
  const halves = electsHalves(chamber);
  for (const [i, r] of timelineRounds(chamber).entries()) {
    const share = shares.rounds[i];
    if (!share) throw new Error(`${r.name}: 共有がない`);
    const legendOf = (g: TimelineGroup) =>
      legend(g.parties.map((p) => ({ name: p.party, n: p.n, color: p.color })));
    const names = r.groups.flatMap((g: TimelineGroup) => g.parties.map((p) => p.party));
    const sourceIds = r.groups.flatMap((g: TimelineGroup) => g.sourceId ?? []);
    add(share, {
      title: r.name,
      lead: halves
        ? `${formatDate(r.date)}執行・前の回の当選者と合わせた${formatNumber(r.total)}人の党派`
        : `${formatDate(r.date)}執行・当選者${formatNumber(r.total)}人の党派`,
      body: [
        h(
          { width: INNER, justifyContent: "center" },
          drawing(
            ringSeats(ringsOf(r))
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
        ...r.groups.flatMap((g: TimelineGroup, k) => [
          halves &&
            h(
              { fontSize: 30, fontWeight: 700, lineHeight: 1.3 },
              `${k === 0 ? "外側：この回" : "内側：前の回"}（${year(g.date)}年）の当選者${formatNumber(g.total)}人`,
            ),
          legendOf(g),
        ]),
      ],
      notes: [
        sourceIds.length > 0
          ? preliminaryNoteByRound(
              "当選者数",
              r.groups.flatMap((g: TimelineGroup) =>
                g.sourceId
                  ? [
                      {
                        round: /第\d+回/.exec(g.name)?.[0] ?? g.name,
                        source: resolveSource(g.sourceId),
                      },
                    ]
                  : [],
              ),
            )
          : null,
        r.election && labelNotes(names),
        halves &&
          "参議院は3年ごとに半数ずつ選びます。党派は当選したときのもので、そのあとの移動・辞職・補欠選挙などは含みません。",
        "選挙の時点の当選者を、1人1席で表した模式図です。席の位置は実際の座席と違い、左右の位置や色に政治的な意味はありません。",
      ],
      source: sourceLine([...new Set(sourceIds)]),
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
        halfNote(chamber),
        preliminary,
        "棒は、すべての回で1人あたり同じ長さです。党派は、その回の当選者の多い順に左から並べています。",
      ],
      source: sourceLine(seatSources),
    });
  }

  // 党派別の当選者数の表
  // 縦に長くなりすぎないように、当選者のいた党派だけにする（ほかの党派はページの表にある）
  const seated = partiesAcross(views).filter((p) =>
    views.some((v) => (v.rows.find((r) => r.party === p)?.elected?.total ?? 0) > 0),
  );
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
          ...seated.map((p) => ({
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
      halfNote(chamber),
      preliminary,
      "当選者のいた党派だけを載せています。ほかの党派は、下のページの表にあります。「—」は、その回の資料にその名前がないことを表します。",
      `党派は、${views.length}回の当選者の合計が多い順です（同じ数の党派の並びに、意味はありません）。`,
      labelNotes(seated),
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
        `党派は、${past.rounds.length}回の当選者の合計が多い順です（同じ数の党派の並びに、意味はありません）。`,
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
        halfNote(chamber),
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
