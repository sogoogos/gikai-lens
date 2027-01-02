/**
 * 半円の議席図（模式図）の配置。実際の議場の座席とは異なる。
 *
 * 1. 同心円の行を作る（既定11行）
 * 2. 各行の席数を半径に比例配分する（最大剰余法で合計＝定数を保証）
 * 3. 全席を角度順（左→右）に並べる
 * 4. 左から順にグループ（会派）へ割り当てる
 * 5. グループの中では、前（内側の行）から順に人を割り当てる（fillFromFront）
 *
 * 半数ずつ選ぶ議会の図では、行を外側と内側の2つの輪に分ける（layoutRings）。
 *
 * 座標は外周半径1の単位系。中心 (0,0)、x は左が負、y は上が正（0〜1）。
 */

export type SeatPosition = {
  /** 左から数えた通し番号（0始まり） */
  index: number;
  row: number;
  x: number;
  y: number;
  /** ラジアン。π が左端、0 が右端 */
  angle: number;
};

export type HemicycleLayout = {
  seats: SeatPosition[];
  /** 席（円）の半径 */
  seatRadius: number;
  rows: number;
  innerRadius: number;
};

export type LayoutOptions = {
  rows?: number;
  /** 内周の半径（外周＝1に対する比） */
  innerRadius?: number;
};

/** 最大剰余法で total を weights の比に配分する */
export function apportion(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (sum <= 0) throw new Error("weights の合計が0");
  const ideal = weights.map((w) => (total * w) / sum);
  const counts = ideal.map(Math.floor);
  let rest = total - counts.reduce((s, c) => s + c, 0);
  const order = ideal
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    // 剰余が同じなら外側（i が大きい）を優先し、毎回同じ結果にする
    .sort((a, b) => b.frac - a.frac || b.i - a.i);
  for (const { i } of order) {
    if (rest <= 0) break;
    counts[i] = (counts[i] ?? 0) + 1;
    rest--;
  }
  return counts;
}

/** 席数に応じた行数（少ない議会でも潰れないように） */
export function defaultRows(total: number): number {
  if (total <= 0) return 0;
  return Math.max(1, Math.min(11, Math.round(Math.sqrt(total / 3.8))));
}

export function layoutHemicycle(total: number, options: LayoutOptions = {}): HemicycleLayout {
  if (!Number.isInteger(total) || total < 0) throw new Error(`席数が不正: ${total}`);
  const rows = Math.min(options.rows ?? defaultRows(total), Math.max(total, 1));
  const innerRadius = options.innerRadius ?? 0.38;
  if (total === 0) return { seats: [], seatRadius: 0, rows: 0, innerRadius };

  const radii = Array.from({ length: rows }, (_, i) =>
    rows === 1 ? (innerRadius + 1) / 2 : innerRadius + ((1 - innerRadius) * i) / (rows - 1),
  );
  const { seats, arcGap } = placeRows(total, radii);

  // 隣の席と重ならない半径
  const radialGap = rows === 1 ? 1 - innerRadius : (1 - innerRadius) / (rows - 1);
  const seatRadius = 0.42 * Math.min(radialGap, arcGap);

  return { seats, seatRadius, rows, innerRadius };
}

/** 行（半径の並び）に席を配り、左から角度の順に並べる。arcGap は同じ行の隣の席との間隔のうち、いちばん狭いもの */
function placeRows(total: number, radii: number[]): { seats: SeatPosition[]; arcGap: number } {
  const perRow = apportion(total, radii);

  const raw: Omit<SeatPosition, "index">[] = [];
  perRow.forEach((n, row) => {
    const r = radii[row] ?? 1;
    for (let k = 0; k < n; k++) {
      const angle = n === 1 ? Math.PI / 2 : Math.PI * (1 - k / (n - 1));
      raw.push({ row, angle, x: r * Math.cos(angle), y: r * Math.sin(angle) });
    }
  });

  // 角度の大きい順（左→右）。同じ角度なら内側から
  raw.sort((a, b) => b.angle - a.angle || a.row - b.row);
  const seats = raw.map((s, index) => ({ index, ...s }));

  let arcGap = Number.POSITIVE_INFINITY;
  perRow.forEach((n, row) => {
    if (n > 1) arcGap = Math.min(arcGap, chord(radii[row] ?? 1, Math.PI / (n - 1)));
  });
  return { seats, arcGap };
}

