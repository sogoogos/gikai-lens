import { describe, expect, it } from "vitest";
import { moveCspMetaFirst, scriptOriginsNotInCsp } from "../src/lib/csp-meta.ts";

const START = '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">';
const CSP =
  "<meta http-equiv=\"content-security-policy\" content=\"default-src 'self'; script-src 'self' 'sha256-abc='\">";
const SEO =
  '<title>架空の議員 No.1｜議会レンズ</title><script type="application/ld+json">{"@type":"WebSite"}</script>';
const STYLE = '<link rel="stylesheet" href="/_astro/a.css"><style>.x{}</style>';
const BODY = "<body><main>本文</main></body></html>";

describe("CSP の meta を head の先頭へ移す（#56）", () => {
  it("head の最後にある CSP の meta を、<meta charset> のすぐ後ろへ移す", () => {
    const html = `${START}<meta name="viewport" content="width=device-width">${SEO}${CSP}${STYLE}</head>${BODY}`;
    expect(moveCspMetaFirst(html)).toBe(
      `${START}${CSP}<meta name="viewport" content="width=device-width">${SEO}${STYLE}</head>${BODY}`,
    );
  });

  it("すでに先頭にあれば、そのまま返す（2回かけても変わらない）", () => {
    const html = `${START}${SEO}${CSP}${STYLE}</head>${BODY}`;
    const once = moveCspMetaFirst(html);
    expect(moveCspMetaFirst(once)).toBe(once);
  });

  it("CSP の meta がない、または2つあるときは止める", () => {
    expect(() => moveCspMetaFirst(`${START}${SEO}</head>${BODY}`)).toThrow("0 個");
    expect(() => moveCspMetaFirst(`${START}${CSP}${SEO}${CSP}</head>${BODY}`)).toThrow("2 個");
  });

  it("CSP の meta が head の外にあるとき、head が <meta charset> で始まらないときは止める", () => {
    expect(() => moveCspMetaFirst(`${START}${SEO}</head><body>${CSP}</body></html>`)).toThrow(
      "head の中にない",
    );
    expect(() =>
      moveCspMetaFirst(`<!DOCTYPE html><html lang="ja"><head>${SEO}${CSP}</head>${BODY}`),
    ).toThrow("<meta charset>");
  });
});

describe("外から読み込むスクリプトの配信元が CSP の script-src にあるか", () => {
  const page = (scriptSrc: string, scripts: string) =>
    `${START}<meta http-equiv="content-security-policy" content="default-src 'self'; script-src ${scriptSrc}; connect-src 'self' https://static.example.test">${SEO}${scripts}</head>${BODY}`;
  const BEACON = '<script defer src="https://static.example.test/beacon.min.js"></script>';

  it("配信元が script-src にあれば空", () => {
    expect(scriptOriginsNotInCsp(page("'self' https://static.example.test", BEACON))).toEqual([]);
    expect(scriptOriginsNotInCsp(page("'self'", '<script src="/_astro/a.js"></script>'))).toEqual(
      [],
    );
  });

  it("script-src にない配信元を返す（ほかの指示にあっても数えない）", () => {
    expect(scriptOriginsNotInCsp(page("'self' 'sha256-abc='", BEACON))).toEqual([
      "https://static.example.test",
    ]);
  });
});
