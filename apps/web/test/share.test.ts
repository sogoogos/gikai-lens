import { describe, expect, it } from "vitest";
import { pageOwnTitle, shareData, shareTitle, shareUrl, xPostUrl } from "../src/lib/share.ts";

describe("共有の文（#172、決定事項42）", () => {
  it("題名にサイト名を1回だけ付ける", () => {
    expect(shareTitle("架空委員会の委員（40人）｜議会レンズ", "議会レンズ")).toBe(
      "架空委員会の委員（40人）｜議会レンズ",
    );
    expect(shareTitle("架空 一郎（衆議院議員）", "議会レンズ")).toBe(
      "架空 一郎（衆議院議員）｜議会レンズ",
    );
    expect(shareTitle("議会レンズ", "議会レンズ")).toBe("議会レンズ");
  });

  it("カードの題名は、終わりのサイト名だけを除く", () => {
    expect(pageOwnTitle("政党の一覧｜議会レンズ", "議会レンズ")).toBe("政党の一覧");
    expect(pageOwnTitle("議会レンズ｜いろいろな角度から", "議会レンズ")).toBe(
      "議会レンズ｜いろいろな角度から",
    );
  });

  it("X には、題名・URL・ハッシュタグだけを渡す", () => {
    const url = new URL(
      xPostUrl("架空 一郎｜議会レンズ", "https://example.com/m/?a=1,2&b=3", "#ギカレン"),
    );
    expect(url.origin + url.pathname).toBe("https://x.com/intent/tweet");
    expect([...url.searchParams]).toEqual([
      ["text", "架空 一郎｜議会レンズ"],
      ["url", "https://example.com/m/?a=1,2&b=3"],
      ["hashtags", "ギカレン"],
    ]);
    // 空白を + にしない（+ のまま投稿の文に出ることがあるため）
    expect(url.search).not.toContain("+");
  });

  it("端末の共有の画面にも、同じものだけを渡す", () => {
    expect(shareData("架空 一郎｜議会レンズ", "https://example.com/m/", "#ギカレン")).toEqual({
      title: "架空 一郎｜議会レンズ",
      text: "架空 一郎｜議会レンズ #ギカレン",
      url: "https://example.com/m/",
    });
  });
});

describe("共有する URL", () => {
  const base = "https://example.com/kokkai/shugiin/";
  it("決めた条件だけを残し、SNS などが付けた目印やページ内の位置は付けない", () => {
    expect(shareUrl(base, "?fbclid=abc&kaiha=a,b&utm_source=x", ["kaiha"])).toBe(
      `${base}?kaiha=a,b`,
    );
    expect(shareUrl(`${base}#main`, "?fbclid=abc")).toBe(base);
    // もとの URL に付いていても外す
    expect(shareUrl(`${base}?fbclid=abc&kaiha=z`, "?kaiha=a", ["kaiha"])).toBe(`${base}?kaiha=a`);
  });
  it("条件が空なら付けない。順番は決めた順", () => {
    expect(shareUrl(base, "?b=&a=1", ["a", "b"])).toBe(`${base}?a=1`);
    expect(shareUrl(base, "?b=2&a=1", ["a", "b"])).toBe(`${base}?a=1&b=2`);
  });
  it("値に記号が入っていても、URL の形を崩さない", () => {
    const url = new URL(shareUrl(base, `?a=${encodeURIComponent("x&y=1#z")}`, ["a"]));
    expect(url.searchParams.get("a")).toBe("x&y=1#z");
    expect(url.hash).toBe("");
  });
});
