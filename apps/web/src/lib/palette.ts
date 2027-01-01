/**
 * 会派・党派の色（決定事項38）。低彩度のまま、次のように決めた：
 * - 決めたとき（2026-12-16）の衆議院・参議院の議席図の並びで、濃い色と淡い色が交互になるようにする。
 *   色の見え方が違う人や白黒でも、会派の境目が分かるように
 * - どの2色も、色の見え方が違っても同じ色に見えないようにする。色は会派に付いたままで、議員の数の順が
 *   入れ替わってとなりの組が変わっても付け直さないため（並びは test/palette.test.ts に書いてある）
 * - どの色にも、同じ色合いの濃い縁（line。白い背景との明るさの比 3:1 以上）を付ける。淡い色の席の形が見えるように
 * - 淡い色も、欠員の席（白）・非該当の席（薄い灰色）と見分けられる濃さにする
 * 政党のイメージカラーとは関係なく、濃い・淡いに意味はない。
 * 同じ値を styles/global.css にも書く（test/palette.test.ts で合っているかを確かめる）。
 */
import type { ColorToken } from "@gikai-lens/schema";

export const PALETTE: Record<ColorToken, { fill: string; line: string }> = {
  c1: { fill: "#718ebe", line: "#637ca6" },
  c2: { fill: "#efd2a9", line: "#897961" },
  c3: { fill: "#4d937f", line: "#478775" },
  c4: { fill: "#bab0e4", line: "#7e779a" },
  c5: { fill: "#ac9547", line: "#8d7a3a" },
  c6: { fill: "#b0dcf8", line: "#657e8f" },
  c7: { fill: "#a76758", line: "#a76758" },
  c8: { fill: "#b4d4bf", line: "#6d8074" },
  c9: { fill: "#c3bc7d", line: "#817c52" },
  c10: { fill: "#d3af96", line: "#8f7766" },
  c11: { fill: "#576baa", line: "#576baa" },
  c12: { fill: "#79658f", line: "#79658f" },
  c13: { fill: "#68414a", line: "#68414a" },
  neutral: { fill: "#9296a6", line: "#787b88" },
};

/** 欠員の席の縁（白い背景との明るさの比 3:1 以上） */
export const VACANT_LINE = "#7c8a9d";

const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** 会派・党派の色の上に書く字の色。黒い字と白い字のうち、読みやすいほう */
export const labelColor = (t: ColorToken): "#000000" | "#ffffff" => {
  const l = luminance(PALETTE[t].fill) + 0.05;
  return l / (luminance("#000000") + 0.05) >= 1.05 / l ? "#000000" : "#ffffff";
};
