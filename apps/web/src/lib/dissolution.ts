/**
 * 解散中の院の断り書き（決定事項47②③）。解散から、総選挙のあとに議員を切り替えるまでのあいだ、
 * 議席図・議員の一覧・議員のページなどは解散したときの姿のまま残し、この断り書きを添える。
 * 解散したときの議員は、解散の日に議員でなくなっている。候補者の一覧と読み違えられないように書く
 */
import { formatDate } from "./format.ts";

/**
 * - list：議席図・議員の一覧など、その院の議員だけを並べるところ
 * - mixed：都道府県・政党・地図など、両院の議員を並べるところ（どちらの院の話かを書く）
 * - member：議員のページ
 */
export type DissolutionNoticeKind = "list" | "mixed" | "member";

export function dissolutionText(
  chamberName: string,
  date: string,
  kind: DissolutionNoticeKind,
): string {
  const head = `${chamberName}は${formatDate(date)}に解散しました。`;
  if (kind === "member")
    return `${head}このページは解散したときの情報で、次の総選挙の候補者かどうかは載せていません。`;
  if (kind === "mixed")
    return `${head}${chamberName}の議員は、解散したときの議員で、候補者の一覧ではありません。`;
  return `${head}解散したときの議員で、候補者の一覧ではありません。`;
}

/** 解散中にほかの院の議員になった人の役職を載せていないことの断り（委員会と院の役職を出すところ） */
export function movedRolesText(chamberName: string, count: number): string {
  return `解散のあいだにほかの院の議員になった${count}人の、${chamberName}の委員会と役職は載せていません。`;
}

/** わたしの代表カード（決定事項46）に、解散中の院の議員を入れないことの説明（画面と画像に書く） */
export function dissolvedCardText(chamberName: string, date: string): string {
  return `${chamberName}は${formatDate(date)}に解散したので、${chamberName}の議員（解散したときの議員）はこの画像に入れていません。`;
}
