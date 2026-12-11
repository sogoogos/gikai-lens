/**
 * 当選したときの党派（決定事項33）。選挙で届け出た党派で、いまの所属（政党）とは別の項目。
 * 党派名は資料の表記のまま出す（決定事項18）。その後の入党・離党・党名の変更は表さない
 */
import type { CandidateResult } from "@gikai-lens/schema";

/** 党派の後ろに添える注記（党派名には「（無所属）」のように括弧つきのものがあるので、選挙の名前は注記の中に書く） */
export function electedPartyNote(electionName: string | null): string {
  return `${electionName ? `${electionName}で` : "選挙で"}届け出た党派です。その後の入党・離党や党名の変更は表しません`;
}

/** 当選した選挙の候補者としての行から、届け出た党派を重ならないように並べる（重複立候補は、小選挙区と比例代表で同じなら1つ） */
export function electedPartiesOf(rows: readonly Pick<CandidateResult, "party">[]): string[] {
  return [...new Set(rows.map((r) => r.party))];
}
