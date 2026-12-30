import { deflateSync } from "node:zlib";

/**
 * テスト用の最小限の PDF を作る（中身は架空）。
 * フォント F1：2バイトの文字コード（Identity-H）で、ToUnicode と幅（W）を持つ。
 * フォント F2：1バイトの文字コードで、幅（Widths）だけを持つ（ToUnicode なし）。
 * xrefStream を true にすると、相互参照ストリームとオブジェクトストリーム（PNG の予測子つき）で書く
 */
export function makePdf(opts: {
  /** ページごとの内容（演算子の列） */
  pages: string[];
  /** F1 の文字コード（1から）と文字 */
  chars: string[];
  /** F1 の文字の幅（1000分の1。すべて同じ） */
  width?: number;
  compress?: boolean;
  xrefStream?: boolean;
  /** ToUnicode の CMap の見出しに足す行（閉じていない辞書など。第45回の速報結果の PDF の形） */
  cmapHeader?: string;
  /** ToUnicode に足す対応（「<0063> <>」など。壊れた PDF を作るため） */
  extraBfchar?: string[];
  /** F1 の符号化（省けば Identity-H） */
  encoding?: string;
  /** ページの木の Kids を書き換える（壊れた PDF を作るため） */
  kids?: (pageIds: number[]) => number[];
}): Uint8Array {
  const enc = new TextEncoder();
  const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");
  const utf16 = (s: string) =>
    [...s]
      .flatMap((ch) => {
        const cp = ch.codePointAt(0) as number;
        if (cp < 0x10000) return [hex4(cp)];
        const v = cp - 0x10000;
        return [hex4(0xd800 + (v >> 10)), hex4(0xdc00 + (v & 0x3ff))];
      })
      .join("");
  const cmap = [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    ...(opts.cmapHeader ? [opts.cmapHeader] : []),
    "1 begincodespacerange <0000> <FFFF> endcodespacerange",
    `${opts.chars.length} beginbfchar`,
    ...opts.chars.map((ch, i) => `<${hex4(i + 1)}> <${utf16(ch)}>`),
    ...(opts.extraBfchar ?? []),
    "endbfchar endcmap CMapName currentdict /CMap defineresource pop end end",
  ].join("\n");

  // オブジェクト：1 Catalog、2 Pages、3 F1、4 子フォント、5 ToUnicode、6 F2、7.. ページと内容
  const objs: { body: string; stream?: Uint8Array }[] = [];
  const stream = (dict: string, data: string) => {
    const raw = enc.encode(data);
    const s = opts.compress ? new Uint8Array(deflateSync(raw)) : raw;
    return {
      body: `<< ${dict} /Length ${s.length}${opts.compress ? " /Filter /FlateDecode" : ""} >>`,
      stream: s,
    };
  };
  const pageIds = opts.pages.map((_, i) => 7 + i * 2);
  objs.push({ body: "<< /Type /Catalog /Pages 2 0 R >>" });
  objs.push({
    body: `<< /Type /Pages /Kids [${(opts.kids?.(pageIds) ?? pageIds).map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R /F2 6 0 R >> >> >>`,
  });
  objs.push({
    body: `<< /Type /Font /Subtype /Type0 /BaseFont /Kaku /Encoding /${opts.encoding ?? "Identity-H"} /DescendantFonts [4 0 R] ${opts.encoding ? "" : "/ToUnicode 5 0 R "}>>`,
  });
  objs.push({
    body: `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Kaku /DW 1000 /W [1 [${opts.chars.map(() => opts.width ?? 1000).join(" ")}]] >>`,
  });
  objs.push(stream("", cmap));
  objs.push({
    body: `<< /Type /Font /Subtype /TrueType /BaseFont /Mihon /FirstChar 32 /LastChar 126 /Widths [${Array.from({ length: 95 }, () => 500).join(" ")}] >>`,
  });
  for (const content of opts.pages) {
    const id = objs.length + 1;
    objs.push({ body: `<< /Type /Page /Parent 2 0 R /Contents ${id + 1} 0 R >>` });
    objs.push(stream("", content));
  }

  const parts: Uint8Array[] = [enc.encode("%PDF-1.6\n%\xe2\xe3\n")];
  let offset = parts[0]?.length ?? 0;
  const push = (b: Uint8Array) => {
    parts.push(b);
    offset += b.length;
  };
  const offsets: number[] = [];
  const writeObj = (num: number, o: { body: string; stream?: Uint8Array }) => {
    offsets[num] = offset;
    push(enc.encode(`${num} 0 obj\n${o.body}\n`));
    if (o.stream) {
      push(enc.encode("stream\n"));
      push(o.stream);
      push(enc.encode("\nendstream\n"));
    }
    push(enc.encode("endobj\n"));
  };

  if (!opts.xrefStream) {
    objs.forEach((o, i) => {
      writeObj(i + 1, o);
    });
    const xrefAt = offset;
    const lines = [
      "xref",
      `0 ${objs.length + 1}`,
      "0000000000 65535 f ",
      ...objs.map((_, i) => `${String(offsets[i + 1]).padStart(10, "0")} 00000 n `),
      "trailer",
      `<< /Size ${objs.length + 1} /Root 1 0 R >>`,
      "startxref",
      String(xrefAt),
      "%%EOF",
    ];
    push(enc.encode(`${lines.join("\n")}\n`));
  } else {
    // ストリームを持たないオブジェクトは、オブジェクトストリームに入れる
    const inStm = objs.map((o, i) => ({ num: i + 1, o })).filter((x) => !x.o.stream);
    const direct = objs.map((o, i) => ({ num: i + 1, o })).filter((x) => x.o.stream);
    for (const d of direct) writeObj(d.num, d.o);
    let head = "";
    let bodies = "";
    for (const x of inStm) {
      head += `${x.num} ${bodies.length} `;
      bodies += `${x.o.body}\n`;
    }
    const stmNum = objs.length + 1;
    const stmData = enc.encode(head + bodies);
    const stmComp = new Uint8Array(deflateSync(stmData));
    writeObj(stmNum, {
      body: `<< /Type /ObjStm /N ${inStm.length} /First ${head.length} /Length ${stmComp.length} /Filter /FlateDecode >>`,
      stream: stmComp,
    });
    // 相互参照ストリーム：W [1 4 2]、行ごとに PNG の Up 予測子
    const xrefNum = stmNum + 1;
    const xrefAt = offset;
    const size = xrefNum + 1;
    const rows: number[][] = [];
    for (let n = 0; n < size; n++) {
      const inIndex = inStm.findIndex((x) => x.num === n);
      if (n === 0) rows.push([0, 0, 0xffff]);
      else if (inIndex >= 0) rows.push([2, stmNum, inIndex]);
      else if (n === xrefNum) rows.push([1, xrefAt, 0]);
      else rows.push([1, offsets[n] ?? 0, 0]);
    }
    const rowBytes = rows.map(([t, a, b]) => [
      t as number,
      ((a as number) >>> 24) & 0xff,
      ((a as number) >>> 16) & 0xff,
      ((a as number) >>> 8) & 0xff,
      (a as number) & 0xff,
      ((b as number) >>> 8) & 0xff,
      (b as number) & 0xff,
    ]);
    const predicted: number[] = [];
    rowBytes.forEach((row, r) => {
      predicted.push(2);
      row.forEach((v, i) => {
        predicted.push((v - (r > 0 ? (rowBytes[r - 1]?.[i] ?? 0) : 0)) & 0xff);
      });
    });
    const xdata = new Uint8Array(deflateSync(Uint8Array.from(predicted)));
    writeObj(xrefNum, {
      body: `<< /Type /XRef /Size ${size} /W [1 4 2] /Root 1 0 R /Filter /FlateDecode /DecodeParms << /Columns 7 /Predictor 12 >> /Length ${xdata.length} >>`,
      stream: xdata,
    });
    push(enc.encode(`startxref\n${xrefAt}\n%%EOF\n`));
  }
  const out = new Uint8Array(offset);
  let p = 0;
  for (const b of parts) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}
