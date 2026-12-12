/**
 * ビルドの後処理で、出力した HTML から検索の題名の索引の1件を読む（#109。ブラウザでは使わない）。
 * ページは <main data-search-entry="{JSON}" data-pagefind-filter="u:{URL}"> を書き出す（layouts/Base.astro）
 */
import type { PageSearchEntry } from "./search-titles.ts";

/** 属性の値の文字参照を戻す（Astro が書き出す形：&quot; &#34; &#39; &#x27; &lt; &gt; &amp;） */
export const unescapeAttr = (s: string) =>
  s
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/**
 * HTML の <main> から、索引の1件と、Pagefind の絞り込みに使う URL（data-pagefind-filter の u）を読む。
 * 書き出しがなければ null（文書のページなど、題名の索引に載せないページ）
 */
export function searchEntryFromHtml(
  html: string,
): { entry: PageSearchEntry; filterUrl: string | null } | null {
  const main = /<main\b[^>]*>/.exec(html)?.[0];
  const raw = main && /\sdata-search-entry="([^"]*)"/.exec(main)?.[1];
  if (!main || raw === undefined) return null;
  const filter = /\sdata-pagefind-filter="u:([^"]*)"/.exec(main)?.[1];
  return {
    entry: JSON.parse(unescapeAttr(raw)) as PageSearchEntry,
    filterUrl: filter === undefined ? null : unescapeAttr(filter),
  };
}
