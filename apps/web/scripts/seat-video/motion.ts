/**
 * 議席の移り変わりの動画（決定事項92）の動きの計算。
 * 動画を作る道具（main.ts）が型を外してブラウザでも読み込むので、ほかのファイルを読み込まない。
 *
 * - 続いている党派の席だけを、古い位置から新しい位置へ動かす。減った席は縮めて消し、増えた席はふくらませて出す。
 *   席をほかの党派の席に変えない（同じ人が党を移ったように見えないように）
 * - 選挙ごとに、席がそろった所で完全に止める
 */

export interface Seat {
  x: number;
  y: number;
  r: number;
  color: string;
  party: string;
}
export interface Round {
  /** 選挙の日（2026-02-08） */
  date: string;
  /** 第51回 */
  kai: string;
  total: number;
  parties: { name: string; n: number; color: string }[];
  /** 議席図の席（中心は CENTER） */
  seats: Seat[];
}
/** 1つの席の、前の回と次の回の位置。片方がなければ、現れる席・消える席 */
export type Link = readonly [before: Seat | null, after: Seat | null];

export const FPS = 30;
/** はじめの回で止まっている秒数 */
const START = 1.2;
/** 1回の選挙の秒数。うち MOVE 秒で席が移り、残りは止まっている */
const STEP = 2.2;
const MOVE = 1.75;
/** おわりの回で止まっている秒数 */
const END = 2.5;
/** 議席図の半円の中心（seat-view.ts の VIEW と同じ） */
const CENTER = { x: 500, y: 500 } as const;

export const clamp = (v: number): number => Math.min(1, Math.max(0, v));
export const ease = (k: number): number => (1 - Math.cos(Math.PI * clamp(k))) / 2;

/** 中心からの距離と、角度（左端が 0、右端が π） */
const polar = (s: Seat) => ({
  radius: Math.hypot(s.x - CENTER.x, CENTER.y - s.y),
  angle: Math.PI - Math.atan2(CENTER.y - s.y, s.x - CENTER.x),
});

/** 党派の名前 → 列（内側から数えた番号）→ 席 */
function groupSeats(seats: readonly Seat[]): Map<string, Map<number, Seat[]>> {
  const near = (s: Seat) => Math.round(polar(s).radius / 8);
  const radii = [...new Set(seats.map(near))].sort((a, b) => a - b);
  const groups = new Map<string, Map<number, Seat[]>>();
  for (const s of seats) {
    const rows = groups.get(s.party) ?? new Map<number, Seat[]>();
    groups.set(s.party, rows);
    const row = radii.indexOf(near(s));
    rows.set(row, [...(rows.get(row) ?? []), s]);
  }
  return groups;
}

/** 前の回の席と次の回の席を結ぶ。同じ党派の席どうしを、同じ列の中で左からの割合で結び、余りは別の列とも結ぶ */
export function linkSeats(before: readonly Seat[], after: readonly Seat[]): Link[] {
  const links: Link[] = [];
  const pair = (xs: readonly Seat[], ys: readonly Seat[]) => {
    const n = Math.min(xs.length, ys.length);
    const usedX = new Set<Seat>();
    const usedY = new Set<Seat>();
    for (let i = 0; i < n; i++) {
      const x = xs[Math.floor((i * xs.length) / n)];
      const y = ys[Math.floor((i * ys.length) / n)];
      if (!x || !y) continue;
      usedX.add(x);
      usedY.add(y);
      links.push([x, y]);
    }
    return { xs: xs.filter((s) => !usedX.has(s)), ys: ys.filter((s) => !usedY.has(s)) };
  };
  const a = groupSeats(before);
  const b = groupSeats(after);
  for (const party of new Set([...a.keys(), ...b.keys()])) {
    const from = a.get(party) ?? new Map<number, Seat[]>();
    const to = b.get(party) ?? new Map<number, Seat[]>();
    const rest = { xs: [] as Seat[], ys: [] as Seat[] };
    for (const row of new Set([...from.keys(), ...to.keys()])) {
      const left = pair(from.get(row) ?? [], to.get(row) ?? []);
      rest.xs.push(...left.xs);
      rest.ys.push(...left.ys);
    }
    const left = pair(rest.xs, rest.ys);
    for (const s of left.xs) links.push([s, null]);
    for (const s of left.ys) links.push([null, s]);
  }
  return links;
}

/** 席ごとの、動き始めの小さなずれ（0〜1。同じ席ならいつも同じ） */
const jitter = (s: Seat): number => {
  const v = Math.sin(s.x * 12.9898 + s.y * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/** 動きの k（0〜1）のときの席の位置と大きさ。左の席から順に、少しずつ遅れて動く。見えない席は null */
export function seatAt(
  [before, after]: Link,
  k: number,
): { x: number; y: number; r: number; color: string } | null {
  const seat = after ?? before;
  if (!seat) return null;
  const to = polar(seat);
  const from = before ? polar(before) : to;
  const late = (to.angle / Math.PI) * 0.13 + jitter(seat) * 0.07;
  const moved = ease((k - late) / 0.8);
  const radius = from.radius + (to.radius - from.radius) * moved;
  const angle = from.angle + (to.angle - from.angle) * moved;
  let r = seat.r;
  if (!before) r *= ease((k - 0.2 - late) / 0.6);
  else if (!after) r *= 1 - ease((k - late) / 0.6);
  else {
    // 遠くへ移る席は、途中で少し小さくする（ほかの席と重なっても見分けられるように）
    const far = Math.min(1, Math.abs(to.angle - from.angle) * 1.2);
    r = (before.r + (after.r - before.r) * moved) * (1 - 0.18 * far * Math.sin(Math.PI * moved));
  }
  if (r <= 0.3) return null;
  return {
    x: CENTER.x - Math.cos(angle) * radius,
    y: CENTER.y - Math.sin(angle) * radius,
    r,
    color: seat.color,
  };
}

/** 動画のコマの数 */
export const frameCount = (rounds: number): number =>
  Math.round((START + (rounds - 1) * STEP - (STEP - MOVE) + END) * FPS);

export interface Moment {
  /** 向かっている（または止まっている）回の番号 */
  round: number;
  /** 前の回からの動きの進み（0〜1）。止まっているあいだは 1 */
  k: number;
  /** 同じ絵のコマは、同じ名前になる */
  key: string;
}
/** コマの番号 → いつの、どの動きか */
export function momentAt(frame: number, rounds: number): Moment {
  const t = frame / FPS - START;
  const round = t < 0 ? 0 : Math.min(rounds - 1, Math.floor(t / STEP) + 1);
  const k = t < 0 ? 1 : clamp((t - (round - 1) * STEP) / MOVE);
  return { round, k, key: k === 1 ? `stop${round}` : `f${frame}` };
}

/** 年・党派の名前と人数。動き始めにすぐ入れ替える（読む時間を長く取る） */
export function labelAt({ round, k }: Moment): { round: number; opacity: number } {
  if (round === 0) return { round: 0, opacity: 1 };
  return k < 0.07
    ? { round: round - 1, opacity: 1 - k / 0.07 }
    : { round, opacity: clamp((k - 0.07) / 0.09) };
}
