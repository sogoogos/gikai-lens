/**
 * テスト用：GitHub（CommonMark）で太字にならない「**」の組を返す。
 * 行の中の「**」を前から2つずつ組にし、開く印と閉じる印の規則（前後の字が空白か句読点か）を確かめる。
 * 例：「出ます。**衆議院」の閉じる印は、前が句読点で後ろが字なので閉じられず、「**」がそのまま出る
 */
export function unrenderedBold(md: string): string[] {
  const isSpace = (c: string | undefined) => c === undefined || /\s/u.test(c);
  const isPunct = (c: string | undefined) => c !== undefined && /[\p{P}\p{S}]/u.test(c);
  const bad: string[] = [];
  for (const line of md.split("\n")) {
    const at = [...line.matchAll(/\*\*/g)].map((m) => m.index ?? 0);
    for (let i = 0; i + 1 < at.length; i += 2) {
      const open = at[i] ?? 0;
      const close = at[i + 1] ?? 0;
      const before = (k: number) => (k > 0 ? line[k - 1] : undefined);
      const after = (k: number) => line[k + 2];
      const opens =
        !isSpace(after(open)) &&
        (!isPunct(after(open)) || isSpace(before(open)) || isPunct(before(open)));
      const closes =
        !isSpace(before(close)) &&
        (!isPunct(before(close)) || isSpace(after(close)) || isPunct(after(close)));
      if (!opens || !closes) bad.push(line.slice(open, close + 2));
    }
  }
  return bad;
}
