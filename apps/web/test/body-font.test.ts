import { describe, expect, it } from "vitest";
import {
  charsOfCode,
  charsOfHtml,
  charsOfInlineCode,
  fontFaces,
  inUnicodeRange,
  splitChars,
  unicodeRange,
} from "../src/lib/body-font.ts";

describe("本文の書体を、サイトに出てくる字だけに絞る（#111）", () => {
  it("HTML から字を集める（属性・文字参照を含み、スクリプトとスタイルは除く）", () => {
    const c = charsOfHtml(
      `<p title="題">本文&#x9ad9;&#39640;</p><script>const 変 = 1</script><style>/* 飾 */</style>`,
    );
    for (const x of "題本文髙高") expect(c).toContain(x);
    for (const x of "変飾") expect(c).not.toContain(x);
  });

  it("データとスクリプトは、\\u の書き方の字も集める", () => {
    expect(charsOfCode(`{"a":"\\u9ad9橋"}`)).toEqual(new Set([...'{"a:髙橋}']));
  });

  it("トップの字と1%以上のページの字、そのほかのページの字、データだけの字に分ける。ASCII は入れない", () => {
    const pages = Array.from(
      { length: 200 },
      (_, i) => new Set([..."あA", ...(i < 2 ? "議" : ""), ...(i < 1 ? "稀頂" : "")]),
    );
    expect(splitChars(pages, [new Set([..."外あz"])], new Set([..."頂記B"]))).toEqual({
      // 記 は、ページにはなく、必ず入れる字（CSS に書いた記号など）にだけある
      common: ["あ", "記", "議", "頂"],
      names: ["稀"],
      data: ["外"],
    });
  });

  it("ページの中のスクリプトの字は、別に集める", () => {
    const html = `<p>本文</p><script>x("済")</script><style>a::after{content:"、"}</style>`;
    const c = charsOfInlineCode(html);
    for (const x of "済、") expect(c).toContain(x);
    expect(c).not.toContain("本");
  });

  it("字の番号が unicode-range に入るかを読む", () => {
    const r = "U+20,U+3041-3096, U+20bb7";
    expect([0x20, 0x3041, 0x3096, 0x20bb7].every((c) => inUnicodeRange(r, c))).toBe(true);
    expect([0x21, 0x3040, 0x3097].some((c) => inUnicodeRange(r, c))).toBe(false);
  });

  it("続きの番号をまとめた unicode-range を書く", () => {
    expect(unicodeRange(["あ", "ぃ", "い", "議"])).toBe("U+3042-3044,U+8b70");
  });

  it("@font-face に字の範囲を書き、読み込みは待たない", () => {
    expect(fontFaces([{ weight: 400, url: "/c.woff2", chars: ["あ", "い"] }])).toBe(
      '@font-face{font-family:"Noto Sans JP";font-style:normal;font-display:optional;font-weight:400;src:url(/c.woff2) format("woff2");unicode-range:U+3042,U+3044}',
    );
  });
});
