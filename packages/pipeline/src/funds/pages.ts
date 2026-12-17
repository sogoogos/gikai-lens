/**
 * 収支報告書の様式の、見出しと番号の印の見分け（#78・決定事項31・43）。手元の OCR の文字だけを使う純粋な関数。
 * 表の行と罫線を使ったページの見分けは rows.ts。
 */
export type IncomeSection = 3 | 4 | 5 | 6;

const INCOME_HEADINGS: [RegExp, IncomeSection][] = [
  [/機関紙誌の発行その他の事業による収入.{0,2}$/, 3],
  [/借入金.{0,2}$/, 4],
  [/本部又は支部から供与された交付金に係る収入.{0,2}$/, 5],
  [/その他の収入.{0,2}$/, 6],
];

/**
 * ページの上の様式の番号の印（「(その6)」「（その６）」）の番号。なければ null。
 * 「(その13)」「(その10)」のような2けたの番号も読む（収入の項目のページと取り違えないため）
 */
export function pageMarker(text: string): number | null {
  const m = /その\s*([0-9０-９]{1,2})\s*(?:[)）\]」]|$)/.exec(text);
  if (!m?.[1]) return null;
  return Number(m[1].replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)));
}

/**
 * 収入の項目の見出しの行（「(3)機関紙誌の発行その他の事業による収入」）なら、その番号。
 * 番号の括弧は読み違えることがある（「(13)」「(@6)」）ので、見出しの前に5字までの文字を許す（うしろは、汚れの読み違いの2字まで）。
 * 「…による収入のうち特定パーティーの…」（その10）のように続くものは当たらない
 */
export function incomeHeading(text: string): IncomeSection | null {
  for (const [re, n] of INCOME_HEADINGS) {
    const m = re.exec(text);
    if (m && m.index <= 5) return n;
  }
  return null;
}
