/**
 * 議員ページの、在職中か、在職が終わったか（元議員）による書き分け（#50）。
 * 元議員は、在職の最後の日の所属を「在職当時」として示し、題名などは「元{院}議員」にする。
 * 選挙の用語の「前」（直前の任期まで議員だった人）とは意味が違うので、ページの中も「元」にそろえる
 */
import { affiliationAt } from "@gikai-lens/core";
import type { Membership } from "@gikai-lens/schema";

/** 所属を見る日：在職が基準日より前に終わっていれば在職の最後の日、そうでなければ基準日 */
export function affiliationDate(m: Membership, refDate: string): string {
  return m.to !== null && m.to < refDate ? m.to : refDate;
}

/** 議員ページで示す所属（在職中は基準日の所属、元議員は在職の最後の日の所属）。なければ null */
export function shownAffiliation(m: Membership, refDate: string) {
  return affiliationAt(m, affiliationDate(m, refDate));
}

/** 「衆議院議員」、元議員なら「元衆議院議員」 */
export function memberLabel(chamberName: string, current: boolean): string {
  return `${current ? "" : "元"}${chamberName}議員`;
}
