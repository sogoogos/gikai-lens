import { describe, expect, it } from "vitest";
import { cellRef, readXlsx } from "../src/util/xlsx.ts";
import { makeZip } from "./fixtures/zip.ts";

// 表計算ソフトが書き出すのと同じ構成の、最小限の xlsx（中身は架空）
const xlsx = (sheetXml: string[], shared: string[]) =>
  makeZip([
    {
      name: "xl/workbook.xml",
      method: 8,
      text: `<workbook xmlns:r="r"><sheets>${sheetXml
        .map((_, i) => `<sheet name="第${i + 1}区" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      method: 8,
      text: `<Relationships>${sheetXml
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="ws" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join("")}</Relationships>`,
    },
    {
      name: "xl/sharedStrings.xml",
      method: 0,
      text: `<sst>${shared.map((s) => `<si>${s}</si>`).join("")}</sst>`,
    },
    ...sheetXml.map((x, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      method: 8 as const,
      text: `<worksheet><sheetData>${x}</sheetData></worksheet>`,
    })),
  ]);

describe("xlsx の読み取り", () => {
  it("セルの位置", () => {
    expect(cellRef("A1")).toEqual({ col: 0, row: 0 });
    expect(cellRef("AB12")).toEqual({ col: 27, row: 11 });
    expect(() => cellRef("1A")).toThrow();
  });

  it("共有文字列・数値・その場の文字列を読み、空きは null で埋める", () => {
    const book = xlsx(
      [
        `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>
         <row r="3"><c r="B3"><v>1234.5</v></c><c r="C3" t="inlineStr"><is><t>架空&amp;町</t></is></c></row>`,
        `<row r="1"><c r="A1" t="str"><v>式の結果</v></c><c r="B1" s="1"/></row>`,
      ],
      ["<t>候補者名</t>", "<r><t>見本</t></r><r><t>　太郎</t></r><rPh><t>みほん</t></rPh>"],
    );
    const sheets = readXlsx(book);
    expect(sheets.map((s) => s.name)).toEqual(["第1区", "第2区"]);
    expect(sheets[0]?.rows).toEqual([
      ["候補者名", null, "見本　太郎"],
      [null, null, null],
      [null, 1234.5, "架空&町"],
    ]);
    expect(sheets[1]?.rows).toEqual([["式の結果"]]);
  });
});
