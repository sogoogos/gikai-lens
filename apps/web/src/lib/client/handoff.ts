/**
 * 検索語・郵便番号を URL に載せずに別ページへ渡す（ブラウザの sessionStorage だけを使う）。
 * 郵便番号らしい入力は「地元の代表」ページへ、それ以外はサイト内検索へ。
 */
const KEY = "gikai-lens:handoff";

export type Handoff = { kind: "postal" | "search"; value: string };

export function normalizePostal(input: string): string | null {
  const digits = input
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[-－ー‐\s〒]/g, "");
  return /^\d{7}$/.test(digits) ? digits : null;
}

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
