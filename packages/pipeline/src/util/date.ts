/**
 * 日本時間の日付（YYYY-MM-DD）。取り込みの「今日」・出典の取得日・原本の保存先の日付に使う。
 * 出典（議員一覧の「現在」の日付、名簿の日付など）は日本時間なので、それにそろえる（#52）。
 * 夜間の取り込みは日本時間の 3:17（UTC では前日の 18:17）に動くので、UTC の日付だと前日になる。
 * 日本に夏時間はないので、9時間ずらした UTC の日付を使う
 */
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function jstDate(at: Date | string | number = Date.now()): string {
  const t = new Date(at).getTime();
  if (Number.isNaN(t)) throw new Error(`日時として読めない：${String(at)}`);
  return new Date(t + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 前の日（YYYY-MM-DD） */
export function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** a から b までの日数（どちらも YYYY-MM-DD。b が後なら正） */
export const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
