/**
 * 選挙の結果の数が「速報結果」によることの注記（#106。決定事項37）。
 * 速報かどうかは出典の題名で見分けるので、確定した資料に替えた回には、自動で出なくなる
 */
import type { Source } from "@gikai-lens/schema";

type Titled = Pick<Source, "title" | "publisher">;

export const isPreliminary = (s: Titled): boolean => s.title.includes("速報");

/**
 * 総務省の確定した結果（e-Stat の「結果調」）と照らし合わせた回（決定事項74。違いの中身は docs/data-sources.md）。
 * 新しい結果調が載ったら、照らし合わせてから足す
 */
const CHECKED: Record<string, readonly number[]> = {
  衆議院議員総選挙: [45, 46, 47, 48, 49],
  参議院議員通常選挙: [21, 22, 23, 24, 25, 26],
};

/** 照らし合わせていない（確定した結果がまだない）回の名前。照らし合わせた回なら null */
function uncheckedRound(s: Titled): { no: string; kind: string } | null {
  const m = /^(第(\d+)回)(衆議院議員総選挙|参議院議員通常選挙)/.exec(s.title);
  if (!m) return { no: s.title, kind: "" };
  const [, no = "", n, kind = ""] = m;
  return CHECKED[kind]?.includes(Number(n)) ? null : { no, kind };
}

/**
 * 照らし合わせたが、結果調の中で数が食い違っている区（docs/data-sources.md）。
 * この区の候補者の表には、照らし合わせたとは書かない
 */
export const isDisputed = (r: { electionId: string; districtId: string }): boolean =>
  r.electionId === "election-sangiin-26" && r.districtId === "sangiin-03";

const CHECKED_TEXT = "確定した結果と照らし合わせ、";
const YET = "確定した結果がまだない";

/**
 * 数のそばに書く注記。速報の資料がなければ null。
 * what は、その場所に出している数（「得票数」「当選人数と得票数」など）。
 * rounds は、速報によるものが一部の回だけのときの、その回の名前。
 * disputed は、照らし合わせたとは書かない表か（isDisputed）
 */
export function preliminaryNote(
  what: string,
  sources: readonly Titled[],
  rounds: readonly string[] = [],
  disputed = false,
): string | null {
  const preliminary = sources.filter(isPreliminary);
  const [s] = preliminary;
  if (!s) return null;
  const which = rounds.length > 0 ? `${rounds.join("・")}の` : "";
  const lead = `${which}${what}は、${s.publisher}の速報結果によります。`;
  const unchecked = preliminary.map(uncheckedRound).filter((x) => x !== null);
  // 衆議院の比例代表でだれが当選したかは、党派ごとの人数だけを照らし合わせたので、照らし合わせたとは書かない
  if (disputed || /当選人$|当落/.test(what) || unchecked.length === preliminary.length)
    return `${lead}確定した結果と違うことがあります。`;
  const same = what === "当選者数" ? "同じであること" : "大きな違いがないこと";
  const checked = `${CHECKED_TEXT}${same}を確かめています`;
  if (unchecked.length === 0) return `${lead}${checked}。`;
  // 両院の回が混ざるときは、選挙の名前まで書く
  const bothHouses = new Set(preliminary.map((x) => x.title.includes("参議院"))).size > 1;
  const names = [...new Set(unchecked.map((x) => (bothHouses ? `${x.no}${x.kind}` : x.no)))].sort();
  return `${lead}${checked}（${names.join("・")}は、${YET}ので、違うことがあります）。`;
}

/**
 * スマホで畳んだ注の、押す所の文字。note が一部の回だけの注記なら、全部が速報のように書かない
 * （what は、note を作ったときと同じもの。short は、押す所に書く短い名前）
 */
export function preliminaryLabel(what: string, note: string, short = what): string {
  return note.startsWith(`${what}は`) ? preliminaryShort(short, note) : "一部の回は速報結果";
}

/** 「得票数は速報結果」。どの回も照らし合わせてあるときは、そのことを添える */
export function preliminaryShort(short: string, note: string): string {
  const checked = note.includes(CHECKED_TEXT) && !note.includes(YET);
  return `${short}は速報結果${checked ? "（照合済み）" : ""}`;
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
