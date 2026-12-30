/**
 * PDF から、文字とその位置を読む（表の読み取り用）。
 * 総務省の速報結果の PDF（Excel から作られたもの）が使う範囲だけを扱う：
 * 相互参照表（表・ストリーム）、オブジェクトストリーム、FlateDecode（PNG の予測子を含む）、
 * ページのテキスト（Tj・TJ など）と ToUnicode による文字の対応、フォーム XObject。
 * 暗号化や、ほかの圧縮方式の PDF は読まずに止める（取り違えを避けるため）。
 * Unicode に対応づけられない字（対応先が空の字を含む）は捨てずに U+FFFD として返す（名前の字が欠けたまま載らないように）。
 * 壊れた PDF で取り込みが止まらなくなったりメモリを使い切ったりしないように、展開の大きさと繰り返しの回数に上限を置く。
 */
import { inflateSync } from "node:zlib";

/** 読み取りの上限（総務省の速報結果の PDF は、どれもこの数十分の一以下） */
export const PDF_LIMITS = {
  /** 1つのストリームを展開したあとの大きさ */
  streamBytes: 64 * 1024 * 1024,
  /** 文書全体で展開したあとの大きさ */
  totalBytes: 256 * 1024 * 1024,
  /** 文書全体で読むページの内容の字句（演算子と値）の数 */
  contentTokens: 20_000_000,
  /** 文書全体の文字の数 */
  glyphs: 5_000_000,
  /** 文書全体のフォントの文字の対応（ToUnicode）と幅（W）の数 */
  fontCodes: 4_000_000,
  /** 相互参照の数（増分更新の回数） */
  xrefSections: 256,
} as const;
export type PdfLimits = { readonly [K in keyof typeof PDF_LIMITS]: number };

const SPENT_NAMES = {
  contentTokens: "ページの内容",
  glyphs: "文字",
  fontCodes: "フォントの文字の対応・幅",
} as const;
type Spent = keyof typeof SPENT_NAMES;

/** Unicode に対応づけられない字 */
export const UNREADABLE = String.fromCodePoint(0xfffd);

// ---------------------------------------------------------------- 値の型

export type PdfValue =
  | null
  | boolean
  | number
  | string // 名前（/Name は "Name"）
  | PdfString
  | PdfValue[]
  | PdfDict
  | PdfRef
  | PdfStream;

export class PdfString {
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
}
export class PdfRef {
  readonly num: number;
  readonly gen: number;
  constructor(num: number, gen: number) {
    this.num = num;
    this.gen = gen;
  }
}
export class PdfDict {
  readonly map: Map<string, PdfValue>;
  constructor(map: Map<string, PdfValue>) {
    this.map = map;
  }
  get(key: string): PdfValue | undefined {
    return this.map.get(key);
  }
}
export class PdfStream {
  readonly dict: PdfDict;
  readonly raw: Uint8Array;
  constructor(dict: PdfDict, raw: Uint8Array) {
    this.dict = dict;
    this.raw = raw;
  }
}
class PdfOp {
  readonly op: string;
  constructor(op: string) {
    this.op = op;
  }
}

// ---------------------------------------------------------------- 字句

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);
const latin1 = new TextDecoder("latin1");

class Lexer {
  readonly buf: Uint8Array;
  pos: number;
  constructor(buf: Uint8Array, pos = 0) {
    this.buf = buf;
    this.pos = pos;
  }

  skipSpace(): void {
    const b = this.buf;
    while (this.pos < b.length) {
      const c = b[this.pos] as number;
      if (WS.has(c)) this.pos++;
      else if (c === 0x25) {
        // コメント
        while (this.pos < b.length && b[this.pos] !== 0x0a && b[this.pos] !== 0x0d) this.pos++;
      } else break;
    }
  }

  /** 次の値か演算子。終わりなら undefined */
  next(): PdfValue | PdfOp | { end: string } | undefined {
    this.skipSpace();
    const b = this.buf;
    if (this.pos >= b.length) return undefined;
    const c = b[this.pos] as number;
    if (c === 0x2f) return this.name();
    if (c === 0x28) return this.literal();
    if (c === 0x3c) {
      if (b[this.pos + 1] === 0x3c) {
        this.pos += 2;
        return this.dict();
      }
      return this.hex();
    }
    if (c === 0x3e && b[this.pos + 1] === 0x3e) {
      this.pos += 2;
      return { end: ">>" };
    }
    if (c === 0x5b) {
      this.pos++;
      return this.array();
    }
    if (c === 0x5d) {
      this.pos++;
      return { end: "]" };
    }
    if (c === 0x7b || c === 0x7d) {
      this.pos++;
      return new PdfOp(String.fromCharCode(c));
    }
    const start = this.pos;
    while (
      this.pos < b.length &&
      !WS.has(b[this.pos] as number) &&
      !DELIM.has(b[this.pos] as number)
    )
      this.pos++;
    if (this.pos === start) throw new Error(`PDF：読めない文字 0x${c.toString(16)}（${start}）`);
    const word = latin1.decode(b.subarray(start, this.pos));
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return Number(word);
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    return new PdfOp(word);
  }

