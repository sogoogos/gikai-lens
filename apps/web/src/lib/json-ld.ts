/**
 * JSON-LD を `<script type="application/ld+json">` の中に書くための文字列にする。
 *
 * JSON.stringify は「<」をそのまま出す。データ（議員名・会派名など）に「</script>」が入っていると、
 * script 要素がそこで閉じ、続きが HTML として読まれてしまう（スクリプトの差し込み）。
 * 「<」を \u003c と書けば、JSON としての値は同じまま、要素は閉じない。
 */
export function jsonLdText(value: Record<string, unknown>): string {
  // JSON.stringify は、値が undefined・関数のとき（型をごまかして渡したときなど）に undefined を返す
  const json: string | undefined = JSON.stringify(value);
  if (json === undefined) throw new Error("JSON-LD にできない値です（undefined・関数など）");
  return json.replace(/</g, "\\u003c");
}
