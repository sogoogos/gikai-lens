import { describe, expect, it } from "vitest";
import { readPdf, UNREADABLE } from "../src/util/pdf.ts";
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

  it("Unicode に対応づけられない字・対応先が空の字は、捨てずに U+FFFD として返す", () => {
    const pdf = makePdf({
      ...simple([
        // 0063 は ToUnicode にない文字コード
        "BT /F1 10 Tf 50 700 Td <00010063> Tj ET",
        // 1バイトのフォントで ToUnicode がなく、ASCII でない文字コード
        "BT /F2 10 Tf 50 600 Td <41C0> Tj ET",
        // 0064 は ToUnicode の対応先が空
        "BT /F1 10 Tf 50 500 Td <00640002> Tj ET",
      ]),
      extraBfchar: ["<0064> <>"],
    });
    const pages = readPdf(pdf);
    expect(pages.map((p) => p.glyphs.map((g) => g.text))).toEqual([
      ["架", UNREADABLE],
      ["A", UNREADABLE],
      [UNREADABLE, "空"],
    ]);
  });
});

describe("PDF の書き方の違い（第45〜50回の速報結果）", () => {
  it("Shift_JIS（90ms-RKSJ-H）は、1バイトと2バイトの字が混ざっていても読む（第24回参院選）", () => {
    // 「架A空1」＝ 89CB 41 8BF3 31。幅は、全角が1000、半角が500
    const [page] = readPdf(
      makePdf({
        pages: ["BT /F1 10 Tf 100 700 Td <89CB418BF331> Tj ET"],
        chars: ["あ"],
        encoding: "90ms-RKSJ-H",
      }),
    );
    expect(page?.glyphs.map((g) => [g.text, g.x])).toEqual([
      ["架", 100],
      ["A", 110],
      ["空", 115],
      ["1", 125],
    ]);
  });

  it("CMap の見出しの辞書が閉じていなくても、対応の部分（bfchar など）を読む", () => {
    const pdf = makePdf({
      ...simple([`BT /F1 10 Tf 50 700 Td ${code("架空")} Tj ET`]),
      cmapHeader:
        "CIDSystemInfo <</Registry (Kakuu) /Ordering (Kakuu) /Supplement 0\n/CMapName /Kakuu def",
    });
    expect(readPdf(pdf)[0]?.glyphs.map((g) => g.text)).toEqual(["架", "空"]);
  });

  it("CMap に終わりのない begin がたくさんあっても、長さに比例した時間で読む", () => {
    const pdf = makePdf({
      ...simple([`BT /F1 10 Tf 50 700 Td ${code("架")} Tj ET`]),
      cmapHeader: "1 beginbfrange\n".repeat(50_000),
    });
    const t = Date.now();
    expect(readPdf(pdf)[0]?.glyphs.map((g) => g.text)).toEqual(["架"]);
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it("q・Q で、変換行列だけでなくフォントなどの文字の状態も戻す", () => {
    const pdf = makePdf(
      simple([
        [
          "BT /F2 10 Tf 50 700 Td (A) Tj ET",
          `q BT /F1 10 Tf 50 650 Td ${code("架")} Tj ET Q`,
          // Q のあとは F2（1バイト）に戻る
          "BT 50 600 Td (B) Tj ET",
        ].join("\n"),
      ]),
    );
    expect(readPdf(pdf)[0]?.glyphs.map((g) => g.text)).toEqual(["A", "架", "B"]);
  });
});

const latin1 = (pdf: Uint8Array) => Buffer.from(pdf).toString("latin1");

/** バイト列のまま文字列を置き換える。置き換えた位置より後ろにある相互参照（startxref）の位置をずらす */
function patch(pdf: Uint8Array, from: string, to: string): Uint8Array {
  const text = latin1(pdf);
  expect(text).toContain(from);
  const at = text.indexOf(from);
  const shift = to.length - from.length;
  const out = text
    .replace(from, to)
    .replace(/startxref\n(\d+)/, (m, n: string) =>
      Number(n) > at ? `startxref\n${Number(n) + shift}` : m,
    );
  return new Uint8Array(Buffer.from(out, "latin1"));
}

describe("壊れた PDF で止まらなくならない（上限）", () => {
  const page = `BT /F1 10 Tf 50 700 Td ${code("架空県")} Tj ET`;

  it("相互参照表の件数が残りのバイトより多ければ、すぐ止める", () => {
    const pdf = makePdf(simple([page]));
    const m = /xref\n0 (\d+)\n/.exec(latin1(pdf));
    expect(m).not.toBeNull();
    const broken = patch(pdf, m?.[0] ?? "", "xref\n0 999999999999\n");
    expect(() => readPdf(broken)).toThrow("相互参照表の件数");
  });

  it("相互参照ストリームの W がすべて 0、オブジェクトストリームの件数が大きすぎるときは止める", () => {
    const pdf = makePdf({ ...simple([page]), compress: true, xrefStream: true });
    expect(() => readPdf(patch(pdf, "/W [1 4 2]", "/W [0 0 0]"))).toThrow("W が読めない");
    const n = /\/N (\d+) /.exec(latin1(pdf))?.[0] ?? "";
    expect(() => readPdf(patch(pdf, n, "/N 999999999 "))).toThrow("オブジェクトストリームの件数");
  });

  it("展開したあとの大きさ・文字の数・内容の字句の数が上限を超えたら止める", () => {
    const pdf = makePdf({ ...simple([page]), compress: true });
    expect(readPdf(pdf)[0]?.glyphs).toHaveLength(3);
    expect(() => readPdf(pdf, { streamBytes: 20 })).toThrow("大きすぎる");
    expect(() => readPdf(pdf, { totalBytes: 100 })).toThrow("大きすぎる");
    expect(() => readPdf(pdf, { glyphs: 2 })).toThrow("文字が多すぎる");
    expect(() => readPdf(pdf, { contentTokens: 5 })).toThrow("ページの内容が多すぎる");
    expect(() => readPdf(pdf, { fontCodes: 3 })).toThrow("フォントの文字の対応・幅が多すぎる");
    // 小さな PDF が大きく展開される（1MB の空白を含む内容が、数KB に縮む）
    const bomb = makePdf({ ...simple([`${page}${" ".repeat(2 ** 20)}`]), compress: true });
    expect(bomb.length).toBeLessThan(8192);
    expect(readPdf(bomb)[0]?.glyphs).toHaveLength(3);
    expect(() => readPdf(bomb, { streamBytes: 2 ** 19 })).toThrow("大きすぎる");
  });

  it("ページの木が同じ節を何度も指していれば止める", () => {
    const pdf = makePdf({ ...simple([page]), kids: (ids) => [...ids, ...ids] });
    expect(() => readPdf(pdf)).toThrow("同じ節が2度");
  });
});
