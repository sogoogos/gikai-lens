/**
 * 本文の書体（Noto Sans JP）を、サイトに出てくる字だけに絞る（#111。決定事項10）。
 *
 * 字は、書き出したページ（HTML と、画面があとから読むデータ・スクリプト）から集め、太さ（400・700）ごとに3つに分ける。
 *   common：トップページの字と、1%以上のページに出る字。3分の2のページは、これだけで足りる
 *   names：そのほかの、ページに出る字（めずらしい人名・地名の字など）
 *   data：ページにはなく、あとから読むデータにだけある字（郵便番号の検索の町名など）
 * どのページも同じファイルを使うので、一度読めばほかのページでは読まない。ここにない字（検索の欄に入力した字など）は、
 * 端末のフォントで表示される。字が増減したファイルは名前が変わるので、前に来た人も読み直す
 */

export const BODY_FONT_FAMILY = "Noto Sans JP";
export const BODY_FONT_WEIGHTS = [400, 700] as const;
/** この割合以上のページに出る字を「よく出る字」にする */
const COMMON_SHARE = 0.01;

/** HTML の、はじめから画面に出る字（スクリプト・スタイルを除き、属性の値を含む） */
export function charsOfHtml(html: string): Set<string> {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)));
  return new Set(text);
}

/** HTML の中のスクリプトとスタイルに書かれた字（押したあとに出る「コピーしました」など） */
export function charsOfInlineCode(html: string): Set<string> {
  const blocks = html.match(/<(script|style)\b[\s\S]*?<\/\1>/g) ?? [];
  return charsOfCode(blocks.join(""));
}

/** JSON・スクリプトの中の字（\u の書き方を含む） */
export function charsOfCode(code: string): Set<string> {
  return new Set(
    code.replace(/\\u([0-9a-f]{4})/gi, (_, h: string) =>
      String.fromCharCode(Number.parseInt(h, 16)),
    ),
  );
}

/** ASCII は Inter で出すので、和文の書体には入れない（書体の並びは global.css の --font-sans）。字の形がない番号も除く */
const needed = (c: string) =>
  (c.codePointAt(0) ?? 0) > 0x7e && !/[\p{Cs}\p{Variation_Selector}]/u.test(c);

/** 字を3つに分ける（どれも字の番号の順。同じページなら、いつ作っても同じになる） */
export function splitChars(
  pages: readonly ReadonlySet<string>[],
  others: readonly ReadonlySet<string>[],
  /** common に必ず入れる字（はじめに開かれるトップページの字など） */
  entry: ReadonlySet<string>,
): { common: string[]; names: string[]; data: string[] } {
  const count = new Map<string, number>();
  for (const p of pages) for (const c of p) if (needed(c)) count.set(c, (count.get(c) ?? 0) + 1);
  for (const o of [...others, entry])
    for (const c of o) if (needed(c) && !count.has(c)) count.set(c, 0);
  const all = [...count].sort(([a], [b]) => (a.codePointAt(0) ?? 0) - (b.codePointAt(0) ?? 0));
  const groupOf = (c: string, n: number) => {
    if (entry.has(c) || (n > 0 && n >= pages.length * COMMON_SHARE)) return "common";
    return n > 0 ? "names" : "data";
  };
  const pick = (g: string) => all.filter(([c, n]) => groupOf(c, n) === g).map(([c]) => c);
  return { common: pick("common"), names: pick("names"), data: pick("data") };
}

/** 字の番号が、CSS の unicode-range に入るか */
export function inUnicodeRange(range: string, codePoint: number): boolean {
  return range.split(",").some((r) => {
    const [a, b] = r.trim().replace(/^U\+/i, "").split("-");
    const from = Number.parseInt(a ?? "", 16);
    return codePoint >= from && codePoint <= (b ? Number.parseInt(b, 16) : from);
  });
}

/** CSS の unicode-range（続きの番号はまとめる） */
export function unicodeRange(chars: readonly string[]): string {
  const hex = (n: number) => n.toString(16);
  const ranges: [number, number][] = [];
  for (const c of chars) {
    const n = c.codePointAt(0) ?? 0;
    const last = ranges.at(-1);
    if (last && last[1] === n - 1) last[1] = n;
    else ranges.push([n, n]);
  }
  return ranges.map(([a, b]) => (a === b ? `U+${hex(a)}` : `U+${hex(a)}-${hex(b)}`)).join(",");
}

/**
 * @font-face。読み込みは待たない（font-display: optional。決定事項10）。それぞれの字の範囲を書き、ページに出る字の
 * あるファイルだけを読ませる
 */
export function fontFaces(
  files: readonly { weight: number; url: string; chars: readonly string[] }[],
): string {
  return files
    .map(
      ({ weight, url, chars }) =>
        `@font-face{font-family:"${BODY_FONT_FAMILY}";font-style:normal;font-display:optional;font-weight:${weight};src:url(${url}) format("woff2");unicode-range:${unicodeRange(chars)}}`,
    )
    .join("");
}