  private name(): string {
    const b = this.buf;
    this.pos++;
    const start = this.pos;
    while (
      this.pos < b.length &&
      !WS.has(b[this.pos] as number) &&
      !DELIM.has(b[this.pos] as number)
    )
      this.pos++;
    return latin1
      .decode(b.subarray(start, this.pos))
      .replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(Number.parseInt(h, 16)));
  }

  private literal(): PdfString {
    const b = this.buf;
    this.pos++;
    const out: number[] = [];
    let depth = 1;
    while (this.pos < b.length) {
      let c = b[this.pos++] as number;
      if (c === 0x5c) {
        c = b[this.pos++] as number;
        const esc: Record<number, number> = {
          110: 0x0a,
          114: 0x0d,
          116: 0x09,
          98: 0x08,
          102: 0x0c,
          40: 0x28,
          41: 0x29,
          92: 0x5c,
        };
        if (c in esc) out.push(esc[c] as number);
        else if (c >= 0x30 && c <= 0x37) {
          let v = c - 0x30;
          for (
            let k = 0;
            k < 2 && (b[this.pos] as number) >= 0x30 && (b[this.pos] as number) <= 0x37;
            k++
          )
            v = v * 8 + ((b[this.pos++] as number) - 0x30);
          out.push(v & 0xff);
        } else if (c === 0x0d) {
          if (b[this.pos] === 0x0a) this.pos++;
        } else if (c !== 0x0a) out.push(c);
        continue;
      }
      if (c === 0x28) depth++;
      else if (c === 0x29 && --depth === 0) break;
      out.push(c);
    }
    return new PdfString(Uint8Array.from(out));
  }

  private hex(): PdfString {
    const b = this.buf;
    this.pos++;
    let s = "";
    while (this.pos < b.length && b[this.pos] !== 0x3e) {
      const c = b[this.pos++] as number;
      if (!WS.has(c)) s += String.fromCharCode(c);
    }
    this.pos++;
    if (s.length % 2) s += "0";
    const out = new Uint8Array(s.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(s.slice(i * 2, i * 2 + 2), 16);
    return new PdfString(out);
  }

  /** 値（参照 n g R を含む）。演算子なら例外 */
  value(): PdfValue {
    const v = this.next();
    if (v === undefined) throw new Error("PDF：値の途中で終わった");
    if (v instanceof PdfOp) throw new Error(`PDF：値の位置に演算子 ${v.op}`);
    if (typeof v === "object" && v !== null && "end" in v) throw new Error(`PDF：思わぬ ${v.end}`);
    if (typeof v === "number" && Number.isInteger(v)) {
      // n g R か
      const save = this.pos;
      const g = this.next();
      if (typeof g === "number" && Number.isInteger(g)) {
        const r = this.next();
        if (r instanceof PdfOp && r.op === "R") return new PdfRef(v, g);
      }
      this.pos = save;
    }
    return v as PdfValue;
  }

  private array(): PdfValue[] {
    const out: PdfValue[] = [];
    for (;;) {
      this.skipSpace();
      if (this.buf[this.pos] === 0x5d) {
        this.pos++;
        return out;
      }
      out.push(this.value());
    }
  }

  private dict(): PdfDict {
    const map = new Map<string, PdfValue>();
    for (;;) {
      this.skipSpace();
      if (this.buf[this.pos] === 0x3e && this.buf[this.pos + 1] === 0x3e) {
        this.pos += 2;
        return new PdfDict(map);
      }
      const k = this.next();
      if (typeof k !== "string") throw new Error("PDF：辞書の鍵が名前でない");
      map.set(k, this.value());
    }
  }
}

// ---------------------------------------------------------------- 圧縮

