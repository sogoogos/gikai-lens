/**
 * 出典番号を、続いている番号ごとのまとまりにする（[15]〜[249] のように出すため）。重複は除き、小さい順に並べる。
 * 3つ以上続くものだけをまとめ、ほかは1つずつにする
 */
export function numberRuns(numbers: number[]): [number, number][] {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const n of sorted) {
    const last = runs.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  return runs.flatMap(([a, b]) =>
    b - a >= 2
      ? [[a, b] as [number, number]]
      : Array.from({ length: b - a + 1 }, (_, i) => [a + i, a + i] as [number, number]),
  );
}
