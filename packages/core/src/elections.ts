/**
 * 選挙の党派別の結果を、画面で使う形にまとめる（純粋関数）。
 * 党派の名前は資料の表記のまま扱い、改称・合流は結び付けない。
 */
import type { ColorToken, DistrictKind, ElectionPartyResult } from "@gikai-lens/schema";
import { compareKana } from "./dataset-helpers.ts";

/** 候補者の届出の名前・党派に入るはずのない字か（本名の括弧書き・年齢の数字・読めなかった字・外字・制御文字） */
function isUnexpectedCandidateChar(cp: number, kind: "name" | "party"): boolean {
  const digit = (cp >= 0x30 && cp <= 0x39) || (cp >= 0xff10 && cp <= 0xff19);
  // 党派の名前には数字が入りうる（第49回の「ＮＨＫと裁判してる党弁護士法７２条違反で」など）。
  // 党派は党派別の表の名前と照らし合わせるので、年齢の数字が混ざれば、そこで止まる
  if (digit) return kind === "name";
  return (
    cp < 0x20 || // 制御文字
    (cp >= 0x7f && cp <= 0x9f) || // 制御文字
    cp === 0x28 || // (
    cp === 0x29 || // )
    cp === 0xff08 || // （
    cp === 0xff09 || // ）
    cp === 0xfffd || // PDF で Unicode に対応づけられなかった字
    (cp >= 0xe000 && cp <= 0xf8ff) || // 私用領域（外字）
    cp >= 0xf0000 // 補助私用領域
  );
}

/** 名前の中にかっこのある党派（資料の表記のまま。本名の括弧書きが混ざったものと見分けるため、1つずつ登録する） */
const PARTIES_WITH_PARENTHESES: ReadonlySet<string> = new Set([
  "税金とうめい化の党（自分のことしか考えていない国会議員退場の党）",
]);

/**
 * 候補者の届出の名前・党派に、入るはずのない字があれば、その字の一覧（「（」や U+FFFD の形）を返す。
 * 本名の括弧書きは記録しない（docs/plan.md の決定事項16）。本人届出の党派は全体が括弧書き（「（無所属）」）なので、
 * 党派は外側の括弧を除いて調べる。数字は名前だけで止める
 */
export function unexpectedCandidateChars(text: string, kind: "name" | "party"): string[] {
  const body =
    kind !== "party" || PARTIES_WITH_PARENTHESES.has(text)
      ? text.replace(/[（）]/g, (c) => (kind === "party" ? "" : c))
      : text.replace(/^（(.+)）$/, "$1");
  const found = new Set<string>();
  for (const ch of body) {
    const cp = ch.codePointAt(0) as number;
    if (!isUnexpectedCandidateChar(cp, kind)) continue;
    const printable =
      cp >= 0x20 &&
      !(cp >= 0x7f && cp <= 0x9f) &&
      !(cp >= 0xe000 && cp <= 0xf8ff) &&
      cp !== 0xfffd &&
      cp < 0xf0000;
    found.add(printable ? `「${ch}」` : `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`);
  }
  return [...found];
}

/** 政党・政治団体ではない区分（色を割り当てず、灰色で表示する） */
export const NON_PARTY_LABELS: ReadonlySet<string> = new Set(["無所属", "諸派", "政党等所属"]);

const PALETTE: readonly ColorToken[] = [
  "c1",
  "c2",
  "c3",
  "c4",
  "c5",
  "c6",
  "c7",
  "c8",
  "c9",
  "c10",
];

const electedTotal = (r: ElectionPartyResult) => r.elected.value?.total.total ?? 0;

/**
 * 党派の名前ごとの色。同じ名前はどの回でも同じ色にする。
 * 渡した結果すべての当選者数の合計が多い順に c1〜c10 を割り当てる（同数なら名前の字の順）。
 * 11番目以降、当選者のいない党派、政党ではない区分（無所属・諸派など）は neutral。
 * 色は見分けるためのもので、政党のイメージカラーや評価を表さない。
 */
