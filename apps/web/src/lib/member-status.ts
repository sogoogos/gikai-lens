/**
 * 議員ページの、在職中か前職かによる書き分け（#50）。
 * 前職の議員は、在職の最後の日の所属を「在職当時」として示し、題名などは「元{院}議員」にする。
 */
import { affiliationAt } from "@gikai-lens/core";
import type { Membership } from "@gikai-lens/schema";

/** 所属を見る日：在職が基準日より前に終わっていれば在職の最後の日、そうでなければ基準日 */
export function affiliationDate(m: Membership, refDate: string): string {
  return m.to !== null && m.to < refDate ? m.to : refDate;
}

/** 議員ページで示す所属（在職中は基準日の所属、前職は在職の最後の日の所属）。なければ null */
export function shownAffiliation(m: Membership, refDate: string) {
  return affiliationAt(m, affiliationDate(m, refDate));
}

/** 「衆議院議員」、前職なら「元衆議院議員」 */
export function memberLabel(chamberName: string, current: boolean): string {
  return `${current ? "" : "元"}${chamberName}議員`;
}
