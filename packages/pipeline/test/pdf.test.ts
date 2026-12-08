import { describe, expect, it } from "vitest";
import { readPdf } from "../src/util/pdf.ts";
import { makePdf } from "./fixtures/pdf.ts";

// 架空の文字列だけの PDF
const CHARS = ["架", "空", "県", "第", "区"];
const code = (s: string) =>
  `<${[...s].map((ch) => (CHARS.indexOf(ch) + 1).toString(16).padStart(4, "0")).join("")}>`;
const simple = (pages: string[]) => ({ pages, chars: CHARS });

describe("PDF の文字と位置", () => {
  for (const variant of [
    { name: "相互参照表・無圧縮", compress: false, xrefStream: false },
    { name: "相互参照ストリーム・オブジェクトストリーム・圧縮", compress: true, xrefStream: true },
  ]) {
    it(`2バイトの文字コードを ToUnicode で文字にし、幅で次の文字の位置を進める（${variant.name}）`, () => {
      const pdf = makePdf({
        ...simple([`BT /F1 10 Tf 1 0 0 1 50 700 Tm ${code("架空県")} Tj ET`]),
        compress: variant.compress,
        xrefStream: variant.xrefStream,
      });
      const [page] = readPdf(pdf);
      expect(page?.width).toBe(600);
      expect(page?.glyphs.map((g) => [g.text, g.x, g.y, g.size])).toEqual([
        ["架", 50, 700, 10],
        ["空", 60, 700, 10],
        ["県", 70, 700, 10],
      ]);
    });
  }

  it("TJ の数で字間をあけ、cm で拡大し、Td・T* で行を移る", () => {
    const pdf = makePdf(
      simple([
        [
          "BT /F1 10 Tf 1 0 0 1 50 700 Tm",
          `[${code("架")} -1000 ${code("空")}] TJ`,
          `0 -20 Td ${code("県")} Tj`,
          `15 TL T* ${code("第")} Tj`,
          "ET",
          "q 2 0 0 2 0 0 cm BT /F1 5 Tf 10 20 Td",
          `${code("区")} Tj ET Q`,
          // 1バイトのフォント（ToUnicode なし）は、ASCII の文字として読む
          "BT /F2 10 Tf 100 100 Td (AB) Tj ET",
        ].join("\n"),
      ]),
    );
    const g = readPdf(pdf)[0]?.glyphs ?? [];
    expect(g.map((x) => [x.text, x.x, x.y, x.size])).toEqual([
      ["架", 50, 700, 10],
      ["空", 70, 700, 10],
      ["県", 50, 680, 10],
      ["第", 50, 665, 10],
      ["区", 20, 40, 10],
      ["A", 100, 100, 10],
      ["B", 105, 100, 10],
    ]);
  });

  it("ページごとに読む。PDF でないもの・暗号化されたものは読まない", () => {
    const pdf = makePdf(
      simple([
        `BT /F1 10 Tf 10 10 Td ${code("架")} Tj ET`,
        `BT /F1 10 Tf 10 10 Td ${code("空")} Tj ET`,
      ]),
    );
    expect(readPdf(pdf).map((p) => p.glyphs.map((g) => g.text).join(""))).toEqual(["架", "空"]);
    expect(() => readPdf(new TextEncoder().encode("架空の文書"))).toThrow("PDF ではない");
    const text = new TextDecoder("latin1")
      .decode(pdf)
      .replace("/Root 1 0 R", "/Root 1 0 R /Encrypt 99 0 R");
    const enc = Uint8Array.from(text, (c) => c.charCodeAt(0));
    expect(() => readPdf(enc)).toThrow("暗号化");
  });
});