function pngPredict(data: Uint8Array, columns: number, colors: number, bpc: number): Uint8Array {
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((columns * colors * bpc) / 8);
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)] as number;
    const src = r * (rowLen + 1) + 1;
    const dst = r * rowLen;
    for (let i = 0; i < rowLen; i++) {
      const raw = data[src + i] as number;
      const left = i >= bpp ? (out[dst + i - bpp] as number) : 0;
      const up = r > 0 ? (out[dst - rowLen + i] as number) : 0;
      const ul = r > 0 && i >= bpp ? (out[dst - rowLen + i - bpp] as number) : 0;
      let v: number;
      if (type === 0) v = raw;
      else if (type === 1) v = raw + left;
      else if (type === 2) v = raw + up;
      else if (type === 3) v = raw + ((left + up) >> 1);
      else if (type === 4) {
        const p = left + up - ul;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - ul);
        v = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : ul);
      } else throw new Error(`PDF：PNG の予測子 ${type} は扱わない`);
      out[dst + i] = v & 0xff;
    }
  }
  return out;
}

// ---------------------------------------------------------------- 文書

export class PdfDocument {
  private readonly offsets = new Map<number, number>();
  private readonly inStream = new Map<number, { stream: number; index: number }>();
  private readonly cache = new Map<number, PdfValue>();
  private readonly objStreams = new Map<
    number,
    { nums: number[]; offs: number[]; body: Uint8Array }
  >();
  private readonly decoded = new WeakMap<PdfStream, Uint8Array>();
  /** これまでに展開した大きさの合計 */
  private inflated = 0;
  private readonly spent: Record<Spent, number> = { contentTokens: 0, glyphs: 0, fontCodes: 0 };
  /** フォント（同じフォントは1回だけ読む） */
  readonly fonts = new WeakMap<PdfDict, Font>();
  readonly trailer: PdfDict;
  readonly buf: Uint8Array;
  readonly limits: PdfLimits;

