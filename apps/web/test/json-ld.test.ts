import { describe, expect, it } from "vitest";
import { jsonLdText } from "../src/lib/json-ld.ts";

describe("jsonLdText", () => {
  const breadcrumb = (name: string) => ({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [{ "@type": "ListItem", position: 1, name }],
  });

  it("値の中の </script> で script 要素が閉じない", () => {
    const text = jsonLdText(breadcrumb("仮置</script><script>alert(1)</script> 二郎"));
    expect(text).not.toContain("<");
    expect(text.toLowerCase()).not.toContain("</script");
  });

  it("コメントの始まり（<!--）も残さない", () => {
    expect(jsonLdText(breadcrumb("<!-- <script>"))).not.toContain("<");
  });

  it("JSON として読み戻すと元の値と同じ", () => {
    const value = breadcrumb("A<B & </SCRIPT> \\u003c 「架空」");
    expect(JSON.parse(jsonLdText(value))).toEqual(value);
  });

  it("「<」のない値は JSON.stringify と同じ", () => {
    const value = breadcrumb("架空の議員 No.1");
    expect(jsonLdText(value)).toBe(JSON.stringify(value));
  });

  it("JSON にできない値は、分かるエラーにする", () => {
    expect(() => jsonLdText(undefined as never)).toThrow("JSON-LD にできない値");
  });
});
