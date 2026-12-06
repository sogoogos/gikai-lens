import { describe, expect, it } from "vitest";
import { readCfb } from "../src/util/cfb.ts";
import { readSpreadsheet, readXls } from "../src/util/xls.ts";
import { readXlsx } from "../src/util/xlsx.ts";
import { concat, f64, makeCfb, narrow, rec, u16, u32, wide } from "./fixtures/xls.ts";

// 架空の値だけで作った BIFF8 のブック
function workbook(padding: number): Uint8Array {
  const sheetName = "第1区";
  const boundsheet = (pos: number, kind: number, name: string) =>
    rec(0x0085, u32(pos), [0, kind, name.length, 1], wide(name));
  // 共有文字列：2つ目は途中で CONTINUE に分かれ、続きは1バイトの文字
  const sst = rec(0x00fc, u32(3), u32(3), u16(2), [1], wide("架空"), u16(5), [1], wide("見本"));
  const cont = rec(0x003c, [0], narrow("ABC"), u16(1), [0], narrow("x"));
  const pad = padding > 0 ? [rec(0x00e1, new Uint8Array(padding))] : [];
  const globalsWithout = (pos: number) =>
    concat([
      rec(0x0809, u16(0x0600), u16(0x0005), u32(0), u32(0)),
      boundsheet(pos, 0, sheetName),
      boundsheet(0, 2, "グラフ"),
      sst,
      cont,
      ...pad,
      rec(0x000a),
    ]);
  const pos = globalsWithout(0).length;
  const rk = (n: number) => u32(n);
  const sheet = concat([
    rec(0x0809, u16(0x0600), u16(0x0010), u32(0), u32(0)),
    rec(0x00fd, u16(0), u16(0), u16(0), u32(0)), // A1 = 架空
    rec(0x00fd, u16(0), u16(2), u16(0), u32(1)), // C1 = 見本ABC
    rec(0x0203, u16(2), u16(1), u16(0), f64(1234.5)), // B3
    rec(0x027e, u16(2), u16(2), u16(0), rk((7 << 2) | 2)), // C3 = 7（整数）
    rec(0x027e, u16(3), u16(0), u16(0), rk((1234 << 2) | 3)), // A4 = 12.34（整数÷100）
    rec(0x00bd, u16(4), u16(0), u16(0), rk((1 << 2) | 2), u16(0), rk((2 << 2) | 2), u16(1)), // A5:B5
    rec(0x0006, u16(5), u16(0), u16(0), [0, 0, 0, 0, 0, 0, 0xff, 0xff], u16(0), u32(0)), // A6 = 文字列の式
    rec(0x0207, u16(4), [1], wide("式の結果")),
    rec(0x0006, u16(5), u16(1), u16(0), f64(3.5), u16(0), u32(0)), // B6 = 3.5
    rec(0x0204, u16(6), u16(0), u16(0), u16(3), [1], wide("ラベル")), // A7
    rec(0x000a),
  ]);
  return concat([globalsWithout(pos), sheet]);
}

const expected = [
  {
    name: "第1区",
    rows: [
      ["架空", null, "見本ABC"],
      [null, null, null],
      [null, 1234.5, 7],
      [12.34, null, null],
      [1, 2, null],
      ["式の結果", 3.5, null],
      ["ラベル", null, null],
    ],
  },
];

describe("複合ファイル", () => {
  it("小さいストリームはミニストリームから、大きいストリームは通常のセクタから読む", () => {
    const small = new Uint8Array([1, 2, 3]);
    const large = new Uint8Array(5000).map((_, i) => i % 251);
    const streams = readCfb(
      makeCfb([
        ["Small", small],
        ["Large", large],
      ]),
    );
    expect(streams.get("Small")).toEqual(small);
    expect(streams.get("Large")).toEqual(large);
  });
  it("複合ファイルでなければ止める", () => {
    expect(() => readCfb(new Uint8Array(600))).toThrow("複合ファイル");
  });
});

describe("旧形式の Excel（.xls）", () => {
  it("共有文字列（途中で分かれたものを含む）・数値・RK・MULRK・式の結果・LABEL を読む", () => {
    expect(readXls(makeCfb([["Workbook", workbook(0)]]))).toEqual(expected);
  });
  it("ブックが大きくても同じ（通常のセクタ）。グラフのシートは読まない", () => {
    expect(readXls(makeCfb([["Workbook", workbook(4200)]]))).toEqual(expected);
  });
  it("BIFF5 以前は読まない", () => {
    expect(() => readXls(makeCfb([["Book", new Uint8Array(10)]]))).toThrow("BIFF5");
  });
  it("中身で .xls と .xlsx を見分ける", () => {
    expect(readSpreadsheet(makeCfb([["Workbook", workbook(0)]]), readXlsx)).toEqual(expected);
    expect(() => readSpreadsheet(new Uint8Array([1, 2, 3]), readXlsx)).toThrow("表計算");
  });
});
