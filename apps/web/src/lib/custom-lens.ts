/**
 * 条件を掛け合わせて絞り込む議場レンズ（カスタムレンズ。#119）の判定。ブラウザでも動かす（データセットを読み込まない）。
 *
 * - 同じ項目の中は「または」、項目どうしは「かつ」。「〜でない」や自由な組み合わせは入れない
 * - 判定は、該当（true）・非該当（false）・データなし（null）。項目のどれかが非該当なら非該当、
 *   非該当がなく、どれかがデータなしならデータなし（いまの固定のレンズと同じく、データなしは割合の分母から除く）
 * - 条件は URL に入れる（開き直すと同じ表示になる）
 */
import { RATIO_HIDDEN_NOTE } from "./format.ts";

/** 議員ごとの、絞り込みに使う値（ビルド時に議席図の席に書き出す） */
export interface MemberAttrs {
  /** 会派の slug */
  faction: string | null;
  /** 基準日の年齢の幅（生年が年だけの議員は幅がある）。分からなければ null */
  age: [number, number] | null;
  times: number | null;
  /** 選出方法（選挙区・小選挙区 / 比例代表） */
  via: "district" | "pr" | null;
  /** 地域（衆議院の小選挙区は都道府県、比例代表はブロック、参議院は選挙区） */
  region: string | null;
  /** いま所属する委員会の slug */
  committees: string[];
  exBureaucrat: boolean | null;
  /** 生年が準備中（#162。議員個人のページができるまで）。このとき age は null */
  agePending?: boolean;
  /** 元官僚かが準備中。このとき exBureaucrat は null */
  exBureaucratPending?: boolean;
}

export interface Conditions {
  faction: string[];
  /** 年代（20 は20代） */
  decade: number[];
  /** 当選回数の区分（TIMES_BUCKETS の key） */
  times: string[];
  via: string[];
  region: string[];
  committee: string[];
  /** 元官僚：yes（該当）・no（非該当） */
  exBureaucrat: string[];
}

export const EMPTY_CONDITIONS: Conditions = {
  faction: [],
  decade: [],
  times: [],
  via: [],
  region: [],
  committee: [],
  exBureaucrat: [],
};

/** 当選回数の区分（1回だけを選ぶと、固定のレンズ「当選1回」と同じ人になる） */
export const TIMES_BUCKETS = [
  { key: "1", label: "1回", min: 1, max: 1 },
  { key: "2", label: "2回", min: 2, max: 2 },
  { key: "3", label: "3回", min: 3, max: 3 },
  { key: "4", label: "4回", min: 4, max: 4 },
  { key: "5", label: "5回", min: 5, max: 5 },
  { key: "6-9", label: "6〜9回", min: 6, max: 9 },
  // URL の値に「+」を使わない（手で書いた URL では空白として読まれるため）
  { key: "10plus", label: "10回以上", min: 10, max: Number.POSITIVE_INFINITY },
] as const;

export const timesBucketOf = (n: number) =>
  TIMES_BUCKETS.find((b) => n >= b.min && n <= b.max)?.key ?? null;

/** URL の項目の名前 */
export const PARAMS: Record<keyof Conditions, string> = {
  faction: "kaiha",
  decade: "nendai",
  times: "kaisu",
  via: "senshutsu",
  region: "chiiki",
  committee: "iinkai",
  exBureaucrat: "kanryo",
};

type Result = boolean | null;

/** 年代の判定：年齢の幅がまたぐ年代が、すべて選んだ年代なら該当、どれも選んでいなければ非該当、ほかはデータなし */
function decadeResult(age: [number, number] | null, selected: number[]): Result {
  if (age === null) return null;
  const decades: number[] = [];
  for (let d = Math.floor(age[0] / 10) * 10; d <= Math.floor(age[1] / 10) * 10; d += 10)
    decades.push(d);
  const hits = decades.filter((d) => selected.includes(d)).length;
  if (hits === decades.length) return true;
  if (hits === 0) return false;
  return null;
}