export function partyColors(results: ElectionPartyResult[]): Map<string, ColorToken> {
  const totals = new Map<string, number>();
  for (const r of results) totals.set(r.party, (totals.get(r.party) ?? 0) + electedTotal(r));
  const ranked = [...totals]
    .filter(([party, n]) => n > 0 && !NON_PARTY_LABELS.has(party))
    .sort(([a, x], [b, y]) => y - x || compareKana(a, b))
    .map(([party]) => party);
  const out = new Map<string, ColorToken>();
  for (const party of totals.keys()) out.set(party, "neutral");
  ranked.slice(0, PALETTE.length).forEach((party, i) => {
    out.set(party, PALETTE[i] ?? "neutral");
  });
  return out;
}

const PAST_PALETTE: readonly ColorToken[] = ["c13", "c12", "c11"];

/**
 * 古い総選挙（決定事項71）の党派の色。いまの表にある党派はその色のまま、ない党派は当選者の合計の多い順に
 * c13・c12・c11（いちばん多い党派が、自由民主党の c1 と隣り合っても見分けられる順）、残りと無所属・諸派は neutral
 */
export function pastPartyColors(
  rounds: { parties: { party: string; seats: number }[] }[],
  current: ReadonlyMap<string, ColorToken>,
): Map<string, ColorToken> {
  const totals = new Map<string, number>();
  for (const { party, seats } of rounds.flatMap((r) => r.parties))
    totals.set(party, (totals.get(party) ?? 0) + seats);
  const extra = [...totals]
    .filter(([p]) => !current.has(p) && !NON_PARTY_LABELS.has(p))
    .sort(([a, x], [b, y]) => y - x || compareKana(a, b))
    .map(([p]) => p);
  return new Map(
    [...totals.keys()].map((p) => [
      p,
      current.get(p) ?? PAST_PALETTE[extra.indexOf(p)] ?? "neutral",
    ]),
  );
}

/** 新・前・元、女性の人数（区分を合わせたもの） */
export interface ElectedSummary {
  total: number;
  female: number;
  new: number;
  incumbent: number;
  former: number;
  /** 同時に行われた補欠選挙の当選者（外数） */
  concurrentByElection: number;
}

/** 1回の選挙の、1つの党派の結果（区分ごとの行をまとめたもの） */
export interface PartyRow {
  party: string;
  /** 区分ごとの元の行 */
  byKind: Partial<Record<DistrictKind, ElectionPartyResult>>;
  /** 当選人数の表に載っている区分の合計。どの区分の表にもなければ null */
  elected: ElectedSummary | null;
}

const emptySummary = (): ElectedSummary => ({
  total: 0,
  female: 0,
  new: 0,
  incumbent: 0,
  former: 0,
  concurrentByElection: 0,
});

/** 区分ごとの当選人数を足し合わせる。どの行にも当選人数がなければ null */
export function summarizeElected(rows: ElectionPartyResult[]): ElectedSummary | null {
  const known = rows.flatMap((r) => (r.elected.value ? [r.elected.value] : []));
  if (known.length === 0) return null;
  const s = emptySummary();
  for (const e of known) {
    s.total += e.total.total;
    s.female += e.total.female;
    s.new += e.new.total;
    s.incumbent += e.incumbent.total;
    s.former += e.former.total;
    s.concurrentByElection += e.concurrentByElection?.total.total ?? 0;
  }
  return s;
}

/**
 * 1回の選挙の結果を党派ごとにまとめ、当選者数の多い順に並べる（同数なら名前の字の順）。
 * 当選者のいない党派（得票数だけの党派）は最後に名前の字の順で並べる。
 */
export function partyRows(results: ElectionPartyResult[]): PartyRow[] {
  const byParty = new Map<string, ElectionPartyResult[]>();
  for (const r of results) byParty.set(r.party, [...(byParty.get(r.party) ?? []), r]);
  const rows: PartyRow[] = [...byParty].map(([party, rs]) => ({
    party,
    byKind: Object.fromEntries(rs.map((r) => [r.kind, r])),
    elected: summarizeElected(rs),
  }));
  return rows.sort(
    (a, b) => (b.elected?.total ?? 0) - (a.elected?.total ?? 0) || compareKana(a.party, b.party),
  );
}

/**
 * 候補者全員を記録する、新しいほうの回の数（決定事項25・72）。参議院は3年ごとに半数を選ぶので、
 * いまの議員が選ばれた2回分。それより前の回は、当選人と、いまの議員と結んだ人だけを記録する
 */
export const FULL_CANDIDATE_ROUNDS = { shugiin: 1, sangiin: 2 } as const;