  constructor(buf: Uint8Array, limits: Partial<PdfLimits> = {}) {
    this.buf = buf;
    this.limits = { ...PDF_LIMITS, ...limits };
    const tail = latin1.decode(buf.subarray(Math.max(0, buf.length - 2048)));
    const m = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail) ?? /startxref\s+(\d+)/.exec(tail);
    if (!m?.[1]) throw new Error("PDF：startxref が見つからない");
    let trailer: PdfDict | null = null;
    const seen = new Set<number>();
    const queue: number[] = [Number(m[1])];
    while (queue.length > 0) {
      const at = queue.shift() as number;
      if (seen.has(at)) continue;
      seen.add(at);
      if (seen.size > this.limits.xrefSections) throw new Error("PDF：相互参照が多すぎる");
      const t = this.readXref(at);
      trailer ??= t;
      const stm = t.get("XRefStm");
      if (typeof stm === "number") queue.push(stm);
      const prev = t.get("Prev");
      if (typeof prev === "number") queue.push(prev);
    }
    if (!trailer) throw new Error("PDF：trailer が見つからない");
    if (trailer.get("Encrypt") !== undefined) throw new Error("PDF：暗号化された PDF は読まない");
    this.trailer = trailer;
  }

  /** 相互参照（表またはストリーム）を読み、まだ登録していない番号だけを登録する（新しいものが先） */
  private readXref(at: number): PdfDict {
    const lx = new Lexer(this.buf, at);
    lx.skipSpace();
    if (latin1.decode(this.buf.subarray(lx.pos, lx.pos + 4)) === "xref") {
      lx.pos += 4;
      for (;;) {
        const first = lx.next();
        if (first instanceof PdfOp && first.op === "trailer") break;
        const count = lx.next();
        if (typeof first !== "number" || typeof count !== "number")
          throw new Error("PDF：相互参照表が読めない");
        // 1件は20バイト（改行が1字の書き手もあるので、少しゆるく見る）。残りのバイトより多い件数は壊れている
        if (!Number.isInteger(count) || count < 0 || count * 18 > this.buf.length - lx.pos)
          throw new Error("PDF：相互参照表の件数がおかしい");
        for (let i = 0; i < count; i++) {
          const off = lx.next();
          lx.next();
          const kind = lx.next();
          if (kind === undefined) throw new Error("PDF：相互参照表が途中で終わった");
          const num = first + i;
          if (kind instanceof PdfOp && kind.op === "n" && typeof off === "number") {
            if (!this.offsets.has(num) && !this.inStream.has(num)) this.offsets.set(num, off);
          }
        }
      }
      const t = lx.value();
      if (!(t instanceof PdfDict)) throw new Error("PDF：trailer が辞書でない");
      return t;
    }
    // 相互参照ストリーム
    const { value } = this.readObjectAt(at);
    if (!(value instanceof PdfStream) || value.dict.get("Type") !== "XRef")
      throw new Error("PDF：相互参照が読めない");
    const d = value.dict;
    const data = this.decode(value);
    const w = (d.get("W") as number[]).map(Number);
    const size = Number(d.get("Size"));
    const index = (d.get("Index") as number[] | undefined)?.map(Number) ?? [0, size];
    const entry = w.reduce((a, b) => a + b, 0);
    if (w.length < 3 || w.some((n) => !Number.isInteger(n) || n < 0 || n > 8) || entry === 0)
      throw new Error("PDF：相互参照ストリームの W が読めない");
    // 1件が1バイト以上なので、下の繰り返しはストリームの終わりで止まる
    let p = 0;
    const field = (n: number, dflt: number) => {
      if (n === 0) return dflt;
      let v = 0;
      for (let i = 0; i < n; i++) v = v * 256 + (data[p++] as number);
      return v;
    };
    for (let k = 0; k + 1 < index.length; k += 2) {
      const first = index[k] as number;
      const count = index[k + 1] as number;
      for (let i = 0; i < count; i++) {
        if (p + entry > data.length) break;
        const type = field(w[0] as number, 1);
        const f2 = field(w[1] as number, 0);
        const f3 = field(w[2] as number, 0);
        const num = first + i;
        if (this.offsets.has(num) || this.inStream.has(num)) continue;
        if (type === 1) this.offsets.set(num, f2);
        else if (type === 2) this.inStream.set(num, { stream: f2, index: f3 });
      }
    }
    return d;
  }

  private readObjectAt(at: number): { num: number; value: PdfValue } {
    const lx = new Lexer(this.buf, at);
    const num = lx.next();
    lx.next();
    const kw = lx.next();
    if (typeof num !== "number" || !(kw instanceof PdfOp) || kw.op !== "obj")
      throw new Error(`PDF：${at} にオブジェクトがない`);
    const value = lx.value();
    lx.skipSpace();
    if (
      latin1.decode(this.buf.subarray(lx.pos, lx.pos + 6)) === "stream" &&
      value instanceof PdfDict
    ) {
      let s = lx.pos + 6;
      if (this.buf[s] === 0x0d) s++;
      if (this.buf[s] === 0x0a) s++;
      let len = value.get("Length");
      if (len instanceof PdfRef) len = this.resolve(len);
      let end: number;
      if (typeof len === "number" && s + len <= this.buf.length) end = s + len;
      else {
        // 長さが分からないときは endstream を探す（見つかったところまでしか見ない）
        const e = Buffer.from(this.buf.buffer, this.buf.byteOffset, this.buf.length).indexOf(
          "endstream",
          s,
          "latin1",
        );
        if (e < 0) throw new Error("PDF：endstream がない");
        end = e;
      }
      return { num, value: new PdfStream(value, this.buf.subarray(s, end)) };
    }
    return { num, value };
  }

  get(num: number): PdfValue {
    if (this.cache.has(num)) return this.cache.get(num) as PdfValue;
    let v: PdfValue = null;
    const off = this.offsets.get(num);
    if (off !== undefined) v = this.readObjectAt(off).value;
    else {
      const loc = this.inStream.get(num);
      if (loc) {
        const os = this.objStream(loc.stream);
        const i = os.nums.indexOf(num);
        if (i >= 0) v = new Lexer(os.body, os.offs[i]).value();
      }
    }
    this.cache.set(num, v);
    return v;
  }

  private objStream(num: number) {
    let os = this.objStreams.get(num);
    if (os) return os;
    const s = this.get(num);
    if (!(s instanceof PdfStream)) throw new Error("PDF：オブジェクトストリームが読めない");
    const body = this.decode(s);
    const n = Number(s.dict.get("N"));
    const first = Number(s.dict.get("First"));
    // 1件は「番号 位置 」で4バイト以上
    if (!Number.isInteger(n) || n < 0 || n * 4 > body.length)
      throw new Error("PDF：オブジェクトストリームの件数がおかしい");
    const lx = new Lexer(body);
    const nums: number[] = [];
    const offs: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = lx.next();
      const b = lx.next();
      if (typeof a !== "number" || typeof b !== "number")
        throw new Error("PDF：オブジェクトストリームの目次が読めない");
      nums.push(a);
      offs.push(first + b);
    }
    os = { nums, offs, body };
    this.objStreams.set(num, os);
    return os;
  }

  resolve(v: PdfValue | undefined): PdfValue | undefined {
    let x = v;
    for (let i = 0; x instanceof PdfRef && i < 32; i++) x = this.get(x.num);
    return x;
  }

  dict(v: PdfValue | undefined): PdfDict | undefined {
    const x = this.resolve(v);
    if (x instanceof PdfDict) return x;
    if (x instanceof PdfStream) return x.dict;
    return undefined;
  }

  /** 文書全体の上限（limits）に数える。超えたら止める */
  spend(kind: Spent, n: number): void {
    this.spent[kind] += n;
    if (this.spent[kind] > this.limits[kind])
      throw new Error(`PDF：${SPENT_NAMES[kind]}が多すぎる`);
  }

  /** ストリームを展開する（同じストリームは1回だけ展開する） */
  decode(s: PdfStream): Uint8Array {
    const done = this.decoded.get(s);
    if (done) return done;
    const data = this.inflate(s);
    this.decoded.set(s, data);
    return data;
  }

  private inflate(s: PdfStream): Uint8Array {
    let filters = this.resolve(s.dict.get("Filter"));
    const parms = this.resolve(s.dict.get("DecodeParms"));
    if (filters === undefined || filters === null) return s.raw;
    if (!Array.isArray(filters)) filters = [filters];
    const parmList = Array.isArray(parms) ? parms : [parms];
    let data = s.raw;
    filters.forEach((f, i) => {
      if (f !== "FlateDecode") throw new Error(`PDF：圧縮方式 ${String(f)} は扱わない`);
      const { streamBytes, totalBytes } = this.limits;
      const room = Math.min(streamBytes, totalBytes - this.inflated);
      try {
        data = new Uint8Array(inflateSync(data, { maxOutputLength: Math.max(1, room) }));
      } catch (e) {
        if (e instanceof RangeError)
          throw new Error(
            `PDF：展開すると大きすぎるストリームがある（1つで${streamBytes} バイト、全体で${totalBytes} バイトまで）`,
          );
        throw e;
      }
      this.inflated += data.length;
      const p = this.dict(parmList[i] ?? undefined);
      const predictor = Number(p?.get("Predictor") ?? 1);
      if (predictor >= 10)
        data = pngPredict(
          data,
          Number(p?.get("Columns") ?? 1),
          Number(p?.get("Colors") ?? 1),
          Number(p?.get("BitsPerComponent") ?? 8),
        );
      else if (predictor !== 1) throw new Error(`PDF：予測子 ${predictor} は扱わない`);
    });
    return data;
  }

  /** ページの辞書（継承される Resources・MediaBox を含む） */
  pages(): { dict: PdfDict; resources: PdfDict | undefined; mediaBox: number[] }[] {
    const root = this.dict(this.trailer.get("Root"));
    const out: { dict: PdfDict; resources: PdfDict | undefined; mediaBox: number[] }[] = [];
    const visited = new Set<PdfDict>();
    const walk = (node: PdfDict, res: PdfDict | undefined, box: number[], depth: number) => {
      if (depth > 64) throw new Error("PDF：ページの木が深すぎる");
      // 同じ節を何度も指す木（壊れた PDF）で、ページが際限なく増えないように
      if (visited.has(node)) throw new Error("PDF：ページの木に同じ節が2度ある");
      visited.add(node);
      const r = this.dict(node.get("Resources")) ?? res;
      const mb = this.resolve(node.get("MediaBox"));
      const b = Array.isArray(mb) ? mb.map((x) => Number(this.resolve(x))) : box;
      if (node.get("Type") === "Page" || node.get("Kids") === undefined) {
        out.push({ dict: node, resources: r, mediaBox: b });
        return;
      }
      const kids = this.resolve(node.get("Kids"));
      if (!Array.isArray(kids)) return;
      for (const k of kids) {
        const kd = this.dict(k);
        if (kd) walk(kd, r, b, depth + 1);
      }
    };
    const pages = this.dict(root?.get("Pages"));
    if (!pages) throw new Error("PDF：ページがない");
    walk(pages, undefined, [0, 0, 612, 792], 0);
    return out;
  }
}

