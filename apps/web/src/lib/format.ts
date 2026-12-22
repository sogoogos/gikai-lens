/** 日付・数値の表示形式 */

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "データなし";
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(iso);
  if (!m) return iso;
  const [, y, mo, d] = m;
  if (d) return `${y}年${Number(mo)}月${Number(d)}日`;
  if (mo) return `${y}年${Number(mo)}月`;
  return `${y}年`;
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("ja-JP").format(n);
}

export function formatPercent(n: number | null, digits = 1): string {
  return n === null ? "—" : `${n.toFixed(digits)}%`;
}

export const NO_DATA = "データなし";

/**
 * 準備中（#162）：出典にまだ載っていない値（総選挙のあと、議員個人のページができるまでの生年・元官僚など）。
 * 資料に記載がない「データなし」と分けて出す
 */
export const PENDING = "準備中";

/** 準備中の理由（値に注記がないとき） */
export const PROFILE_PENDING_NOTE = "議員個人のページができしだい載せます";

/** 準備中の人がいて、割合を出さないときの説明（core の ratio） */
export const RATIO_HIDDEN_NOTE =
  "準備中の議員がいるあいだは、割合を出していません（値のある議員だけで計算すると偏るため）";

/** 「データなし N人」に添える、そのうち準備中の人数（いなければ空） */
export function pendingPart(pending: number): string {
  return pending > 0 ? `（うち準備中 ${pending}人）` : "";
}
