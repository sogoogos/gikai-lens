/** 折れ線の点の位置。横は回の順に等間隔、縦は0〜100%。数のない回は点を置かず、線も切る */
export function turnoutLine(
  rates: readonly (number | null)[],
  box: { left: number; right: number; top: number; bottom: number },
): { points: ({ x: number; y: number } | null)[]; path: string } {
  const step = rates.length > 1 ? (box.right - box.left) / (rates.length - 1) : 0;
  const points = rates.map((r, i) =>
    r === null
      ? null
      : {
          x: rates.length > 1 ? box.left + step * i : (box.left + box.right) / 2,
          y: box.bottom - ((box.bottom - box.top) * r) / 100,
        },
  );
  const path = points
    .flatMap((p, i) =>
      p ? [`${points[i - 1] ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`] : [],
    )
    .join("");
  return { points, path };
}
