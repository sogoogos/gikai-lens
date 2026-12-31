/**
 * 図の色を名前で確かめる仕組み（決定事項38）。色の見本の名前（data-pick）を押すと、
 * 同じ名前の印の付いた席・四角・棒（data-mark）だけを濃く残す。もう一度押すと戻る。
 * 色を見分けにくい人にも、どれがどの会派・党派かが分かるように
 */

/** root の中の印を、選んだ名前（null なら選んでいない）に合わせる */
export function applyPick(root: HTMLElement, key: string | null): void {
  if (key === null) delete root.dataset.picked;
  else root.dataset.picked = key;
  for (const b of root.querySelectorAll<HTMLElement>("[data-pick]"))
    b.setAttribute("aria-pressed", String(b.dataset.pick === key));
  let found = false;
  for (const m of root.querySelectorAll<SVGElement | HTMLElement>("[data-mark]")) {
    const on = m.dataset.mark === key;
    m.toggleAttribute("data-on", on);
    found ||= on;
  }
  // 選んだ名前が図にないとき（選挙の移り変わりで、その党派のない回に動かしたとき）は、
  // 全部を薄くせず、ないことを書く
  const absent = key !== null && !found;
  root.toggleAttribute("data-absent", absent);
  const note = root.querySelector<HTMLElement>("[data-pick-absent]");
  if (note) {
    note.textContent = absent ? `選んだ「${key}」は、この回の一覧にありません` : "";
    note.hidden = !absent;
  }
}

export const pickedOf = (root: HTMLElement): string | null => root.dataset.picked ?? null;
