/**
 * 政党への所属（決定事項33）の注記の形。取り込みとサンプルデータが書き、画面（apps/web/src/lib/notes.ts の
 * confirmedBy・listedPeriodBy）が読む。形を変えるときは、両方を一緒に直す
 */

/**
 * 政党の一覧で確かめた所属の注記。入党・離党の日は一覧から分からないので、始まり（と終わり）は確かめた日。
 * listName は「A党の所属国会議員の一覧」のような一覧の名前
 */
export function partyListedNote(listName: string, ended: boolean): string {
  return `入党した日ではなく、${listName}で確かめた日${
    ended ? `。終わりの日は、離党した日ではなく、${listName}に載っていないことを確かめた日` : ""
  }`;
}

/**
 * 一覧を読めない党（決定事項70）の所属を、ほかの党の一覧に新しく載ったので終わらせたときの注記（決定事項83）。
 * movedTo は、載ったほうの一覧の名前。読めない党の一覧に載っていないことは確かめていないので、そうは書かない
 */
export function partyMovedNote(listName: string, movedTo: string): string {
  return `入党した日ではなく、${listName}で確かめた日。終わりの日は、離党した日ではなく、${movedTo}に載ったことを確かめた日`;
}

/** partyMovedNote の注記か（ほかの党の一覧に載ったので終わらせた所属。決定事項83） */
export function isPartyMovedNote(note: string | undefined): boolean {
  return /に載ったことを確かめた日$/.test(note ?? "");
}

/** 政党の所属国会議員の一覧の名前（注記と出典の題に使う） */
export function partyListName(partyName: string): string {
  return `${partyName}の所属国会議員の一覧`;
}
