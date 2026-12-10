import { describe, expect, it } from "vitest";
import { readDbfColumn } from "../src/util/dbf.ts";

/** 文字の列だけの小さな dbf を作る（値は Shift_JIS のバイト列で渡す） */
function dbf(fields: [string, number][], records: { deleted?: boolean; values: number[][] }[]) {
  const headerLength = 32 + fields.length * 32 + 1;
  const recordLength = 1 + fields.reduce((n, [, l]) => n + l, 0);
  const buf = new Uint8Array(headerLength + records.length * recordLength);
  const dv = new DataView(buf.buffer);
  dv.setUint32(4, records.length, true);
  dv.setUint16(8, headerLength, true);
  dv.setUint16(10, recordLength, true);
  fields.forEach(([name, length], i) => {
    const at = 32 + i * 32;
    buf.set(new TextEncoder().encode(name), at);
    buf[at + 11] = 0x43; // C
    buf[at + 16] = length;
  });
  buf[headerLength - 1] = 0x0d;
  records.forEach((r, i) => {
    let at = headerLength + i * recordLength;
    buf[at] = r.deleted ? 0x2a : 0x20;
    at += 1;
    fields.forEach(([, length], j) => {
      const v = r.values[j] ?? [];
      buf.fill(0x20, at, at + length);
      buf.set(v, at);
      at += length;
    });
  });
  return buf;
}

const ascii = (s: string) => [...new TextEncoder().encode(s)];
// 「町一」の Shift_JIS
const MACHI_ICHI = [0x92, 0xac, 0x88, 0xea];

describe("dbf の列を読む", () => {
  it("指定した列の値を Shift_JIS で読み、削除の印のある記録を除く", () => {
    const buf = dbf(
      [
        ["KEY_CODE", 9],
        ["S_NAME", 12],
      ],
      [
        { values: [ascii("1"), MACHI_ICHI] },
        { deleted: true, values: [ascii("2"), ascii("X")] },
        { values: [ascii("3"), ascii("AB")] },
      ],
    );
    expect(readDbfColumn(buf, "S_NAME")).toEqual(["町一", "AB"]);
    expect(readDbfColumn(buf, "KEY_CODE")).toEqual(["1", "3"]);
  });

  it("列がない・大きさが合わないときは止める", () => {
    const buf = dbf([["S_NAME", 4]], [{ values: [ascii("A")] }]);
    expect(() => readDbfColumn(buf, "CITY_NAME")).toThrow(/列 CITY_NAME/);
    expect(() => readDbfColumn(buf.subarray(0, buf.length - 2), "S_NAME")).toThrow(/大きさ/);
  });
});
