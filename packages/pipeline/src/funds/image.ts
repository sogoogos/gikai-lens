/**
 * 報告書のページの画像（白黒の濃淡）から、表の罫線を見つけて行ごとに切り出す（#78・決定事項43）。
 * 画像を扱う道具は足さず、pdftoppm が書き出す PGM を読み、PNG にして tesseract と Claude に渡す。どれも純粋な関数。
 */
import { deflateSync } from "node:zlib";

/** 8ビットの濃淡の画像（0 が黒、255 が白） */
export interface Gray {
  w: number;
  h: number;
  d: Uint8Array;
}

/** pdftoppm -gray の出力（PGM の P5）を読む */
export function parsePgm(b: Uint8Array): Gray {
  let i = 0;
  const token = () => {
    // 空白と、# から行の終わりまでの注釈を飛ばす
    for (;;) {
      const c = b[i];
      if (c === undefined) throw new Error("PGM の見出しが途中で終わっています");
      if (c === 0x23) while (i < b.length && b[i] !== 0x0a) i++;
      else if (c > 0x20) break;
      else i++;
    }
    let s = "";
    for (let c = b[i]; c !== undefined && c > 0x20; c = b[++i]) s += String.fromCharCode(c);
    return s;
  };
  if (token() !== "P5") throw new Error("PGM（P5）ではありません");
  const w = Number(token());
  const h = Number(token());
  if (token() !== "255") throw new Error("8ビットの PGM ではありません");
  i++;
  if (b.length < i + w * h) throw new Error("PGM の画素が足りません");
  return { w, h, d: Uint8Array.from(b.subarray(i, i + w * h)) };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  let c = 0xffffffff;
  for (const x of body) c = (CRC[(c ^ x) & 0xff] ?? 0) ^ (c >>> 8);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}
/** 濃淡の PNG にする */
export function toPng(g: Gray): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(g.w, 0);
  head.writeUInt32BE(g.h, 4);
  head.set([8, 0, 0, 0, 0], 8);
  const raw = Buffer.alloc((g.w + 1) * g.h);
  for (let y = 0; y < g.h; y++) raw.set(g.d.subarray(y * g.w, (y + 1) * g.w), y * (g.w + 1) + 1);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 切り出す（画像の外にはみ出す分は除く） */
export function crop(g: Gray, r: Rect): Gray {
  const x = Math.min(Math.max(0, Math.round(r.x)), g.w);
  const y = Math.min(Math.max(0, Math.round(r.y)), g.h);
  const w = Math.max(0, Math.min(Math.round(r.w), g.w - x));
  const h = Math.max(0, Math.min(Math.round(r.h), g.h - y));
  const d = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) d.set(g.d.subarray((y + j) * g.w + x, (y + j) * g.w + x + w), j * w);
  return { w, h, d };
}

/** まわりに白い余白を足す（tesseract は、字が端に付いていると読みにくい） */
export function pad(g: Gray, p: number): Gray {
  const w = g.w + 2 * p;
  const h = g.h + 2 * p;
  const d = new Uint8Array(w * h).fill(255);
  for (let j = 0; j < g.h; j++) d.set(g.d.subarray(j * g.w, (j + 1) * g.w), (j + p) * w + p);
  return { w, h, d };
}

/** これより濃い画素を、線や字とみる */
const DARK = 170;

/**
 * 黒い画素が min 以上続く所（切れ目は gap まで許す）を、横（step = 1）か縦（step = w）にたどる。
 * 見つけた並びの、始まりと終わりの位置を渡す
 */
function eachRun(
  g: Gray,
  dir: "h" | "v",
  min: number,
  gap: number,
  found: (line: number, from: number, to: number) => void,
) {
  const lines = dir === "h" ? g.h : g.w;
  const len = dir === "h" ? g.w : g.h;
  for (let l = 0; l < lines; l++) {
    let from = -1;
    let last = -1;
    for (let i = 0; i <= len; i++) {
      const dark = i < len && (g.d[dir === "h" ? l * g.w + i : i * g.w + l] ?? 255) < DARK;
      if (dark) {
        if (from < 0) from = i;
        last = i;
      } else if (from >= 0 && (i === len || i - last > gap)) {
        if (last - from + 1 >= min) found(l, from, last);
        from = -1;
      }
    }
  }
}

/** 横の罫線の一部らしい画素（0.25 インチ以上続く横の黒い並び）。1 が罫線 */
function horizontalRuns(g: Gray, dpi: number): Uint8Array {
  const out = new Uint8Array(g.w * g.h);
  eachRun(g, "h", Math.round(dpi * 0.25), 2, (y, from, to) => {
    out.fill(1, y * g.w + from, y * g.w + to + 1);
  });
  return out;
}

/** 傾きを探す範囲と細かさ（1画素右へ行くと何画素下がるか。0.03 はおよそ1.7度） */
const SKEW_MAX = 0.03;
const SKEW_STEP = 0.001;

