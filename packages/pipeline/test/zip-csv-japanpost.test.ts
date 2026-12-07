import { describe, expect, it } from "vitest";
import { classifyTown, parseUtfKenAll } from "../src/sources/japanpost.ts";
import { parseCsv } from "../src/util/csv.ts";
import { MAX_ENTRY_BYTES, readZip } from "../src/util/zip.ts";
import { makeZip } from "./fixtures/zip.ts";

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
  it("書かれた大きさを超えて展開しない（大きさを偽った ZIP）", () => {
    const zip = makeZip([{ name: "big.txt", text: "a".repeat(100_000), method: 8 }]);
    const dv = new DataView(zip.buffer);
    let central = -1;
    for (let i = 0; i + 4 <= zip.length; i++) if (dv.getUint32(i, true) === 0x02014b50) central = i;
    dv.setUint32(central + 24, 10, true); // 展開後の大きさを 10 バイトと偽る
    expect(() => readZip(zip)).toThrow("展開できません");
  });
  it("展開後の大きさが上限を超えるものは、展開する前に止める", () => {
    const zip = makeZip([{ name: "huge.txt", text: "a".repeat(1000), method: 8 }]);
    const dv = new DataView(zip.buffer);
    let central = -1;
    for (let i = 0; i + 4 <= zip.length; i++) if (dv.getUint32(i, true) === 0x02014b50) central = i;
    dv.setUint32(central + 24, MAX_ENTRY_BYTES + 1, true);
    expect(() => readZip(zip)).toThrow("上限");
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
