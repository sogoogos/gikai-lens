/**
 * ZIP の展開（無圧縮と deflate のみ）。郵便番号データの ZIP を開くためだけのもので、
 * 依存パッケージを増やさないよう Node 標準の zlib だけで書いている。ZIP64・暗号化は扱わない。
 */
import { crc32, inflateRawSync } from "node:zlib";

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function readZip(buf: Uint8Array): ZipEntry[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (dv.getUint32(i, true) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("ZIP の終端（End of Central Directory）が見つかりません");

  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder("utf-8");
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== CENTRAL) throw new Error("ZIP の中央ディレクトリが壊れています");
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const compSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = decoder.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    if (flags & 0x1) throw new Error(`暗号化された ZIP は扱えません: ${name}`);
    if (compSize === 0xffffffff || size === 0xffffffff)
      throw new Error(`ZIP64 は扱えません: ${name}`);
    if (name.endsWith("/")) continue;

    if (dv.getUint32(localOff, true) !== LOCAL)
      throw new Error(`ZIP のローカルヘッダーが壊れています: ${name}`);
    const start =
      localOff + 30 + dv.getUint16(localOff + 26, true) + dv.getUint16(localOff + 28, true);
    const comp = buf.subarray(start, start + compSize);
    let data: Uint8Array;
    if (method === 0) data = comp;
    else if (method === 8) data = new Uint8Array(inflateRawSync(comp));
    else throw new Error(`未対応の圧縮方式（${method}）: ${name}`);

    if (data.length !== size) throw new Error(`展開後のサイズが合いません: ${name}`);
    if (crc32(data) >>> 0 !== crc) throw new Error(`CRC が合いません: ${name}`);
    entries.push({ name, data });
  }
  return entries;
}
