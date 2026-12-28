/** 投票率の表示用データ（決定事項58）。率は、総務省の有権者数・投票者数から計算する */
import { turnoutRate } from "@gikai-lens/core";
import type { Election, ElectionTurnout } from "@gikai-lens/schema";
import { ds } from "./data.ts";

const byElection = new Map(ds.electionTurnout.map((t) => [t.electionId, t]));

/** その回の有権者数・投票者数。まだなければ null */
export const turnoutOf = (e: Election): ElectionTurnout | null => byElection.get(e.id) ?? null;

/** 「56.26%」。総務省の表と同じ小数第2位まで */
export const formatTurnout = (c: ElectionTurnout["national"]) => `${turnoutRate(c).toFixed(2)}%`;

/** 投票率の対象（小選挙区・選挙区）の表示名 */
export const turnoutKindLabel = (t: ElectionTurnout) =>
  t.kind === "single-member" ? "小選挙区" : "選挙区";
