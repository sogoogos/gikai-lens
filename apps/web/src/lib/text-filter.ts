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