/** スキャンの傾き。罫線の画素を、傾けて行ごとに足したときに、いちばん行が集まる値 */
export function skewOf(g: Gray, dpi: number): number {
  const runs = horizontalRuns(g, dpi);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < g.h; y++)
    for (let x = 0; x < g.w; x += 6)
      if (runs[y * g.w + x]) {
        xs.push(x - g.w / 2);
        ys.push(y);
      }
  const margin = Math.ceil((SKEW_MAX * g.w) / 2) + 1;
  let best = -1;
  let skew = 0;
  const steps = Math.round(SKEW_MAX / SKEW_STEP);
  for (let a = -steps; a <= steps; a++) {
    const s = a * SKEW_STEP;
    const rows = new Float64Array(g.h + 2 * margin);
    for (let i = 0; i < xs.length; i++) {
      const y = Math.round((ys[i] ?? 0) - s * (xs[i] ?? 0)) + margin;
      rows[y] = (rows[y] ?? 0) + 1;
    }
    let e = 0;
    for (const v of rows) e += v * v;
    // 同じくらい集まるなら、傾きの小さいほう
    if (e > best || (e === best && Math.abs(s) < Math.abs(skew))) {
      best = e;
      skew = s;
    }
  }
  return skew;
}

/** 傾きを直す（列ごとに上下へずらす。傾きは小さいので、字の形はほとんど変わらない） */
export function deskew(g: Gray, skew: number): Gray {
  if (skew === 0) return g;
  const d = new Uint8Array(g.w * g.h).fill(255);
  for (let x = 0; x < g.w; x++) {
    const dy = Math.round(skew * (x - g.w / 2));
    for (let y = Math.max(0, -dy); y < Math.min(g.h, g.h - dy); y++)
      d[y * g.w + x] = g.d[(y + dy) * g.w + x] ?? 255;
  }
  return { w: g.w, h: g.h, d };
}

/** 罫線（長い横と縦の線）を消す。字の画は短いので残る。行の字だけを読ませるため */
export function withoutRules(g: Gray, dpi: number): Gray {
  const d = Uint8Array.from(g.d);
  const gap = Math.max(1, Math.round(dpi / 150));
  eachRun(g, "h", Math.round(dpi * 0.45), gap, (y, from, to) => {
    d.fill(255, y * g.w + from, y * g.w + to + 1);
  });
  eachRun(g, "v", Math.round(dpi * 0.32), gap, (x, from, to) => {
    for (let y = from; y <= to; y++) d[y * g.w + x] = 255;
  });
  return { w: g.w, h: g.h, d };
}

/** 表の横の罫線（y：上の端、y2：下の端、x1〜x2：左右の端） */
export interface Rule {
  y: number;
  y2: number;
  x1: number;
  x2: number;
}

/** 罫線とみる、ページの幅に対する長さ */
const RULE_WIDTH = 0.25;

/** 表の横の罫線を、上から順に */
export function horizontalRules(g: Gray, dpi: number): Rule[] {
  const runs = horizontalRuns(g, dpi);
  // スキャンの線は2〜3画素の幅でゆれるので、何行かをまとめて数える
  const tol = Math.max(1, Math.round(dpi / 70));
  const rows = Array.from({ length: g.h }, (_, y) => {
    let n = 0;
    let x1 = g.w;
    let x2 = 0;
    for (let x = 0; x < g.w; x += 2) {
      let hit = false;
      for (let k = 0; k < tol && y + k < g.h && !hit; k++) hit = runs[(y + k) * g.w + x] === 1;
      if (!hit) continue;
      n++;
      if (x < x1) x1 = x;
      if (x > x2) x2 = x;
    }
    return { cover: (n * 2) / g.w, x1, x2 };
  });
  const out: Rule[] = [];
  for (let y = 0; y < g.h; y++) {
    let best = rows[y];
    if (!best || best.cover < RULE_WIDTH) continue;
    let end = y;
    for (let r = rows[end + 1]; r && r.cover >= RULE_WIDTH * 0.9; r = rows[++end + 1])
      if (r.cover > best.cover) best = r;
    out.push({ y, y2: Math.min(g.h, end + tol), x1: best.x1, x2: best.x2 });
    y = end + tol;
  }
  return out;
}

/** 行の中の、縦の罫線の位置（行の高さのほとんどが黒い列） */
export function verticalRules(g: Gray, row: Rect, dpi: number): number[] {
  const out: number[] = [];
  for (let x = Math.max(1, row.x); x < Math.min(g.w - 1, row.x + row.w); x++) {
    const last = out.at(-1);
    if (last !== undefined && x - last < dpi * 0.1) continue;
    let dark = 0;
    for (let y = row.y; y < row.y + row.h; y++) {
      const i = y * g.w + x;
      if (Math.min(g.d[i - 1] ?? 255, g.d[i] ?? 255, g.d[i + 1] ?? 255) < DARK) dark++;
    }
    if (dark >= row.h * 0.95) out.push(x);
  }
  return out;
}

/**
 * 字のあいだの広い空き（何も書かれていない縦の帯）を詰める。「合　　　計」のように離れた字は、OCR が字の並びとみないため。
 * 2画素までの点は、スキャンの汚れとみて空きに数える
 */
