/**
 * 図の色を名前で確かめる仕組み（決定事項79）。色の見本の名前（data-pick）を押すと、
 * 同じ名前の印の付いた席・四角・棒（data-mark）だけを濃く残す。もう一度押すと戻る。
 * 色を見分けにくい人にも、どれがどの会派・党派かが分かるように
 */

/** root の中の印を、選んだ名前（null なら選んでいない）に合わせる */
export function applyPick(root: HTMLElement, key: string | null): void {
  if (key === null) delete root.dataset.picked;
  else root.dataset.picked = key;
  for (const b of root.querySelectorAll<HTMLElement>("[data-pick]"))
    b.setAttribute("aria-pressed", String(b.dataset.pick === key));
  for (const m of root.querySelectorAll<SVGElement | HTMLElement>("[data-mark]"))
    m.toggleAttribute("data-on", m.dataset.mark === key);
}

export const pickedOf = (root: HTMLElement): string | null => root.dataset.picked ?? null;
