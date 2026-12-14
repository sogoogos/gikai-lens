/**
 * ビルドの後処理で、CSP の meta を head の先頭（<meta charset> のすぐ後ろ）へ移す（#56。ブラウザでは使わない）。
 *
 * meta で出した CSP は、その meta より後ろにある要素にだけ効く。Astro は CSP の meta を、head に差し込む
 * スタイルなどの先頭、つまり head の最後に出す（7.4 で確認。置き場所を変える設定はない）。そのままでは
 * title・meta・JSON-LD（components/Seo.astro）や解析のスクリプト（layouts/Base.astro）が CSP より前に来て、
 * head に差し込みの経路ができたときに CSP が働かない。
 *
 * <meta charset> は先頭の 1024 バイトに入っていなければならないので、CSP の meta（1024 バイトより長い）はその後ろに置く。
 */

const CSP_META = /<meta http-equiv="content-security-policy" content="[^"]*">/g;
const HEAD_START = /^<!DOCTYPE html><html\b[^>]*><head><meta charset="utf-8">/i;

/**
 * CSP の meta を <meta charset> のすぐ後ろへ移した HTML を返す（すでにそこにあれば、そのまま返す）。
 * CSP の meta がちょうど1つ head の中にない、または head が <meta charset> で始まらないときは、
 * 移さずに止める（CSP が効かないページを出さないため）
 */
export function moveCspMetaFirst(html: string): string {
  const metas = html.match(CSP_META) ?? [];
  if (metas.length !== 1) {
    throw new Error(`CSP の meta が ${metas.length} 個ある（ちょうど1つのはず）`);
  }
  const meta = metas[0] as string;
  const at = html.indexOf(meta);
  const headEnd = html.indexOf("</head>");
  if (headEnd === -1 || at > headEnd) throw new Error("CSP の meta が head の中にない");
  const start = HEAD_START.exec(html)?.[0];
  if (!start) throw new Error("head が <meta charset> で始まっていない");
  if (at === start.length) return html;
  const without = html.slice(0, at) + html.slice(at + meta.length);
  return start + meta + without.slice(start.length);
}

/**
 * ページが外から読み込むスクリプトのうち、CSP の script-src に配信元が入っていないもの（配信元の一覧）。
 * 解析のビーコンは、スクリプトを出す条件（lib/data.ts の analyticsEnabled）と、script-src に配信元を入れる条件
 * （astro.config.mjs の analytics）が別々に書かれている。ずれると本番でだけ黙って止まるので、ビルドで確かめる
 */
export function scriptOriginsNotInCsp(html: string): string[] {
  const content =
    /<meta http-equiv="content-security-policy" content="([^"]*)">/.exec(html)?.[1] ?? "";
  const scriptSrc =
    content
      .split(";")
      .map((d) => d.trim().split(/\s+/))
      .find((d) => d[0] === "script-src")
      ?.slice(1) ?? [];
  const missing = new Set<string>();
  for (const m of html.matchAll(/<script\b[^>]*\ssrc="(https?:\/\/[^"]+)"/g)) {
    const origin = new URL(m[1] as string).origin;
    if (!scriptSrc.includes(origin)) missing.add(origin);
  }
  return [...missing];
}
