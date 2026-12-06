/**
 * 旧形式の Excel（.xls、BIFF8。[MS-XLS]）から値（文字列・数値）を読む。xlsx と同じ形（Sheet[]）で返す。
 * 書式・結合セルは扱わない。BIFF5 以前（"Book" ストリーム）は読まない。
 */
import { readCfb } from "./cfb.ts";
import type { Cell, Sheet } from "./xlsx.ts";

const T = {
  BOF: 0x0809,
  EOF: 0x000a,
  BOUNDSHEET: 0x0085,
  SST: 0x00fc,
  CONTINUE: 0x003c,
  LABELSST: 0x00fd,
  LABEL: 0x0204,
  NUMBER: 0x0203,
  RK: 0x027e,
  MULRK: 0x00bd,
  FORMULA: 0x0006,
  STRING: 0x0207,
} as const;

interface Rec {
  type: number;
  offset: number;
  data: Uint8Array;
}

function records(stream: Uint8Array): Rec[] {
  const out: Rec[] = [];
  const v = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  for (let o = 0; o + 4 <= stream.length; ) {
    const type = v.getUint16(o, true);
    const len = v.getUint16(o + 2, true);
    if (o + 4 + len > stream.length) throw new Error("レコードが途中で切れています");
    out.push({ type, offset: o, data: stream.subarray(o + 4, o + 4 + len) });
    o += 4 + len;
  }
  return out;
}

/**
 * レコード（と続きの CONTINUE）にまたがって読む。
 * 文字列の文字の途中で次のレコードに移るときは、移った先の先頭1バイトが文字の形（1バイト／2バイト）を表す
 */
class Reader {
  #segs: Uint8Array[];
  #i = 0;
  #p = 0;
  constructor(segs: Uint8Array[]) {
    this.#segs = segs;
  }
  #cur(): Uint8Array {
    while (this.#p >= (this.#segs[this.#i]?.length ?? 0)) {
      if (this.#i >= this.#segs.length - 1) throw new Error("文字列が途中で切れています");
      this.#i++;
      this.#p = 0;
    }
    return this.#segs[this.#i] as Uint8Array;
  }
  u8(): number {
    const s = this.#cur();
    return s[this.#p++] as number;
  }
  u16(): number {
    return this.u8() | (this.u8() << 8);
  }
  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }
  skip(n: number): void {
    for (let i = 0; i < n; i++) this.u8();
  }
  /** cch 文字。high が true なら UTF-16LE、false なら1バイト（上位バイトが0） */
  chars(cch: number, high: boolean): string {
    let out = "";
    let wide = high;
    for (let k = 0; k < cch; k++) {
      // 次のレコードの先頭に移ったら、形を表す1バイトを読む
      if (this.#p >= (this.#segs[this.#i]?.length ?? 0) && this.#i < this.#segs.length - 1) {
        this.#i++;
        this.#p = 0;
        wide = (this.u8() & 0x01) === 1;
      }
      out += String.fromCharCode(wide ? this.u16() : this.u8());
    }
    return out;
  }
}

/** XLUnicodeRichExtendedString（SST の1項目） */
function richString(r: Reader): string {
  const cch = r.u16();
  const flags = r.u8();
  const runs = flags & 0x08 ? r.u16() : 0;
  const ext = flags & 0x04 ? r.u32() : 0;
  const s = r.chars(cch, (flags & 0x01) === 1);
  r.skip(runs * 4 + ext);
  return s;
}

/** XLUnicodeString（LABEL・STRING） */
function unicodeString(data: Uint8Array): string {
  return richString(new Reader([data]));
}

function rk(v: number): number {
  const buf = new DataView(new ArrayBuffer(8));
  let n: number;
  if (v & 0x02) n = v >> 2;
  else {
    buf.setUint32(4, v & 0xfffffffc, true);
    n = buf.getFloat64(0, true);
  }
  return v & 0x01 ? n / 100 : n;
}

