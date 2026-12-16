/** Atom フィード（RFC 4287）の文字列を作る（純粋な関数。決定事項36） */

export interface AtomEntry {
  /** 変わらない ID（tag URI） */
  id: string;
  title: string;
  url: string;
  /** YYYY-MM-DD（日本時間のその日の0時として書く） */
  date: string;
  /** 本文（HTML） */
  html: string;
  /** 分類（公式の資料の変更・議会レンズの訂正） */
  category: string;
}

export interface AtomFeed {
  id: string;
  title: string;
  subtitle: string;
  /** フィードのもとのページ */
  url: string;
  /** フィード自身の URL */
  selfUrl: string;
  author: string;
  /** 項目がないときの更新日 */
  fallbackDate: string;
  entries: AtomEntry[];
}

/** XML に書けない制御文字を除き、記号を置き換える */
export const xmlText = (s: string): string =>
  s
    // biome-ignore lint/suspicious/noControlCharactersInRegex: XML 1.0 で使えない文字を除く
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const at = (date: string) => `${date}T00:00:00+09:00`;

export function atomXml(f: AtomFeed): string {
  const updated =
    f.entries
      .map((e) => e.date)
      .sort()
      .at(-1) ?? f.fallbackDate;
  const entries = f.entries.map(
    (e) => `  <entry>
    <id>${xmlText(e.id)}</id>
    <title>${xmlText(e.title)}</title>
    <link rel="alternate" type="text/html" href="${xmlText(e.url)}"/>
    <updated>${at(e.date)}</updated>
    <category term="${xmlText(e.category)}"/>
    <content type="html">${xmlText(e.html)}</content>
  </entry>`,
  );
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="ja">
  <id>${xmlText(f.id)}</id>
  <title>${xmlText(f.title)}</title>
  <subtitle>${xmlText(f.subtitle)}</subtitle>
  <link rel="alternate" type="text/html" href="${xmlText(f.url)}"/>
  <link rel="self" type="application/atom+xml" href="${xmlText(f.selfUrl)}"/>
  <updated>${at(updated)}</updated>
  <author><name>${xmlText(f.author)}</name></author>
${entries.join("\n")}${entries.length > 0 ? "\n" : ""}</feed>
`;
}

/** 本文の HTML の中の、サイトの中のパス（href="/…"）を、完全な URL にする（フィードはサイトの外で読まれるため） */
export const absoluteLinks = (html: string, siteUrl: string): string =>
  html.replace(/href="\/(?!\/)/g, `href="${siteUrl.replace(/\/$/, "")}/`);
