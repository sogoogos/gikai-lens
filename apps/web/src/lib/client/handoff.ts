/**
 * 検索語・郵便番号・図で押した言葉を URL に載せずに別ページへ渡す（ブラウザの sessionStorage だけを使う）。
 * 郵便番号らしい入力は「地元の代表」ページへ、それ以外はサイト内検索へ。
 */
import { normalizePostal } from "../postal-lookup.ts";

const KEY = "gikai-lens:handoff";

export type Handoff = { kind: "postal" | "search" | "word"; value: string };

export function handOffQuery(q: string): void {
  const postal = normalizePostal(q);
  const handoff: Handoff = postal
    ? { kind: "postal", value: postal }
    : { kind: "search", value: q };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(handoff));
  } catch {
    // 保存できない環境では、移動先で入力し直してもらう
  }
  location.href = postal ? "/area/" : "/search/";
}

/** トップページの図で押した言葉を、言葉のページへ渡す（移動はふつうのリンクのまま） */
export function handOffWord(word: string): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ kind: "word", value: word } satisfies Handoff));
  } catch {
    // 保存できない環境では、移動先でもう一度押してもらう
  }
}

/** 受け取ったら即座に消す */
export function takeHandoff(kind: Handoff["kind"]): string | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const h = JSON.parse(raw) as Handoff;
    if (h.kind !== kind) return null;
    sessionStorage.removeItem(KEY);
    return h.value;
  } catch {
    return null;
  }
}
