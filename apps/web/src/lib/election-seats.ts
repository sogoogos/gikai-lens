/**
 * 総選挙の当選者の議席図（時間スライダー。#29）。
 * ビルド（はじめに出す回）とブラウザ（回を切り替えたとき）の両方で同じ配置を使うので、データを読み込むものをここに置かない
 */
import { assignSeats, layoutHemicycle } from "@gikai-lens/core/seat-layout";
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
