/**
 * 議員の一覧表（MemberTable）の1行に出す値の出典。
 * 表を描く前に、ページの Citations にすべて登録して番号を決めておく（Citations は登録順に番号を付ける）
 */
import type { LensPredicate, Membership } from "@gikai-lens/schema";
import { sourceIdsOf } from "./citations.ts";
import { currentAffiliation, get, personById } from "./data.ts";

/** 氏名・会派・選挙区・当選回数と、レンズの列（親族の公職経験・勤務した府省庁・年齢）の出典ID */
export function memberRowSourceIds(m: Membership, extra: LensPredicate | null): string[] {
  const p = get(personById, m.personId);
  const affiliation = currentAffiliation(m);
  const lensValue =
    extra === "hereditary"
      ? p.hereditary
      : extra === "ex-bureaucrat"
        ? p.exBureaucrat
        : extra === "age-70-plus"
          ? p.birthDate
          : null;
  return sourceIdsOf([
    p.name,
    m.affiliations.find((a) => a.value === affiliation),
    m.districtId,
    m.timesElected,
    lensValue,
  ]);
}
