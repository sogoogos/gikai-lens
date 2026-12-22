import type { LensPredicate, Membership, Person } from "@gikai-lens/schema";
import { ageRange } from "./age.ts";

export type LensContext = {
  person: Person;
  membership: Membership;
  /** 年齢の基準日 */
  refDate: string;
};

/** 該当 / 非該当 / データなし */
export type LensResult = true | false | null;

/** 各レンズの判定。データがなければ推測せず null を返す */
export function evaluateLens(predicate: LensPredicate, ctx: LensContext): LensResult {
  const { person, membership, refDate } = ctx;
  switch (predicate) {
    case "all":
      return true;
    case "hereditary":
      return person.hereditary.value?.hasRelative ?? null;
    case "first-term": {
      const n = membership.timesElected.value;
      return n === null ? null : n === 1;
    }
    case "female": {
      const g = person.gender.value;
      return g === null ? null : g === "female";
    }
    case "ex-bureaucrat":
      return person.exBureaucrat.value?.isExBureaucrat ?? null;
    case "age-70-plus": {
      const r = ageRange(person.birthDate.value, refDate);
      if (!r) return null;
      if (r.min >= 70) return true;
      if (r.max < 70) return false;
      return null;
    }
  }
}

/**
 * 判定できない（null）のが、値が「準備中」（#162。総選挙のあと、議員個人のページができるまで）のためか。
 * 準備中の人も「データなし」に数え、そのうちの人数として添える
 */
export function lensValuePending(predicate: LensPredicate, person: Person): boolean {
  switch (predicate) {
    case "ex-bureaucrat":
      return person.exBureaucrat.pending === true;
    case "age-70-plus":
      return person.birthDate.pending === true;
    default:
      return false;
  }
}

export type LensTally = {
  matched: number;
  notMatched: number;
  unknown: number;
  /** unknown のうち、値が「準備中」の人数 */
  pending: number;
  /** 判定できた人数（matched + notMatched）。割合の分母 */
  known: number;
  total: number;
};

export function emptyTally(): LensTally {
  return { matched: 0, notMatched: 0, unknown: 0, pending: 0, known: 0, total: 0 };
}

/** pending は、判定できないのが「準備中」のためか（lensValuePending）。判定できたときは見ない */
export function addToTally(t: LensTally, r: LensResult, pending = false): void {
  t.total++;
  if (r === null) {
    t.unknown++;
    if (pending) t.pending++;
  } else {
    t.known++;
    if (r) t.matched++;
    else t.notMatched++;
  }
}

/**
 * 割合（%）。分母は「データなし」を除いた人数。
 * 準備中（#162）の人がいるあいだは出さない（null）。総選挙のあとは、値のある人（おもに再選された議員）だけで
 * 計算することになり、割合が偏るため（2026-12-22 決定）
 */
export function ratio(t: LensTally): number | null {
  return t.known === 0 || t.pending > 0 ? null : (t.matched / t.known) * 100;
}
