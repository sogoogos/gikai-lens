/**
 * 複合ファイル（Compound File Binary、[MS-CFB]）から、ストリームを名前で取り出す。
 * 旧形式の Excel（.xls）は、この中の "Workbook" ストリームに表が入っている。
 */

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END_OF_CHAIN = 0xfffffffe;
const FREE = 0xffffffff;
const MAX_REG_SECTOR = 0xfffffffa;

export function readCfb(buf: Uint8Array): Map<string, Uint8Array> {
  if (buf.length < 512 || SIGNATURE.some((b, i) => buf[i] !== b))
    throw new Error("複合ファイル（.xls など）ではありません");
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u16 = (o: number) => view.getUint16(o, true);
  const u32 = (o: number) => view.getUint32(o, true);

  const sectorSize = 1 << u16(0x1e);
  const miniSectorSize = 1 << u16(0x20);
  const miniCutoff = u32(0x38);
  if (sectorSize !== 512 && sectorSize !== 4096) throw new Error("セクタの大きさが不正です");
  const sector = (n: number) => {
    const start = (n + 1) * sectorSize;
    if (n > MAX_REG_SECTOR || start + sectorSize > buf.length)
      throw new Error(`セクタ ${n} がファイルの外です`);
    return buf.subarray(start, start + sectorSize);
  };
  const entriesOf = (s: Uint8Array) => {
    const v = new DataView(s.buffer, s.byteOffset, s.byteLength);
    return Array.from({ length: s.length / 4 }, (_, i) => v.getUint32(i * 4, true));
  };

  // FAT のセクタ番号：ヘッダーに109個、残りは DIFAT セクタの鎖に
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const n = u32(0x4c + i * 4);
    if (n !== FREE) fatSectors.push(n);
  }
  let difat = u32(0x44);
  for (let guard = 0; difat !== END_OF_CHAIN && difat !== FREE; guard++) {
    if (guard > buf.length / sectorSize) throw new Error("DIFAT の鎖が循環しています");
    const e = entriesOf(sector(difat));
    for (const n of e.slice(0, -1)) if (n !== FREE) fatSectors.push(n);
    difat = e.at(-1) ?? END_OF_CHAIN;
  }
  const fat = fatSectors.flatMap((n) => entriesOf(sector(n)));

  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = [];
    for (let n = start; n !== END_OF_CHAIN; n = table[n] ?? END_OF_CHAIN) {
      if (n > MAX_REG_SECTOR || out.length > table.length) throw new Error("セクタの鎖が不正です");
      out.push(n);
    }
    return out;
  };
  const readChain = (start: number) => {
    const ns = chain(start, fat);
    const out = new Uint8Array(ns.length * sectorSize);
    ns.forEach((n, i) => {
      out.set(sector(n), i * sectorSize);
    });
    return out;
  };

  // ディレクトリ（1項目128バイト）
  const dir = readChain(u32(0x30));
  const dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const entries = Array.from({ length: dir.length / 128 }, (_, i) => {
    const o = i * 128;
    const nameLen = dv.getUint16(o + 64, true);
    const name = new TextDecoder("utf-16le").decode(dir.subarray(o, o + Math.max(0, nameLen - 2)));
    return {
      name,
      type: dir[o + 66] ?? 0,
      start: dv.getUint32(o + 116, true),
      size: dv.getUint32(o + 120, true),
    };
  });
  const root = entries.find((e) => e.type === 5);
  if (!root) throw new Error("ルートの項目がありません");

  const miniStream = root.size > 0 ? readChain(root.start) : new Uint8Array(0);
  const miniFat = u32(0x3c) !== END_OF_CHAIN ? entriesOf(readChain(u32(0x3c))) : [];

  const out = new Map<string, Uint8Array>();
  for (const e of entries) {
    if (e.type !== 2) continue;
    let data: Uint8Array;
    if (e.size < miniCutoff) {
      const ns = e.size === 0 ? [] : chain(e.start, miniFat);
      data = new Uint8Array(ns.length * miniSectorSize);
      ns.forEach((n, i) => {
        const s = n * miniSectorSize;
        if (s + miniSectorSize > miniStream.length) throw new Error("ミニストリームの外です");
        data.set(miniStream.subarray(s, s + miniSectorSize), i * miniSectorSize);
      });
    } else data = readChain(e.start);
    if (data.length < e.size) throw new Error(`ストリーム ${e.name} が途中で切れています`);
    out.set(e.name, data.subarray(0, e.size));
  }
  return out;
}