// ---------------------------------------------------------------- フォント

/** 文字コード → Unicode（ToUnicode の CMap） */
function parseToUnicode(
  body: Uint8Array,
  room: (n: number) => void,
): { map: Map<number, string>; bytes: number } {
  const map = new Map<number, string>();
  const toStr = (b: Uint8Array) => {
    let s = "";
    for (let i = 0; i + 1 < b.length; i += 2)
      s += String.fromCharCode(((b[i] as number) << 8) | (b[i + 1] as number));
    if (b.length % 2) s += String.fromCharCode(b[b.length - 1] as number);
    return s;
  };
  const code = (b: Uint8Array) => b.reduce((a, x) => a * 256 + x, 0);
  let bytes = 1;
  // CMap は PostScript で、見出しの辞書が閉じていないものもある（第45回の速報結果の PDF など）。
  // 対応の部分（begin…end の間）だけを字句に分けて読む
  // 前から1回だけ読む（終わりのない begin が多い壊れた CMap でも、長さに比例した時間で終わるように）
  const text = latin1.decode(body);
  let pos = 0;
  const noEnd = new Set<string>();
  for (const m of text.matchAll(/begin(codespacerange|bfchar|bfrange)\b/g)) {
    const kind = m[1] as string;
    const start = (m.index as number) + m[0].length;
    if ((m.index as number) < pos || noEnd.has(kind)) continue;
    const end = text.indexOf(`end${kind}`, start);
    if (end < 0) {
      // これより後ろにも、この種類の終わりはない
      noEnd.add(kind);
      continue;
    }
    pos = end;
    const lx = new Lexer(body.subarray(start, end));
    const items: PdfValue[] = [];
    for (;;) {
      const t = lx.next();
      if (t === undefined) break;
      if (t instanceof PdfOp || (typeof t === "object" && t !== null && "end" in t)) continue;
      items.push(t);
    }
    if (kind === "codespacerange") {
      const lo = items[0];
      if (lo instanceof PdfString) bytes = lo.bytes.length;
    } else if (kind === "bfchar") {
      for (let i = 0; i + 1 < items.length; i += 2) {
        const src = items[i];
        const dst = items[i + 1];
        if (src instanceof PdfString && dst instanceof PdfString) {
          room(1);
          map.set(code(src.bytes), toStr(dst.bytes));
        }
      }
    } else {
      for (let i = 0; i + 2 < items.length; i += 3) {
        const lo = items[i];
        const hi = items[i + 1];
        const dst = items[i + 2];
        if (!(lo instanceof PdfString) || !(hi instanceof PdfString)) continue;
        const a = code(lo.bytes);
        const z = code(hi.bytes);
        if (z - a > 0xffff) continue;
        room(Math.max(0, z - a + 1));
        if (Array.isArray(dst)) {
          dst.forEach((d, k) => {
            if (d instanceof PdfString) map.set(a + k, toStr(d.bytes));
          });
        } else if (dst instanceof PdfString) {
          const base = toStr(dst.bytes);
          const last = base.charCodeAt(base.length - 1);
          for (let c = a; c <= z; c++)
            map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - a)));
        }
      }
    }
  }
  return { map, bytes };
}

