/**
 * 取り込みが決まった形で書く注記から、画面に出す値を読む（どれも純粋な関数）。
 * 形を変えるときは、取り込み（packages/pipeline/src/normalize/）とここを一緒に直す。
 * 形が合わない注記は null を返し、画面は注記をそのまま出す
 */

/**
 * 始まりの日が「就任した日・会派に入った日」ではなく、資料で確かめた日のとき、その資料の名前。
 * 「就任日ではなく、首相官邸の名簿（…）で確かめた日」→「首相官邸の名簿（…）」
 */
export function confirmedBy(note: string | undefined): string | null {
  return /^(?:就任日|会派に入った日)ではなく、(.+)で確かめた日$/.exec(note ?? "")?.[1] ?? null;
}

/** 資料の時点の注記（「2026-09-28現在」）の日付 */
export function asOfDate(note: string | undefined): string | null {
  return /^(\d{4}-\d{2}-\d{2})現在$/.exec(note ?? "")?.[1] ?? null;
}

/** 資料の名前の中の時点（「委員名簿（2026-11-02現在）」）を、画面の日付の書き方にそろえる */
export function withFormattedDates(text: string, formatDate: (iso: string) => string): string {
  return text.replace(/\d{4}-\d{2}-\d{2}/g, (d) => formatDate(d));
}
