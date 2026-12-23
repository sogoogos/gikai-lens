import { describe, expect, it } from "vitest";
import {
  charsOfCode,
  charsOfHtml,
  fontFaces,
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

  it("20ページに1ページ以上に出る字を、よく出る字にする。データだけの字は、そのほか。ASCII は入れない", () => {
    const pages = Array.from(
      { length: 40 },
      (_, i) => new Set([..."あA", ...(i < 2 ? "議" : ""), ...(i < 1 ? "稀" : "")]),
    );
    expect(splitChars(pages, [new Set([..."外あz"])])).toEqual({
      common: ["あ", "議"],
      rest: ["外", "稀"],
    });
  });

  it("続きの番号をまとめた unicode-range を書く", () => {
    expect(unicodeRange(["あ", "ぃ", "い", "議"])).toBe("U+3042-3044,U+8b70");
  });

  it("よく出る字の @font-face を後に書く（先に使われるように）。読み込みは待たない", () => {
    const css = fontFaces([
      { weight: 400, url: "/c.woff2", chars: ["あ"] },
      { weight: 400, url: "/r.woff2", chars: null },
    ]);
    expect(css.indexOf("/r.woff2")).toBeLessThan(css.indexOf("/c.woff2"));
    expect(css.match(/font-display:optional/g)).toHaveLength(2);
    expect(css.match(/unicode-range/g)).toHaveLength(1);
  });
});
