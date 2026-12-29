/**
 * 選挙の結果の数が「速報結果」によることの注記（#106。決定事項37）。
 * 速報かどうかは出典の題名で見分けるので、確定した資料に替えた回には、自動で出なくなる
 */
import type { Source } from "@gikai-lens/schema";

type Titled = Pick<Source, "title" | "publisher">;

export const isPreliminary = (s: Titled): boolean => s.title.includes("速報");

/**
 * 数のそばに書く注記。速報の資料がなければ null。
 * what は、その場所に出している数（「得票数」「当選人数と得票数」など）。
 * rounds は、速報によるものが一部の回だけのときの、その回の名前
 */
export function preliminaryNote(
  what: string,
  sources: readonly Titled[],
  rounds: readonly string[] = [],
): string | null {
  const s = sources.find(isPreliminary);
  if (!s) return null;
  const which = rounds.length > 0 ? `${rounds.join("・")}の` : "";
  return `${which}${what}は、${s.publisher}の速報結果によります。確定した結果と違うことがあります。`;
}

/**
 * スマホで畳んだ注の、押す所の文字。note が一部の回だけの注記なら、全部が速報のように書かない
 * （what は、note を作ったときと同じもの。short は、押す所に書く短い名前）
 */
export function preliminaryLabel(what: string, note: string, short = what): string {
  return note.startsWith(`${what}は`) ? `${short}は速報結果` : "一部の回は速報結果";
}

/**
 * 回ごとの資料をまとめて出す所の注記。速報によるものが一部の回だけなら、その回の名前を書く
 * （rows は、その場所に出している回の名前と出典）
 */
export function preliminaryNoteByRound(
  what: string,
  rows: readonly { round: string; source: Titled }[],
): string | null {
  const names = (only: boolean) => [
    ...new Set(rows.filter((r) => isPreliminary(r.source) === only).map((r) => r.round)),
  ];
  const rounds = names(false).length > 0 ? names(true) : [];
  return preliminaryNote(
    what,
    rows.map((r) => r.source),
    rounds,
  );
}
