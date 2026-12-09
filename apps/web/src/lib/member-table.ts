/**
 * 議員の一覧表（MemberTable）の1行に出す値の出典。
 * 表を描く前に、ページの Citations にすべて登録して番号を決めておく（Citations は登録順に番号を付ける）
 */
import type { LensPredicate, Membership } from "@gikai-lens/schema";
import { sourceIdsOf } from "./citations.ts";
import { currentAffiliation, get, personById } from "./data.ts";

/** レンズに応じて表に足す列の見出し（列のないレンズもある） */
export const LENS_COLUMN: Partial<Record<LensPredicate, string>> = {
  hereditary: "親族の公職経験",
  "ex-bureaucrat": "勤務した府省庁",
  "age-70-plus": "年齢",
};

export interface MemberRowSources {
  /** 氏名の横に出す番号：氏名・会派・選挙区・当選回数（列のないレンズは、判定に使った値も） */
  base: string[];
  /** レンズの列の値の横に出す番号 */
  lens: string[];
}

export function memberRowSources(m: Membership, extra: LensPredicate | null): MemberRowSources {
  const p = get(personById, m.personId);
  const affiliation = currentAffiliation(m);
  const base = sourceIdsOf([
    p.name,
    m.affiliations.find((a) => a.value === affiliation),
    m.districtId,
    m.timesElected,
  ]);
  // レンズの判定に使った値（当選1回は、表の当選回数の列そのもの）
  const lensValue =
    extra === "hereditary"
      ? p.hereditary
      : extra === "ex-bureaucrat"
        ? p.exBureaucrat
        : extra === "age-70-plus"
          ? p.birthDate
          : extra === "female"
            ? p.gender
            : null;
  const lens = sourceIdsOf(lensValue);
  if (extra && LENS_COLUMN[extra]) return { base, lens };
  return { base: [...new Set([...base, ...lens])], lens: [] };
}

/** 行の出典をすべて（登録用） */
export function memberRowSourceIds(m: Membership, extra: LensPredicate | null): string[] {
  const { base, lens } = memberRowSources(m, extra);
  return [...base, ...lens];
}