export function readXls(buf: Uint8Array): Sheet[] {
  const streams = readCfb(buf);
  const wb = streams.get("Workbook");
  if (!wb) {
    if (streams.has("Book")) throw new Error("BIFF5 以前の .xls は読めません");
    throw new Error(".xls の中に Workbook がありません");
  }
  const recs = records(wb);
  const byOffset = new Map(recs.map((r, i) => [r.offset, i]));

  // ブックの情報：シート名とその位置、共有文字列
  const sheets: { name: string; pos: number }[] = [];
  let sst: string[] = [];
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i] as Rec;
    if (rec.type === T.EOF) break;
    if (rec.type === T.BOUNDSHEET) {
      const v = new DataView(rec.data.buffer, rec.data.byteOffset, rec.data.byteLength);
      const pos = v.getUint32(0, true);
      const kind = rec.data[5];
      const cch = rec.data[6] ?? 0;
      const high = ((rec.data[7] ?? 0) & 1) === 1;
      const name = new Reader([rec.data.subarray(8)]).chars(cch, high);
      if (kind === 0) sheets.push({ name, pos });
    } else if (rec.type === T.SST) {
      const segs = [rec.data.subarray(8)];
      while (recs[i + 1]?.type === T.CONTINUE) segs.push((recs[++i] as Rec).data);
      const unique = new DataView(rec.data.buffer, rec.data.byteOffset).getUint32(4, true);
      const r = new Reader(segs);
      sst = Array.from({ length: unique }, () => richString(r));
    }
  }

  return sheets.map(({ name, pos }) => {
    const start = byOffset.get(pos);
    if (start === undefined) throw new Error(`シート ${name} の位置が不正です`);
    const cells: Cell[][] = [];
    const put = (row: number, col: number, value: Cell) => {
      if (value === null || value === "") return;
      const r = cells[row] ?? [];
      r[col] = value;
      cells[row] = r;
    };
    let pendingString: { row: number; col: number } | null = null;
    for (let i = start + 1; i < recs.length; i++) {
      const { type, data } = recs[i] as Rec;
      if (type === T.EOF) break;
      const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const row = data.length >= 4 ? v.getUint16(0, true) : 0;
      const col = data.length >= 4 ? v.getUint16(2, true) : 0;
      if (type === T.LABELSST) put(row, col, sst[v.getUint32(6, true)] ?? null);
      else if (type === T.LABEL) put(row, col, unicodeString(data.subarray(6)));
      else if (type === T.NUMBER) put(row, col, v.getFloat64(6, true));
      else if (type === T.RK) put(row, col, rk(v.getUint32(6, true)));
      else if (type === T.MULRK) {
        const n = (data.length - 6) / 6;
        for (let k = 0; k < n; k++) put(row, col + k, rk(v.getUint32(4 + k * 6 + 2, true)));
      } else if (type === T.FORMULA) {
        // 計算結果。末尾2バイトが 0xFFFF なら数値以外（先頭バイト 0 は文字列で、次の STRING に入っている）
        if (v.getUint16(12, true) === 0xffff) {
          if (data[6] === 0) pendingString = { row, col };
        } else put(row, col, v.getFloat64(6, true));
      } else if (type === T.STRING && pendingString) {
        put(pendingString.row, pendingString.col, unicodeString(data));
        pendingString = null;
      }
    }
    let width = 0;
    for (let i = 0; i < cells.length; i++) width = Math.max(width, cells[i]?.length ?? 0);
    return {
      name,
      rows: Array.from({ length: cells.length }, (_, i) =>
        Array.from({ length: width }, (_, j) => cells[i]?.[j] ?? null),
      ),
    };
  });
}

/** 拡張子でなく中身で、.xls か .xlsx かを見分けて読む */
export function readSpreadsheet(buf: Uint8Array, readXlsx: (b: Uint8Array) => Sheet[]): Sheet[] {
  if (buf[0] === 0xd0 && buf[1] === 0xcf) return readXls(buf);
  if (buf[0] === 0x50 && buf[1] === 0x4b) return readXlsx(buf);
  throw new Error("表計算のファイル（.xls・.xlsx）ではありません");
}
