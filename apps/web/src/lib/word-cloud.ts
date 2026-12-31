/**
 * 言葉を、レンズ（円）の中に重ならないように並べる（決定事項78）。ビルドのときに計算し、できた位置だけをページに書き出す。
 * 字の大きさは発言の数だけで決め、数の多い言葉から順に中央から置く。同じデータなら、いつも同じ並びになる
 */
export interface CloudWord {
  word: string;
  speeches: number;
}
export interface Placed<T extends CloudWord> {
  item: T;
  x: number;
  y: number;
  size: number;
  vertical: boolean;
}
export interface LensOptions {
  /** 円の直径（枠を含む） */
  diameter: number;
  /** 字の大きさの下限と上限（上限は、円が埋まるように伸び縮みする） */
  min: number;
  max: number;
  gap: number;
  /** 横書きだけにする言葉（英字のほかに） */
  flat?: RegExp;
}

const LATIN = /[A-Za-z]/;
/** 字の幅（大きさを1としたとき）。英字は全角より狭い */
const widthOf = (word: string) => [...word].reduce((n, c) => n + (LATIN.test(c) ? 0.84 : 1), 0);

type Box = [left: number, top: number, right: number, bottom: number];

function place<T extends CloudWord>(
  words: readonly T[],
  { diameter, gap, flat }: LensOptions,
  min: number,
  max: number,
): Placed<T>[] | null {
  const r = diameter / 2;
  const inner = r - diameter * 0.017;
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const spots: { x: number; y: number; d: number }[] = [];
  for (let y = 0; y < diameter; y += 3)
    for (let x = 0; x < diameter; x += 3)
      if (Math.hypot(x - r, y - r) <= inner)
        spots.push({ x, y, d: Math.hypot(x - r, (y - r) * 1.15) + random() * 14 });
  spots.sort((a, b) => a.d - b.d);
  const inside = ([l, t, right, b]: Box) =>
    [l, right].every((x) => [t, b].every((y) => Math.hypot(x - r, y - r) <= inner));

  const root = (n: number) => Math.sqrt(n);
  const hi = root(words[0]?.speeches ?? 1);
  const lo = root(words.at(-1)?.speeches ?? 0);
  const boxes: Box[] = [];
  const out: Placed<T>[] = [];
  for (const [k, item] of words.entries()) {
    const share = hi === lo ? 0 : (root(item.speeches) - lo) / (hi - lo);
    const size = min + (max - min) * share ** 1.6;
    const latin = LATIN.test(item.word);
    const first = !latin && k > 1 && [...item.word].length <= 6 && random() < 0.3;
    let found: Placed<T> | null = null;
    for (const vertical of latin || flat?.test(item.word) ? [false] : [first, !first]) {
      const long = widthOf(item.word) * size;
      const w = (vertical ? size : long) + gap * 1.6;
      const h = (vertical ? long : size) + gap;
      for (const { x, y } of spots) {
        const box: Box = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
        if (!inside(box)) continue;
        if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]))
          continue;
        boxes.push(box);
        found = { item, x, y, size, vertical };
        break;
      }
      if (found) break;
    }
    if (!found) return null;
    out.push(found);
  }
  return out;
}

/**
 * 全部の言葉が入る、いちばん大きい字で並べる。words は発言の数の多い順。
 * いちばん小さい字でも入りきらないときは、発言の少ない言葉から図に載せない（言葉の長い月でも、ビルドを止めないため。
 * ページの一覧には全部の言葉を出している）
 */
export function lensCloud<T extends CloudWord>(words: readonly T[], o: LensOptions): Placed<T>[] {
  for (let count = words.length; count > 0; count--) {
    const shown = words.slice(0, count);
    for (let zoom = 2.2; zoom >= 0.4; zoom -= 0.05) {
      const min = o.min * Math.min(1.5, Math.max(1, zoom));
      const placed = place(shown, o, min, Math.max(min, o.max * zoom));
      if (placed) return placed;
    }
  }
  return [];
}

/**
 * レンズの後ろに敷く言葉の行（会議録の紙面のように見せる）。1行に width 分の言葉を、順に流し込む。
 * 行ごとにずらして始め、終わりは枠で切る。言葉が足りなければ、はじめに戻る
 */
export function backgroundRows(
  words: readonly string[],
  o: { width: number; rows: number; size: number },
): { words: string[]; offset: number }[] {
  if (words.length === 0) return [];
  let next = 0;
  return Array.from({ length: o.rows }, (_, row) => {
    const offset = -((row * 37) % 90);
    const line: string[] = [];
    for (let used = offset; used < o.width; ) {
      const word = words[next++ % words.length] ?? "";
      line.push(word);
      used += (widthOf(word) + 1) * o.size;
    }
    return { words: line, offset };
  });
}
