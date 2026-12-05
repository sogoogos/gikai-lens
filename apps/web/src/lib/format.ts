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
