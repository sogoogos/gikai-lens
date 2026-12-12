import { describe, expect, it } from "vitest";
import { searchEntryFromHtml, unescapeAttr } from "../src/lib/search-entry-html.ts";

describe("出力した HTML から検索の題名の索引の1件を読む", () => {
  it("属性の文字参照を戻して JSON として読み、絞り込みの URL も読む", () => {
    const entry = {
      title: `架空 "一郎" <A&B> 'x'`,
      sub: "衆議院議員（甲、架空県第1区）",
      keys: ["架空 一郎"],
    };
    const attr = JSON.stringify(entry)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/'/g, "&#39;");
    const html = `<html><body><main id="main" data-pagefind-body="" data-search-entry="${attr}" data-pagefind-filter="u:/kokkai/shugiin/members/m1-x/"><h1>x</h1></main></body></html>`;
    expect(searchEntryFromHtml(html)).toEqual({
      entry,
      filterUrl: "/kokkai/shugiin/members/m1-x/",
    });
  });

  it("書き出しのないページは null。main の外の属性は読まない", () => {
    expect(
      searchEntryFromHtml(`<main id="main" data-pagefind-body=""><p>文書</p></main>`),
    ).toBeNull();
    expect(
      searchEntryFromHtml(`<main id="main"></main><div data-search-entry="{}"></div>`),
    ).toBeNull();
  });

  it("文字参照の戻し方（&amp; は最後に戻す）", () => {
    expect(unescapeAttr("&amp;quot; &#34; &#x27; &lt;&gt;")).toBe(`&quot; " ' <>`);
  });
});
