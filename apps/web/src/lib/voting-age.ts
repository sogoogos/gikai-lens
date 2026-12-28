/**
 * 選挙権の年齢が変わった回の注（決定事項58）。投票率を回どうしで見比べるときに、有権者の範囲が違うことを知らせる。
 * 回は選挙の ID で決める（サンプルの架空の選挙には当たらない）
 */
import type { Election } from "@gikai-lens/schema";

/** 18歳以上になって初めての総選挙と通常選挙 */
const FIRST_ELECTIONS: readonly string[] = ["election-shugiin-48", "election-sangiin-24"];

export const VOTING_AGE_SOURCES = [
  {
    publisher: "総務省",
    title: "衆議院議員総選挙・参議院議員通常選挙における投票率の推移",
    url: "https://www.soumu.go.jp/main_content/000255919.pdf",
    retrievedAt: "2026-12-28",
  },
  {
    publisher: "総務省",
    title: "主権者教育の推進に関する有識者会議 とりまとめ",
    url: "https://www.soumu.go.jp/main_content/000474648.pdf",
    retrievedAt: "2026-12-28",
  },
] as const;

/** 並べた回（古い順）の途中で選挙権の年齢が変わっていれば、変わった回。変わる前の回が並んでいなければ null */
export function votingAgeChange<T extends Pick<Election, "id">>(elections: readonly T[]): T | null {
  const i = elections.findIndex((e) => FIRST_ELECTIONS.includes(e.id));
  return i > 0 ? (elections[i] ?? null) : null;
}
