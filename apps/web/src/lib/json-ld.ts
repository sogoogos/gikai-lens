/**
 * JSON-LD を `<script type="application/ld+json">` の中に書くための文字列にする。
 *
 * JSON.stringify は「<」をそのまま出す。データ（議員名・会派名など）に「</script>」が入っていると、
 * script 要素がそこで閉じ、続きが HTML として読まれてしまう（スクリプトの差し込み）。
 * 「<」を \u003c と書けば、JSON としての値は同じまま、要素は閉じない。
 */
export function jsonLdText(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}
