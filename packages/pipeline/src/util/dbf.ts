/**
 * dBASE（.dbf）の1列を読む。e-Stat の境界データ（Shapefile）の属性表から、町丁・字の名前を取り出すためだけのもの。
 * 依存パッケージを増やさないよう、文字の列だけを読む小さな実装にしている。
 */

/** 列 column の値を、記録の順に返す（削除の印のある記録は除く）。文字は encoding で読む */
export function readDbfColumn(buf: Uint8Array, column: string, encoding = "shift_jis"): string[] {
  if (buf.length < 32) throw new Error("dbf が短すぎます");
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const records = dv.getUint32(4, true);
  const headerLength = dv.getUint16(8, true);
  const recordLength = dv.getUint16(10, true);
  if (headerLength > buf.length || headerLength + records * recordLength > buf.length)
    throw new Error("dbf の大きさが、見出しに書かれた記録の数と合いません");

  // 列の定義（32バイトずつ。0x0D で終わる）。値は記録の先頭の削除の印（1バイト）のあとに、列の順に並ぶ
  let offset = 1;
  let target: { offset: number; length: number } | null = null;
  for (let i = 32; i + 32 <= headerLength && buf[i] !== 0x0d; i += 32) {
    const nameBytes = buf.subarray(i, i + 11);
    const end = nameBytes.indexOf(0);
    const name = new TextDecoder("ascii").decode(end >= 0 ? nameBytes.subarray(0, end) : nameBytes);
    const length = buf[i + 16] ?? 0;
    if (name === column) target = { offset, length };
    offset += length;
  }
  if (!target) throw new Error(`dbf に列 ${column} がありません`);
  if (offset > recordLength) throw new Error("dbf の列の長さの合計が、記録の長さを超えます");

  const decoder = new TextDecoder(encoding, { fatal: true });
  const out: string[] = [];
  for (let r = 0; r < records; r++) {
    const start = headerLength + r * recordLength;
    if (buf[start] === 0x2a) continue; // 「*」：削除された記録
    const field = buf.subarray(start + target.offset, start + target.offset + target.length);
    out.push(decoder.decode(field).replace(/\0/g, "").trim());
  }
  return out;
}