/** 1人の判定（条件がなければ該当） */
export function matchMember(m: MemberAttrs, c: Conditions): Result {
  const results: Result[] = [];
  const oneOf = (value: string | null, selected: string[]) =>
    value === null ? null : selected.includes(value);
  if (c.faction.length > 0) results.push(oneOf(m.faction, c.faction));
  if (c.decade.length > 0) results.push(decadeResult(m.age, c.decade));
  if (c.times.length > 0)
    results.push(m.times === null ? null : c.times.includes(timesBucketOf(m.times) ?? ""));
  if (c.via.length > 0) results.push(oneOf(m.via, c.via));
  if (c.region.length > 0) results.push(oneOf(m.region, c.region));
  // 委員会は、いまの委員の名簿にあるかどうかなので、データなしはない
  if (c.committee.length > 0) results.push(m.committees.some((x) => c.committee.includes(x)));
  if (c.exBureaucrat.length > 0)
    results.push(
      m.exBureaucrat === null ? null : c.exBureaucrat.includes(m.exBureaucrat ? "yes" : "no"),
    );
  if (results.includes(false)) return false;
  if (results.includes(null)) return null;
  return true;
}

/**
 * 判定できない（null）のが、値が準備中（#162）のためか。準備中の値を使う条件を除けば判定できる人だけ true
 * （ほかにも判定できない条件がある人は、ページができても判定できないので「データなし」のまま）。
 * 判定できた人（ほかの条件で非該当の人を含む）は false
 */
export function pendingFor(m: MemberAttrs, c: Conditions): boolean {
  if (matchMember(m, c) !== null) return false;
  const age = c.decade.length > 0 && m.agePending === true;
  const exb = c.exBureaucrat.length > 0 && m.exBureaucratPending === true;
  if (!age && !exb) return false;
  const rest = {
    ...c,
    decade: age ? [] : c.decade,
    exBureaucrat: exb ? [] : c.exBureaucrat,
  };
  return matchMember(m, rest) !== null;
}

/** 選んだ条件で数えた人数（ブラウザで数える） */
export interface Counts {
  matched: number;
  /** データなし（準備中を含む） */
  unknown: number;
  /** unknown のうち準備中 */
  pending: number;
  /** 議員全員 */
  total: number;
}

const percent = (n: number, d: number) => (d === 0 ? "—" : `${((n / d) * 100).toFixed(1)}%`);

/**
 * 人数の文（画面の要約・議席図の代替テキスト・共有の画像に使う）と、議席図の中央の下の行。
 * 準備中（#162）の人がいるあいだは割合を出さず人数だけにする（固定のレンズと同じ。core の ratio）
 */
export function countTexts(n: Counts, active: boolean): { summary: string; center: string } {
  if (!active) return { summary: `条件なし：議員全員（${n.total}人）`, center: "人" };
  const known = n.total - n.unknown;
  const hidden = n.pending > 0;
  const unknown =
    n.unknown > 0
      ? `、データなし ${n.unknown}人${hidden ? `（うち準備中 ${n.pending}人）` : ""}`
      : "";
  return {
    summary: `該当 ${n.matched}人（判定できた${known}人${hidden ? "中" : `のうち${percent(n.matched, known)}`}）${unknown}${hidden ? `。${RATIO_HIDDEN_NOTE}` : ""}`,
    center: hidden ? `判定できた${known}人中` : `${percent(n.matched, known)}（${known}人中）`,
  };
}

export const hasConditions = (c: Conditions) =>
  Object.values(c).some((v: unknown[]) => v.length > 0);

/**
 * URL の検索部分から条件を読む。allowed にない値（知らない会派・委員会など）は捨てる
 */
export function parseConditions(
  search: string,
  allowed: { [K in keyof Conditions]: readonly string[] },
): Conditions {
  const params = new URLSearchParams(search);
  const read = (key: keyof Conditions) =>
    [
      ...new Set(
        (params.get(PARAMS[key]) ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter((s) => allowed[key].includes(s)),
      ),
    ].sort((a, b) => allowed[key].indexOf(a) - allowed[key].indexOf(b));
  return {
    faction: read("faction"),
    decade: read("decade").map(Number),
    times: read("times"),
    via: read("via"),
    region: read("region"),
    committee: read("committee"),
    exBureaucrat: read("exBureaucrat"),
  };
}

/** 条件を URL の検索部分にする（条件がなければ空） */
export function formatConditions(c: Conditions): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(PARAMS) as (keyof Conditions)[]) {
    const values = c[key].map(String);
    if (values.length > 0) params.set(PARAMS[key], values.join(","));
  }
  const s = params.toString().replace(/%2C/g, ",");
  return s ? `?${s}` : "";
}
