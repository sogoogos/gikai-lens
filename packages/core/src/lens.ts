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

export type LensTally = {
  matched: number;
  notMatched: number;
  unknown: number;
  /** 判定できた人数（matched + notMatched）。割合の分母 */
  known: number;
  total: number;
};

export function emptyTally(): LensTally {
  return { matched: 0, notMatched: 0, unknown: 0, known: 0, total: 0 };
}

export function addToTally(t: LensTally, r: LensResult): void {
  t.total++;
  if (r === null) t.unknown++;
  else {
    t.known++;
    if (r) t.matched++;
    else t.notMatched++;
  }
}

/** 割合（%）。分母は「データなし」を除いた人数 */
export function ratio(t: LensTally): number | null {
  return t.known === 0 ? null : (t.matched / t.known) * 100;
}
