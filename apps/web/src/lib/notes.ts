/**
 * 取り込みが決まった形で書く注記から、画面に出す値を読む（どれも純粋な関数）。
 * 形を変えるときは、取り込み（packages/pipeline/src/normalize/）とここを一緒に直す。
 * 形が合わない注記は null を返し、画面は注記をそのまま出す
 */

/**
 * 始まりの日が「就任した日・会派に入った日・入党した日」ではなく、資料で確かめた日のとき、その資料の名前。
 * 「就任日ではなく、首相官邸の名簿（…）で確かめた日」→「首相官邸の名簿（…）」
 */
export function confirmedBy(note: string | undefined): string | null {
  return (
    /^(?:就任日|会派に入った日|入党した日)ではなく、(.+)で確かめた日$/.exec(note ?? "")?.[1] ?? null
  );
}

/**
 * 政党の一覧から消えた所属（決定事項33）の、始まりと終わりを確かめた資料。
 * 「入党した日ではなく、A党の所属国会議員の一覧で確かめた日。終わりの日は、離党した日ではなく、
 * A党の所属国会議員の一覧に載っていないことを確かめた日」→ 始まり・終わりとも「A党の所属国会議員の一覧」。
 * 一覧を読めない党の所属を、ほかの党の一覧に載ったので終わらせたとき（決定事項83）は「…B党の所属国会議員の一覧に載ったことを
 * 確かめた日」→ 終わりは「B党の所属国会議員の一覧」で、moved が true
 */
export function listedPeriodBy(
  note: string | undefined,
): { from: string; to: string; moved: boolean } | null {
  const m =
    /^入党した日ではなく、(.+)で確かめた日。終わりの日は、離党した日ではなく、(.+)に(載っていない|載った)ことを確かめた日$/.exec(
      note ?? "",
    );
  return m?.[1] && m[2] ? { from: m[1], to: m[2], moved: m[3] === "載った" } : null;
}

/**
 * 在職の始まりの日が「議員になった日」ではなく、資料で確かめた日のとき（繰上補充・補欠選挙）、その資料の名前。
 * 「繰上補充（2025年）。在職の始まりの日は、議員になった日ではなく、参議院の議員一覧（…）で確かめた日」→「参議院の議員一覧（…）」
 */
export function servingConfirmedBy(note: string | undefined): string | null {
  return (
    /(?:^|。)在職の始まりの日は、議員になった日ではなく、(.+)で確かめた日$/.exec(note ?? "")?.[1] ??
    null
  );
}

/** 資料の時点の注記（「2026-09-28現在」）の日付 */
export function asOfDate(note: string | undefined): string | null {
  return /^(\d{4}-\d{2}-\d{2})現在$/.exec(note ?? "")?.[1] ?? null;
}

/** 資料の名前の中の時点（「委員名簿（2026-11-02現在）」）を、画面の日付の書き方にそろえる */
export function withFormattedDates(text: string, formatDate: (iso: string) => string): string {
  return text.replace(/\d{4}-\d{2}-\d{2}/g, (d) => formatDate(d));
}

/**
 * どの政党の一覧にも載っていない議員に添える文（決定事項33・44）。毎日確かめている党と、運営者が一覧を見て登録した党・
 * いま一覧を読めていない党（決定事項70）は、確かめた日が違うので分けて書く。format は日付の書き方
 */
export function partyListCheckNote(
  check: { date: string; parties: number; separately: { name: string; date: string }[] },
  format: (date: string) => string,
): string {
  return [
    `${format(check.date)}に、${check.parties}党の所属国会議員の一覧で確かめました。`,
    ...check.separately.map((p) => `${p.name}の一覧は、${format(p.date)}に確かめました。`),
  ].join("");
}
