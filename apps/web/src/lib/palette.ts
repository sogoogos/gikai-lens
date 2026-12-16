/**
 * 会派・党派の色（決定事項38）。低彩度のまま、次のように決めた：
 * - となりに並ぶ会派（議員の多い順に c1 から割り当てる）で、濃い色と淡い色が交互になるようにする。
 *   色の見え方が違う人や白黒でも、会派の境目が分かるように
 * - どの色にも、同じ色合いの濃い縁（line。白い背景との明るさの比 3:1 以上）を付ける。淡い色の席の形が見えるように
 * 政党のイメージカラーとは関係なく、濃い・淡いに意味はない。
 * 同じ値を styles/global.css にも書く（test/palette.test.ts で合っているかを確かめる）。
 */
import type { ColorToken } from "@gikai-lens/schema";

export const PALETTE: Record<ColorToken, { fill: string; line: string }> = {
  c1: { fill: "#6f8bbb", line: "#637ca7" },
  c2: { fill: "#ecd0ad", line: "#897964" },
  c3: { fill: "#368a7f", line: "#35887d" },
  c4: { fill: "#beb9df", line: "#7b7891" },
  c5: { fill: "#b39a4c", line: "#8e7a3c" },
  c6: { fill: "#c2e7fd", line: "#6a7e8a" },
  c7: { fill: "#ad735e", line: "#a66e5a" },
  c8: { fill: "#cce8d6", line: "#6f7e75" },
  c9: { fill: "#7a658f", line: "#7a658f" },
  c10: { fill: "#cab7aa", line: "#857970" },
  c11: { fill: "#576cab", line: "#576cab" },
  c12: { fill: "#c9b98a", line: "#857a5b" },
  neutral: { fill: "#97a2b1", line: "#747c87" },
};

/** 欠員の席の縁（白い背景との明るさの比 3:1 以上） */
export const VACANT_LINE = "#7f8da0";
