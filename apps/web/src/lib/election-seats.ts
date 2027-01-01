/**
 * 選挙の当選者の議席図（時間スライダー。#29）。
 * ビルド（はじめに出す回）とブラウザ（回を切り替えたとき）の両方で同じ配置を使うので、データを読み込むものをここに置かない
 */
import { assignSeats, layoutHemicycle, layoutRings } from "@gikai-lens/core/seat-layout";
import type { ColorToken } from "@gikai-lens/schema";
import { VIEW } from "./seat-view.ts";

/** 左から並べる党派の人数と色 */
export type SeatBlock = [count: number, color: ColorToken];

export interface ElectionSeat {
  x: string;
  y: string;
  r: string;
  color: ColorToken;
  /** 何番目の党派の席か */
  block: number;
}

/** 当選者の数だけの席を、党派の並びの順に左から割り当てる */
export function electionSeats(blocks: readonly SeatBlock[]): ElectionSeat[] {
  const layout = layoutHemicycle(blocks.reduce((n, [count]) => n + count, 0));
  const r = (layout.seatRadius * VIEW.radius).toFixed(1);
  return assignSeats(
    layout,
    blocks.map(([count], i) => ({ key: i, count })),
  ).map(({ seat, key }) => ({
    x: (VIEW.cx + seat.x * VIEW.radius).toFixed(1),
    y: (VIEW.cy - seat.y * VIEW.radius).toFixed(1),
    r,
    color: (key === null ? null : blocks[key]?.[1]) ?? "neutral",
    block: key ?? -1,
  }));
}

/**
 * 図に分けて置くまとまり。総選挙は当選者全員の1つ。半数ずつ選ぶ参議院は、外側の輪（その回の当選者）と
 * 内側の輪（前の回の当選者）の2つ（決定事項87）
 */
export type SeatRings = readonly [SeatBlock[]] | readonly [outer: SeatBlock[], inner: SeatBlock[]];

const sizeOf = (blocks: readonly SeatBlock[]) => blocks.reduce((n, [count]) => n + count, 0);

/** まとまりごとの席。輪が2つのときは外側・内側の順に並べ、block は外側の党派から続けて数える */
export function ringSeats(rings: SeatRings): ElectionSeat[] {
  const [outer, inner] = rings;
  if (!inner) return electionSeats(outer);
  const layout = layoutRings(sizeOf(outer), sizeOf(inner));
  const r = (layout.seatRadius * VIEW.radius).toFixed(1);
  const place = (seats: typeof layout.outer, blocks: readonly SeatBlock[], offset: number) => {
    const block = blocks.flatMap(([count], b) => Array.from({ length: count }, () => b));
    return seats.map((s, i) => ({
      x: (VIEW.cx + s.x * VIEW.radius).toFixed(1),
      y: (VIEW.cy - s.y * VIEW.radius).toFixed(1),
      r,
      color: blocks[block[i] ?? -1]?.[1] ?? "neutral",
      block: offset + (block[i] ?? 0),
    }));
  };
  return [...place(layout.outer, outer, 0), ...place(layout.inner, inner, outer.length)];
}

/** となりの回で、古いほうの外側の輪が、そのまま新しいほうの内側の輪になるか（同じ当選者の席として動かしてよいか） */
export function carriesOver(older: SeatRings, newer: SeatRings): boolean {
  const [outer, inner] = [older[0], newer[1]];
  return (
    inner !== undefined &&
    outer.length === inner.length &&
    outer.every(([n, color], i) => inner[i]?.[0] === n && inner[i]?.[1] === color)
  );
}
