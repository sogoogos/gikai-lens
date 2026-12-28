/** 投票率（投票者数 ÷ 当日有権者数。決定事項58） */
import type { VoterCounts } from "@gikai-lens/schema";

/** 投票率（%。小数第2位までに四捨五入。総務省の表と同じ桁） */
export function turnoutRate(c: VoterCounts): number {
  return Math.round((c.voters * 10_000) / c.electors) / 100;
}