export function squeeze(g: Gray, dpi: number): Gray {
  const keep = Math.round(dpi * 0.06);
  const columns: number[] = [];
  let run = 0;
  for (let x = 0; x < g.w; x++) {
    let black = 0;
    for (let y = 0; y < g.h && black <= 2; y++) if ((g.d[y * g.w + x] ?? 255) < DARK) black++;
    run = black <= 2 ? run + 1 : 0;
    if (run <= keep) columns.push(x);
  }
  const w = columns.length;
  const d = new Uint8Array(w * g.h);
  for (let y = 0; y < g.h; y++)
    for (const [i, x] of columns.entries()) d[y * w + i] = g.d[y * g.w + x] ?? 255;
  return { w, h: g.h, d };
}

/** まわり8画素のうち黒が1つ以下の黒い画素（スキャンの細かい汚れ）を消す */
export function despeckle(g: Gray): Gray {
  const d = Uint8Array.from(g.d);
  const black = (x: number, y: number) =>
    x >= 0 && x < g.w && y >= 0 && y < g.h && (g.d[y * g.w + x] ?? 255) < DARK ? 1 : 0;
  for (let y = 0; y < g.h; y++)
    for (let x = 0; x < g.w; x++) {
      if (!black(x, y)) continue;
      let n = -1;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) n += black(x + i, y + j);
      if (n <= 1) d[y * g.w + x] = 255;
    }
  return { w: g.w, h: g.h, d };
}

/** まわり9画素の平均でぼかす（白黒2値のスキャンの、字のぎざぎざをならす） */
export function smooth(g: Gray): Gray {
  const d = new Uint8Array(g.w * g.h);
  for (let y = 0; y < g.h; y++)
    for (let x = 0; x < g.w; x++) {
      let sum = 0;
      let n = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(g.h - 1, y + 1); j++)
        for (let i = Math.max(0, x - 1); i <= Math.min(g.w - 1, x + 1); i++) {
          sum += g.d[j * g.w + i] ?? 255;
          n++;
        }
      d[y * g.w + x] = Math.round(sum / n);
    }
  return { w: g.w, h: g.h, d };
}

/** 大きな斜めの線とみる長さ（ページの高さに対する割合）と、その線の上で黒いところの割合 */
const CROSS_HEIGHT = 0.6;
const CROSS_COVER = 0.8;
/** 線から左右に少し（1/10 インチ）ずらしたところの黒い割合が、線の上よりこれだけ低ければ、線とみる */
const CROSS_CONTRAST = 0.25;

/**
 * ページの全体が、大きな斜めの線（×か／）で消されているか。訂正した報告書には、訂正前のページを×で消して、訂正後のページと
 * 並べて綴じてあるものがある。消されたページの中でも合計は合うので、照合では気づけない。
 *
 * 1インチ40画素に縮めて（黒が1つでもあれば黒）、上の辺の近くと下の辺の近くを結ぶ、傾きのある線を全部ためす。
 * 字や罫線の上を通る線は、黒いところがとぎれるので当たらない。全面に細かい網がかかったスキャンは、どこも黒くなるので、
 * 線の左右が白いことも確かめる（網の上に×があるページのために、細かい汚れを消した画像でもためす）
 */
export function crossedOut(g: Gray, dpi: number): boolean {
  return hasDiagonal(g, dpi) || hasDiagonal(despeckle(g), dpi);
}

function hasDiagonal(g: Gray, dpi: number): boolean {
  const k = Math.max(1, Math.round(dpi / 40));
  const w = Math.floor(g.w / k);
  const h = Math.floor(g.h / k);
  const small = new Uint8Array(w * h);
  for (let y = 0; y < h * k; y++)
    for (let x = 0; x < w * k; x++)
      if ((g.d[y * g.w + x] ?? 255) < DARK) small[Math.floor(y / k) * w + Math.floor(x / k)] = 1;
  const rows = Math.floor(h * CROSS_HEIGHT);
  const top = Math.floor((h - rows) / 2);
  const need = rows * CROSS_COVER;
  /** 線が top の行で x0、rows 行下で x1 を通るとき、その上の黒い画素の数。least に届かないと分かれば途中でやめる */
  const black = (x0: number, x1: number, least: number) => {
    let hit = 0;
    for (let i = 0; i < rows; i++) {
      const x = x0 + Math.round(((x1 - x0) * i) / rows);
      if (x >= 0 && x < w && small[(top + i) * w + x]) hit++;
      if (hit + (rows - 1 - i) < least) break;
    }
    return hit;
  };
  // 縦の罫線に近いもの（傾きの小さいもの）はためさない
  const lean = Math.floor(rows * 0.4);
  const aside = 4;
  for (let x0 = 0; x0 < w; x0++)
    for (let x1 = 0; x1 < w; x1++) {
      if (Math.abs(x1 - x0) < lean) continue;
      const hit = black(x0, x1, need);
      if (hit < need) continue;
      const beside = Math.max(black(x0 - aside, x1 - aside, 0), black(x0 + aside, x1 + aside, 0));
      if (hit - beside >= rows * CROSS_CONTRAST) return true;
    }
  return false;
}
