/**
 * 一覧の絞り込み（ブラウザの中だけで使う）の照合用に、文字の種類をそろえる。
 * 入力と照合する文字の両方に同じ処理をかける：
 * - NFKC（全角英数・半角カナをそろえる）
 * - 空白を除く（「あおき ひとみ」を「あおきひとみ」でも当てる）
 * - カタカナをひらがなに、英字を小文字に
 */
export function normalizeForFilter(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .toLowerCase();
}

/**
 * 絞り込みの照合先の文字列。項目ごとに文字の種類をそろえ、項目のあいだは空白でつなぐ。
 * 入力は normalizeForFilter で空白を除くので、項目の境目をまたいでは当たらない
 * （読みが「…ひろ」の議員の会派「みらい」が、「ひろみ」に当たらない）
 */
export function filterHaystack(...values: (string | null | undefined)[]): string {
  return values
    .filter((v): v is string => Boolean(v))
    .map(normalizeForFilter)
    .join(" ");
}