const sjisDecoder = new TextDecoder("shift_jis");
/** Shift_JIS の1字。読めない字は空（読めない字として残す） */
function sjisText(raw: Uint8Array): string {
  const t = sjisDecoder.decode(raw);
  return t.includes(UNREADABLE) ? "" : t;
}

interface Font {
  bytes: number;
  /** Shift_JIS（90ms-RKSJ-H）：1バイトと2バイトの字が混ざる */
  sjis?: true;
  toUnicode: Map<number, string> | null;
  width: (code: number) => number;
}

function loadFont(doc: PdfDocument, fd: PdfDict): Font {
  let f = doc.fonts.get(fd);
  if (!f) {
    f = readFont(doc, fd);
    doc.fonts.set(fd, f);
  }
  return f;
}

function readFont(doc: PdfDocument, fd: PdfDict): Font {
  const room = (n: number) => doc.spend("fontCodes", n);
  const subtype = fd.get("Subtype");
  const tu = doc.resolve(fd.get("ToUnicode"));
  const cmap = tu instanceof PdfStream ? parseToUnicode(doc.decode(tu), room) : null;
  if (subtype === "Type0") {
    const enc = doc.resolve(fd.get("Encoding"));
    const sjis = enc === "90ms-RKSJ-H";
    if (enc !== "Identity-H" && enc !== "Identity-V" && !sjis)
      throw new Error(`PDF：フォントの符号化 ${String(enc)} は扱わない`);
    const descs = doc.resolve(fd.get("DescendantFonts"));
    const desc = doc.dict(Array.isArray(descs) ? descs[0] : undefined);
    const dw = Number(doc.resolve(desc?.get("DW")) ?? 1000);
    const widths = new Map<number, number>();
    const w = doc.resolve(desc?.get("W"));
    if (Array.isArray(w)) {
      for (let i = 0; i < w.length; ) {
        const first = Number(doc.resolve(w[i]));
        const second = doc.resolve(w[i + 1]);
        if (Array.isArray(second)) {
          room(second.length);
          second.forEach((x, k) => {
            widths.set(first + k, Number(doc.resolve(x)));
          });
          i += 2;
        } else {
          const last = Number(second);
          const v = Number(doc.resolve(w[i + 2]));
          if (!(last - first <= 0xffff)) throw new Error("PDF：フォントの幅の範囲が広すぎる");
          room(Math.max(0, last - first + 1));
          for (let c = first; c <= last; c++) widths.set(c, v);
          i += 3;
        }
      }
    }
    if (sjis)
      // 幅は CID ごとに書かれている。半角の英数字は CID 231 から（Adobe-Japan1）、全角は既定の幅
      return {
        bytes: 1,
        sjis: true,
        toUnicode: cmap?.map ?? null,
        width: (c) => (c < 0x100 ? (widths.get(231 + c - 0x20) ?? 500) : dw),
      };
    return { bytes: 2, toUnicode: cmap?.map ?? null, width: (c) => widths.get(c) ?? dw };
  }
  const first = Number(doc.resolve(fd.get("FirstChar")) ?? 0);
  const ws = doc.resolve(fd.get("Widths"));
  const list = Array.isArray(ws) ? ws.map((x) => Number(doc.resolve(x))) : [];
  return {
    bytes: 1,
    toUnicode: cmap?.map ?? null,
    width: (c) => list[c - first] ?? 0,
  };
}

