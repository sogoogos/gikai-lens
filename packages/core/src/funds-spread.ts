/**
 * 団体ごとの金額の広がり（docs/plan.md の決定事項84）。いまの議員の資金管理団体と、政党の支部・後援会などの金額を、
 * 1,000万円ごとに数える。議員や団体の名前・議員ごとの合計・順位は持たない
 */
import type { Dataset } from "@gikai-lens/schema";
import { currentMemberships, memberDate } from "./dataset-helpers.ts";
import { type FundsContext, memberFunds } from "./funds-view.ts";
import type { MemberRelatedFunds } from "./related-funds.ts";

/** 段の幅（円） */
export const SPREAD_STEP = 10_000_000;
/** これ以上は1つの段にまとめる（円） */
export const SPREAD_TOP = 100_000_000;

export interface AmountSpread {
  /** 団体の数 */
  count: number;
  zero: number;
  /** 下から：1,000万円未満（0円は除く）、1,000万円台、… 9,000万円台 */
  bands: number[];
  /** 1億円以上 */
  over: number;
  /** 金額の順に並べたときの、まん中（偶数なら、まん中の2つの平均） */
  median: number;
  mean: number;
}

export function amountSpread(values: readonly number[]): AmountSpread | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (i: number) => sorted[i] ?? 0;
  const half = Math.floor(sorted.length / 2);
  const bands = Array<number>(SPREAD_TOP / SPREAD_STEP).fill(0);
  for (const v of sorted)
    if (v > 0 && v < SPREAD_TOP) {
      const i = Math.floor(v / SPREAD_STEP);
      bands[i] = (bands[i] ?? 0) + 1;
    }
  return {
    count: sorted.length,
    zero: sorted.filter((v) => v === 0).length,
    bands,
    over: sorted.filter((v) => v >= SPREAD_TOP).length,
    median: sorted.length % 2 === 1 ? at(half) : (at(half - 1) + at(half)) / 2,
    mean: sorted.reduce((n, v) => n + v, 0) / sorted.length,
  };
}

export interface SpreadGroup {
  /** 本年の収入（前年からの繰越は含まない） */
  income: AmountSpread;
  /** 支出の総額 */
  spent: AmountSpread;
  /** 数値を載せていない団体の数 */
  missing: number;
}
export interface FundsSpread {
  /** 資金管理団体（議員1人に1つまで） */
  own: SpreadGroup;
  /** 政党の支部・後援会など（1人に2つ以上あることがある）。複数の議員が関係する政策研究団体は入れない */
  related: SpreadGroup;
  /** 政党の支部・後援会などの名簿の出典 */
  rosterSourceId: string;
}

type Report = {
  status: string;
  values?: { summary: { incomeThisYear: number; expenditureTotal: number } } | undefined;
};

function spreadGroup(reports: readonly (Report | null)[]): SpreadGroup | null {
  const read = reports.flatMap((r) => (r?.status === "ok" && r.values ? [r.values.summary] : []));
  const income = amountSpread(read.map((v) => v.incomeThisYear));
  const spent = amountSpread(read.map((v) => v.expenditureTotal));
  return income && spent ? { income, spent, missing: reports.length - read.length } : null;
}

/**
 * 出せないときは null：資金管理団体か、ほかの団体の欄が準備中・2つの年分が違う（資金管理団体だけが次の年分に
 * 進んだとき。違う年の金額を左右に並べない）・数値のある団体がない
 */
export function fundsSpread(
  ds: Pick<Dataset, "memberships">,
  ctx: FundsContext,
  chamber: Pick<Dataset["chambers"][number], "id" | "dissolution">,
  refDate: string,
  relatedOf: ((personId: string) => MemberRelatedFunds) | null,
): FundsSpread | null {
  if (!relatedOf) return null;
  const own: (Report | null)[] = [];
  const related: (Report | null)[] = [];
  let rosterSourceId = "";
  for (const m of currentMemberships(ds, chamber.id, memberDate(chamber, refDate))) {
    const f = memberFunds(ctx, m.personId, chamber.id);
    const r = relatedOf(m.personId);
    if (f.kind === "pending" || r.year !== ctx.year) return null;
    if (f.kind === "unread") own.push(null);
    else if (f.kind !== "no-org") own.push(f.report);
    related.push(...r.own.map((x) => x.report));
    rosterSourceId = r.rosterSourceId;
  }
  const [a, b] = [spreadGroup(own), spreadGroup(related)];
  return a && b ? { own: a, related: b, rosterSourceId } : null;
}