export type RingsLayout = {
  outer: SeatPosition[];
  inner: SeatPosition[];
  /** 席（円）の半径 */
  seatRadius: number;
};

/** 2つの輪のあいだに空ける幅（行の間隔に対する比） */
const RING_GAP = 0.9;

/**
 * 外側と内側の2つの輪に分けた半円。半数ずつ選ぶ議会で、今回の当選者を外側、前の回の当選者を内側に置く。
 * 行の数は1つの半円のときと同じにし、席の大きさがそろうように、行の長さの比が人数の比に最も近い所で分ける。
 */
export function layoutRings(
  outer: number,
  inner: number,
  options: LayoutOptions = {},
): RingsLayout {
  for (const n of [outer, inner])
    if (!Number.isInteger(n) || n < 0) throw new Error(`席数が不正: ${n}`);
  const rows = Math.max(2, options.rows ?? defaultRows(outer + inner));
  const innerRadius = options.innerRadius ?? 0.36;
  const step = (1 - innerRadius) / (rows - 1 + RING_GAP);
  const split = (k: number) => ({
    outer: Array.from({ length: k }, (_, i) => 1 - (k - 1 - i) * step),
    inner: Array.from({ length: rows - k }, (_, i) => innerRadius + i * step),
  });
  const sum = (radii: number[]) => radii.reduce((s, r) => s + r, 0);
  const share = outer + inner === 0 ? 0.5 : outer / (outer + inner);
  const off = (k: number) => {
    const { outer: o, inner: i } = split(k);
    return Math.abs(sum(o) / (sum(o) + sum(i)) - share);
  };
  let best = 1;
  for (let k = 2; k < rows; k++) if (off(k) < off(best)) best = k;
  const radii = split(best);
  const a = placeRows(outer, radii.outer);
  const b = placeRows(inner, radii.inner);
  return {
    outer: a.seats,
    inner: b.seats,
    seatRadius: 0.42 * Math.min(step, a.arcGap, b.arcGap),
  };
}

function chord(r: number, theta: number): number {
  return 2 * r * Math.sin(theta / 2);
}

export type SeatGroup<K> = { key: K; count: number };

/**
 * 左から順にグループへ席を割り当てる。席が余った分は「欠員」（key=null）として右端に置く。
 */
export function assignSeats<K>(
  layout: HemicycleLayout,
  groups: SeatGroup<K>[],
): { seat: SeatPosition; key: K | null }[] {
  const needed = groups.reduce((s, g) => s + g.count, 0);
  if (needed > layout.seats.length) {
    throw new Error(`議席数 ${layout.seats.length} に対して ${needed} 人を割り当てようとした`);
  }
  const out: { seat: SeatPosition; key: K | null }[] = [];
  let i = 0;
  for (const g of groups) {
    for (let c = 0; c < g.count; c++) {
      const seat = layout.seats[i++];
      if (seat) out.push({ seat, key: g.key });
    }
  }
  for (; i < layout.seats.length; i++) {
    const seat = layout.seats[i];
    if (seat) out.push({ seat, key: null });
  }
  return out;
}

/**
 * 1つのまとまりの席に、前（内側の行）から順に人を割り当てる。同じ行の中は左から。
 * people は前に座る順。返り値は、席の index → 人
 */
export function fillFromFront<T>(
  seats: readonly SeatPosition[],
  people: readonly T[],
): Map<number, T> {
  if (seats.length !== people.length)
    throw new Error(`席 ${seats.length} と人 ${people.length} の数が合わない`);
  const front = [...seats].sort((a, b) => a.row - b.row || a.index - b.index);
  return new Map(front.map((s, i) => [s.index, people[i] as T]));
}
