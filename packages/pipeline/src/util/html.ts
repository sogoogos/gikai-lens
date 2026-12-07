/** 公式サイトの表を読むための最小限の HTML 処理（整った表だけを対象にする） */

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** 置き換えの文字（U+FFFD） */
const REPLACEMENT = String.fromCodePoint(0xfffd);

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
      // HTML の決まりと同じ：0・サロゲート（0xD800〜0xDFFF）・範囲の外の番号は、置き換えの文字（U+FFFD）にする
      // （String.fromCodePoint は、範囲の外では例外になり、サロゲートでは片割れの文字を作る）
      const valid =
        Number.isInteger(code) &&
        code > 0 &&
        code <= 0x10ffff &&
        !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : REPLACEMENT;
    }
    return NAMED[e.toLowerCase()] ?? all;
  });
}

/** タグを除き、実体参照を戻し、前後と連続する空白（全角を含む）を詰める */
export function cellText(html: string): string {
  return decodeEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, ""))
    .replace(/[\s　]+/g, " ")
    .trim();
}

/**
 * 見出し（caption）で表を探し、tbody の各行のセル（td）の文字を返す。
 * 見つからない・複数あるときは例外（ページの作りが変わったことに気づくため）。
 */
export function tableRowsByCaption(html: string, caption: string): string[][] {
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)]
    .map((m) => m[1] ?? "")
    .filter(
      (t) => cellText(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i.exec(t)?.[1] ?? "") === caption,
    );
  if (tables.length !== 1)
    throw new Error(`見出し「${caption}」の表が ${tables.length} 個あります`);
  const body = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i.exec(tables[0] ?? "")?.[1] ?? "";
  return [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) =>
    [...(r[1] ?? "").matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => cellText(c[1] ?? "")),
  );
}
