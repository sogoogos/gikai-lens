/**
 * 架空の「当選した回」（サンプルデータ。決定事項39）。乱数を使わず、当選回数と候補者ごとの結果から決める。
 * - 参議院：いまの議席の選挙の年から、6年ずつさかのぼる
 * - 衆議院：候補者ごとの結果と食い違わない回の組み合わせのうち、新しい回に寄せたもの。サンプルの総選挙は数回しかないので、
 *   当選回数が多い議員などは組み合わせがない。その議員は「準備中」の画面の例になる
 */
import { agreesWithElectedTerms } from "@gikai-lens/core";
import type { CandidateResult, ElectedIn, Membership } from "@gikai-lens/schema";

export function sampleElectedIn(
  m: Membership,
  ctx: {
    candidateResults: CandidateResult[];
    /** 総選挙の回次（古い順） */
    rounds: { id: string; term: number }[];
    /** 参議院か */
    councillor: boolean;
  },
): ElectedIn[] | null {
  const times = m.timesElected.value;
  if (times === null || m.to !== null) return null;
  if (ctx.councillor) {
    const last = Number(m.from.slice(0, 4));
    return Array.from({ length: times }, (_, i) => ({ year: last - 6 * (times - 1 - i) }));
  }
  const latest = ctx.rounds.at(-1);
  if (!latest || m.electionId !== latest.id) return null;
  const termOf = new Map(ctx.rounds.map((r) => [r.id, r.term]));
  const rows = ctx.candidateResults.filter((r) => r.personId === m.personId);
  const earlier = ctx.rounds.slice(0, -1).map((r) => r.term);
  // 前の回の選び方をすべて試す（新しい回を選ぶものから）
  for (let bits = 2 ** earlier.length - 1; bits >= 0; bits--) {
    const terms = [...earlier.filter((_, i) => (bits >> i) & 1), latest.term];
    if (terms.length !== times) continue;
    const electedIn = terms.map((term) => ({ term, via: "general" as const }));
    if (rows.every((r) => agreesWithElectedTerms(r, termOf.get(r.electionId) ?? 0, electedIn)))
      return electedIn;
  }
  return null;
}