// ---------------------------------------------------------------- ページの文字

/** 1文字（左下の位置・幅・大きさ。単位はポイント、原点はページの左下） */
export interface PdfGlyph {
  text: string;
  x: number;
  y: number;
  width: number;
  size: number;
}

export interface PdfPage {
  width: number;
  height: number;
  glyphs: PdfGlyph[];
}

type Matrix = [number, number, number, number, number, number];
const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];
const ID: Matrix = [1, 0, 0, 1, 0, 0];

function pageGlyphs(
  doc: PdfDocument,
  contents: Uint8Array,
  resources: PdfDict | undefined,
  ctm0: Matrix,
  out: PdfGlyph[],
  depth: number,
): void {
  if (depth > 8) throw new Error("PDF：フォーム XObject の入れ子が深すぎる");
  const fonts = new Map<string, Font>();
  const fontRes = doc.dict(resources?.get("Font"));
  const xobjRes = doc.dict(resources?.get("XObject"));
  const font = (name: string): Font => {
    let f = fonts.get(name);
    if (!f) {
      const fd = doc.dict(fontRes?.get(name));
      if (!fd) throw new Error(`PDF：フォント ${name} がない`);
      f = loadFont(doc, fd);
      fonts.set(name, f);
    }
    return f;
  };
  let ctm: Matrix = ctm0;
  // q・Q で保存・復元する状態（変換行列と、文字の状態。PDF では文字の状態もグラフィックスの状態に含まれる）
  const gstack: {
    ctm: Matrix;
    tf: Font | null;
    tfs: number;
    tc: number;
    tw: number;
    th: number;
    tl: number;
    rise: number;
  }[] = [];
  let tm: Matrix = ID;
  let tlm: Matrix = ID;
  let tf: Font | null = null;
  let tfs = 0;
  let tc = 0;
  let tw = 0;
  let th = 1;
  let tl = 0;
  let rise = 0;
  const show = (s: PdfString) => {
    if (!tf) return;
    const f = tf;
    const b = s.bytes;
    for (let i = 0; i < b.length; ) {
      const lead = b[i] as number;
      const size =
        f.sjis && ((lead >= 0x81 && lead <= 0x9f) || (lead >= 0xe0 && lead <= 0xfc)) ? 2 : f.bytes;
      if (i + size > b.length) break;
      const code = size === 2 ? (lead << 8) | (b[i + 1] as number) : lead;
      const raw = b.subarray(i, i + size);
      i += size;
      const w0 = f.width(code) / 1000;
      const trm = mul([tfs * th, 0, 0, tfs, 0, rise], mul(tm, ctm));
      doc.spend("glyphs", 1);
      // ToUnicode に対応がない字・対応先が空の字は、読めない字として残す（捨てると名前の字が欠けるため）
      const text =
        f.toUnicode?.get(code) ||
        (f.sjis ? sjisText(raw) : "") ||
        (f.bytes === 1 && code >= 0x20 && code < 0x7f ? String.fromCharCode(code) : UNREADABLE);
      const adv = (w0 * tfs + tc + (f.bytes === 1 && code === 0x20 ? tw : 0)) * th;
      out.push({
        text,
        x: trm[4],
        y: trm[5],
        width: w0 * Math.hypot(trm[0], trm[1]),
        size: Math.hypot(trm[2], trm[3]),
      });
      tm = mul([1, 0, 0, 1, adv, 0], tm);
    }
  };
  const lx = new Lexer(contents);
  const args: PdfValue[] = [];
  for (;;) {
    const t = lx.next();
    if (t === undefined) break;
    doc.spend("contentTokens", 1);
    if (typeof t === "object" && t !== null && "end" in t) continue;
    if (!(t instanceof PdfOp)) {
      args.push(t as PdfValue);
      continue;
    }
    const n = (i: number) => Number(args[i]);
    switch (t.op) {
      case "q":
        gstack.push({ ctm, tf, tfs, tc, tw, th, tl, rise });
        break;
      case "Q": {
        const g = gstack.pop();
        if (g) ({ ctm, tf, tfs, tc, tw, th, tl, rise } = g);
        else ctm = ctm0;
        break;
      }
      case "cm":
        ctm = mul([n(0), n(1), n(2), n(3), n(4), n(5)], ctm);
        break;
      case "BT":
        tm = ID;
        tlm = ID;
        break;
      case "Tf":
        tf = font(String(args[0]));
        tfs = n(1);
        break;
      case "Tc":
        tc = n(0);
        break;
      case "Tw":
        tw = n(0);
        break;
      case "Tz":
        th = n(0) / 100;
        break;
      case "TL":
        tl = n(0);
        break;
      case "Ts":
        rise = n(0);
        break;
      case "Td":
        tlm = mul([1, 0, 0, 1, n(0), n(1)], tlm);
        tm = tlm;
        break;
      case "TD":
        tl = -n(1);
        tlm = mul([1, 0, 0, 1, n(0), n(1)], tlm);
        tm = tlm;
        break;
      case "Tm":
        tlm = [n(0), n(1), n(2), n(3), n(4), n(5)];
        tm = tlm;
        break;
      case "T*":
        tlm = mul([1, 0, 0, 1, 0, -tl], tlm);
        tm = tlm;
        break;
      case "Tj":
        if (args[0] instanceof PdfString) show(args[0]);
        break;
      case "'":
        tlm = mul([1, 0, 0, 1, 0, -tl], tlm);
        tm = tlm;
        if (args[0] instanceof PdfString) show(args[0]);
        break;
      case '"':
        tw = n(0);
        tc = n(1);
        tlm = mul([1, 0, 0, 1, 0, -tl], tlm);
        tm = tlm;
        if (args[2] instanceof PdfString) show(args[2]);
        break;
      case "TJ": {
        const arr = args[0];
        if (!Array.isArray(arr)) break;
        for (const x of arr) {
          if (x instanceof PdfString) show(x);
          else if (typeof x === "number") tm = mul([1, 0, 0, 1, (-x / 1000) * tfs * th, 0], tm);
        }
        break;
      }
      case "Do": {
        const xo = doc.resolve(xobjRes?.get(String(args[0])));
        if (xo instanceof PdfStream && xo.dict.get("Subtype") === "Form") {
          const m = doc.resolve(xo.dict.get("Matrix"));
          const fm: Matrix = Array.isArray(m)
            ? (m.map((v) => Number(doc.resolve(v))) as Matrix)
            : ID;
          const res = doc.dict(xo.dict.get("Resources")) ?? resources;
          pageGlyphs(doc, doc.decode(xo), res, mul(fm, ctm), out, depth + 1);
        }
        break;
      }
      case "BI": {
        // インライン画像は読み飛ばす（空白・EI・空白か終わり、のところまで）
        const b = contents;
        const isWs = (i: number) => WS.has(b[i] as number);
        let e = lx.pos;
        while (
          e + 2 < b.length &&
          !(isWs(e) && b[e + 1] === 0x45 && b[e + 2] === 0x49 && (e + 3 >= b.length || isWs(e + 3)))
        )
          e++;
        lx.pos = e + 2 < b.length ? e + 3 : b.length;
        break;
      }
      default:
        break;
    }
    args.length = 0;
  }
}

/** PDF の全ページの文字を読む */
export function readPdf(body: Uint8Array, limits: Partial<PdfLimits> = {}): PdfPage[] {
  if (latin1.decode(body.subarray(0, 5)) !== "%PDF-") throw new Error("PDF ではない");
  const doc = new PdfDocument(body, limits);
  return doc.pages().map(({ dict, resources, mediaBox }) => {
    const c = doc.resolve(dict.get("Contents"));
    const parts = Array.isArray(c) ? c.map((x) => doc.resolve(x)) : [c];
    const chunks = parts
      .filter((p): p is PdfStream => p instanceof PdfStream)
      .map((p) => doc.decode(p));
    const total = new Uint8Array(chunks.reduce((a, x) => a + x.length + 1, 0));
    let o = 0;
    for (const ch of chunks) {
      total.set(ch, o);
      total[o + ch.length] = 0x0a;
      o += ch.length + 1;
    }
    const glyphs: PdfGlyph[] = [];
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = mediaBox;
    pageGlyphs(doc, total, resources, [1, 0, 0, 1, -x0, -y0], glyphs, 0);
    return { width: x1 - x0, height: y1 - y0, glyphs };
  });
}
