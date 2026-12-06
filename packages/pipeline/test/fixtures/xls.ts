/** テスト用：最小限の複合ファイル（[MS-CFB] v3）と BIFF8 のレコードを組み立てる */

const END = 0xfffffffe;
const FREE = 0xffffffff;
const S = 512;
const MS = 64;

/** 4096 バイト未満のストリームはミニストリームに、それ以上は通常のセクタに置く */
export function makeCfb(streams: [string, Uint8Array][]): Uint8Array {
  const sectors: Uint8Array[] = [];
  const fat: number[] = [];
  const alloc = (data: Uint8Array): number => {
    const n = Math.max(1, Math.ceil(data.length / S));
    const start = sectors.length;
    for (let i = 0; i < n; i++) {
      const s = new Uint8Array(S);
      s.set(data.subarray(i * S, (i + 1) * S));
      sectors.push(s);
      fat.push(i === n - 1 ? END : start + i + 1);
    }
    return start;
  };
  const u32s = (xs: number[]) => {
    const b = new Uint8Array(xs.length * 4);
    const v = new DataView(b.buffer);
    xs.forEach((x, i) => {
      v.setUint32(i * 4, x, true);
    });
    return b;
  };

  const entries = [{ name: "Root Entry", type: 5, start: END, size: 0 }];
  const mini: Uint8Array[] = [];
  const miniFat: number[] = [];
  const big: [string, Uint8Array][] = [];
  for (const [name, data] of streams) {
    if (data.length >= 4096) {
      big.push([name, data]);
      continue;
    }
    const n = Math.max(1, Math.ceil(data.length / MS));
    const start = mini.length;
    for (let i = 0; i < n; i++) {
      const c = new Uint8Array(MS);
      c.set(data.subarray(i * MS, (i + 1) * MS));
      mini.push(c);
      miniFat.push(i === n - 1 ? END : start + i + 1);
    }
    entries.push({ name, type: 2, start, size: data.length });
  }
  const root = entries[0] as (typeof entries)[number];
  if (mini.length > 0) {
    const ms = new Uint8Array(mini.length * MS);
    mini.forEach((c, i) => {
      ms.set(c, i * MS);
    });
    root.start = alloc(ms);
    root.size = ms.length;
  }
  const miniFatStart = miniFat.length > 0 ? alloc(u32s(miniFat)) : END;
  const miniFatCount = miniFat.length > 0 ? Math.ceil((miniFat.length * 4) / S) : 0;
  for (const [name, data] of big)
    entries.push({ name, type: 2, start: alloc(data), size: data.length });

  const dir = new Uint8Array(entries.length * 128);
  const dv = new DataView(dir.buffer);
  entries.forEach((e, i) => {
    const o = i * 128;
    const name = new Uint8Array(new Uint16Array([...e.name].map((c) => c.charCodeAt(0))).buffer);
    dir.set(name, o);
    dv.setUint16(o + 64, name.length + 2, true);
    dir[o + 66] = e.type;
    dv.setUint32(o + 68, FREE, true);
    dv.setUint32(o + 72, FREE, true);
    dv.setUint32(o + 76, i === 0 && entries.length > 1 ? 1 : FREE, true);
    dv.setUint32(o + 116, e.start, true);
    dv.setUint32(o + 120, e.size, true);
  });
  const dirStart = alloc(dir);

  // FAT は最後に置く（FAT 自身のセクタは 0xFFFFFFFD）
  let fatCount = 1;
  while (Math.ceil((sectors.length + fatCount) / (S / 4)) > fatCount) fatCount++;
  const fatStart = sectors.length;
  for (let i = 0; i < fatCount; i++) fat.push(0xfffffffd);
  while (fat.length < fatCount * (S / 4)) fat.push(FREE);
  const fatBytes = u32s(fat);
  for (let i = 0; i < fatCount; i++) sectors.push(fatBytes.subarray(i * S, (i + 1) * S));

  const header = new Uint8Array(S);
  const hv = new DataView(header.buffer);
  header.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  hv.setUint16(0x18, 0x3e, true);
  hv.setUint16(0x1a, 3, true);
  hv.setUint16(0x1c, 0xfffe, true);
  hv.setUint16(0x1e, 9, true);
  hv.setUint16(0x20, 6, true);
  hv.setUint32(0x2c, fatCount, true);
  hv.setUint32(0x30, dirStart, true);
  hv.setUint32(0x38, 4096, true);
  hv.setUint32(0x3c, miniFatStart, true);
  hv.setUint32(0x40, miniFatCount, true);
  hv.setUint32(0x44, END, true);
  for (let i = 0; i < 109; i++)
    hv.setUint32(0x4c + i * 4, i < fatCount ? fatStart + i : FREE, true);

  const out = new Uint8Array(S * (1 + sectors.length));
  out.set(header);
  sectors.forEach((s, i) => {
    out.set(s, (i + 1) * S);
  });
  return out;
}

/** BIFF8 のレコード */
export function rec(type: number, ...parts: (number[] | Uint8Array)[]): Uint8Array {
  const body = parts.flatMap((p) => [...p]);
  return new Uint8Array([type & 0xff, type >> 8, body.length & 0xff, body.length >> 8, ...body]);
}
export const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
export const u32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
export const f64 = (n: number) => [...new Uint8Array(new Float64Array([n]).buffer)];
/** UTF-16LE の文字 */
export const wide = (s: string) => [...s].flatMap((c) => u16(c.charCodeAt(0)));
/** 1バイトの文字（上位バイトが0の文字だけ） */
export const narrow = (s: string) => [...s].map((c) => c.charCodeAt(0));
export const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
