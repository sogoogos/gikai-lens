import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { classifyTown, parseUtfKenAll } from "../src/sources/japanpost.ts";
import { parseCsv } from "../src/util/csv.ts";
import { readZip } from "../src/util/zip.ts";

/** テスト用の最小限の ZIP を作る（method 0 = 無圧縮、8 = deflate） */
function makeZip(files: { name: string; text: string; method: 0 | 8 }[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const data = enc.encode(f.text);
    const comp = f.method === 8 ? new Uint8Array(deflateRawSync(data)) : data;
    const name = enc.encode(f.name);
    const crc = crc32(data) >>> 0;
    const local = new Uint8Array(30 + name.length + comp.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, f.method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, comp.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(comp, 30 + name.length);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, f.method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const cdSize = centrals.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let p = 0;
  for (const part of [...locals, ...centrals, eocd]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

describe("readZip", () => {
  it("無圧縮と deflate のファイルを展開する", () => {
    const zip = makeZip([
      { name: "a.txt", text: "hello", method: 0 },
      { name: "B.CSV", text: "日本語,テキスト\r\n".repeat(50), method: 8 },
    ]);
    const entries = readZip(zip);
    expect(entries.map((e) => e.name)).toEqual(["a.txt", "B.CSV"]);
    expect(new TextDecoder().decode(entries[1]?.data)).toBe("日本語,テキスト\r\n".repeat(50));
  });
  it("壊れたデータは CRC で検出する", () => {
    const zip = makeZip([{ name: "a.txt", text: "hello", method: 0 }]);
    zip[30 + "a.txt".length] = "j".charCodeAt(0);
    expect(() => readZip(zip)).toThrow("CRC");
  });
  it("ZIP でなければ失敗する", () => {
    expect(() => readZip(new TextEncoder().encode("not a zip file at all, just text"))).toThrow();
  });
});

describe("parseCsv", () => {
  it('引用符・引用符内のカンマと改行・""・CRLF・BOM を扱う', () => {
    const text = '﻿a,"b,c","d""e"\r\n1,"2\r\n3",\r\n';
    expect(parseCsv(text)).toEqual([
      ["a", "b,c", 'd"e'],
      ["1", "2\r\n3", ""],
    ]);
  });
  it("引用符が閉じていなければ失敗する", () => {
    expect(() => parseCsv('a,"b')).toThrow();
  });
});

// 実データと同じ形式の架空の行（架空県・見本市など）
const FIXTURE = [
  '99101,"990  ","9900000","カクウケン","ミホンシ","イカニケイサイガナイバアイ","架空県","見本市","以下に掲載がない場合",0,0,0,0,0,0',
  '99101,"990  ","9900042","カクウケン","ミホンシ","オオドオリ（１－９チョウメ）","架空県","見本市","大通（１～９丁目）",1,0,1,0,0,0',
  '99101,"990  ","9900043","カクウケン","ミホンシ","サクラマチ","架空県","見本市","桜町",0,0,1,0,0,0',
  '99362,"99902","9990201","カクウケン","レイダイソン","レイダイソンイチエン","架空県","例題村","例題村一円",0,0,0,0,0,0',
  '99441,"99801","9980100","カクウケン","モギグンタメシチョウ","タメシチョウノツギニバンチガクルバアイ","架空県","模擬郡試町","試町の次に番地がくる場合",0,0,0,0,0,0',
  '99442,"99802","9980200","カクウケン","モギグンミホンチョウ","イチエン","架空県","模擬郡見本町","一円",0,0,0,0,0,0',
].join("\r\n");

describe("parseUtfKenAll", () => {
  const towns = parseUtfKenAll(`${FIXTURE}\r\n`);

  it("1行を1つの町域として読み、都道府県コードを取り出す", () => {
    expect(towns).toHaveLength(6);
    expect(towns[0]).toMatchObject({
      postalCode: "9900000",
      municipalityCode: "99101",
      prefCode: "99",
      prefName: "架空県",
      municipalityName: "見本市",
    });
  });
  it("町域の種類を見分ける", () => {
    expect(towns.map((t) => t.kind)).toEqual([
      "other",
      "named",
      "named",
      "whole",
      "banchi",
      "named",
    ]);
  });
  it("括弧の注記を分ける", () => {
    expect(towns[1]).toMatchObject({
      town: "大通",
      townNote: "１～９丁目",
      multiPostal: true,
      chome: true,
    });
    expect(towns[2]).toMatchObject({ town: "桜町", townNote: null });
  });
  it("町域名そのものが「一円」の大字は、全域とみなさない", () => {
    expect(towns[5]).toMatchObject({ kind: "named", town: "一円" });
    expect(classifyTown("一円", "模擬郡見本町").kind).toBe("named");
  });
  it("列の数が違えば失敗する", () => {
    expect(() => parseUtfKenAll('99101,"990  ","9900000"')).toThrow("列の数");
  });
});
