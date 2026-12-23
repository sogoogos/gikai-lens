/**
 * 本文の書体（Noto Sans JP）を、サイトに出てくる字だけに絞る（#111。決定事項10）。
 *
 * 字は、書き出したページ（HTML と、画面があとから読むデータ・スクリプト）から集める。よく出る字と、そのほかの字の
 * 2つに分け、太さ（400・700）ごとに1つずつ、4つのファイルにする。どのページも同じファイルを使うので、
 * 一度読めばほかのページでは読まない。ここにない字（検索の欄に入力した字など）は、端末のフォントで表示される
 */

export const BODY_FONT_FAMILY = "Noto Sans JP";
export const BODY_FONT_WEIGHTS = [400, 700] as const;
/** この割合以上のページに出る字を「よく出る字」にする */
const COMMON_SHARE = 0.05;

/** HTML の、画面に出る字（スクリプト・スタイルを除き、属性の値を含む） */
export function charsOfHtml(html: string): Set<string> {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)));
  return new Set(text);
}

/** JSON・スクリプトの中の字（\u の書き方を含む） */
export function charsOfCode(code: string): Set<string> {
  return new Set(
    code.replace(/\\u([0-9a-f]{4})/gi, (_, h: string) =>
      String.fromCharCode(Number.parseInt(h, 16)),
    ),
  );
}

/** ASCII は Inter で出すので、和文の書体には入れない（書体の並びは global.css の --font-sans） */
const needed = (c: string) => (c.codePointAt(0) ?? 0) > 0x7e;

/** よく出る字と、そのほかの字に分ける（どちらも字の番号の順。同じページなら、いつ作っても同じになる） */
export function splitChars(
  pages: readonly ReadonlySet<string>[],
  others: readonly ReadonlySet<string>[],
): { common: string[]; rest: string[] } {
  const count = new Map<string, number>();
  for (const p of pages) for (const c of p) if (needed(c)) count.set(c, (count.get(c) ?? 0) + 1);
  for (const o of others) for (const c of o) if (needed(c) && !count.has(c)) count.set(c, 0);
  const all = [...count.keys()].sort((a, b) => (a.codePointAt(0) ?? 0) - (b.codePointAt(0) ?? 0));
  const isCommon = (c: string) => (count.get(c) ?? 0) >= pages.length * COMMON_SHARE;
  return { common: all.filter(isCommon), rest: all.filter((c) => !isCommon(c)) };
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
 * @font-face。読み込みは待たない（font-display: optional。決定事項10）。
 * そのほかの字には範囲を書かない（1,000字ほどの範囲で CSS が大きくなるため）。同じ書体では後に書いたものが先に
 * 使われるので、よく出る字だけのページでは、そのほかの字のファイルは読み込まれない
 */
export function fontFaces(
  files: readonly { weight: number; url: string; chars: readonly string[] | null }[],
): string {
  return [...files]
    .sort((a, b) => Number(a.chars !== null) - Number(b.chars !== null))
    .map(
      ({ weight, url, chars }) =>
        `@font-face{font-family:"${BODY_FONT_FAMILY}";font-style:normal;font-display:optional;font-weight:${weight};src:url(${url}) format("woff2")${chars ? `;unicode-range:${unicodeRange(chars)}` : ""}}`,
    )
    .join("");
}
