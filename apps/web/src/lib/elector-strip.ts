/**
 * 選挙区ごとの有権者の数の図（1つの点が1つの選挙区。決定事項62）の、点の置き場所。
 * 順位や区の名前は出さない。横の位置が数で、近い数の区は上に積む
 */
export const STRIP = { width: 340, pad: 22, step: 5, dot: 4 } as const;

export interface ElectorStrip {
  height: number;
  /** 横軸の線の高さ */
  axisY: number;
  /** この選挙区以外の点（点の中心） */
  dots: { x: number; y: number }[];
  /** この選挙区の点と、その上の線 */
  own: { x: number; y: number };
  /** 「この選挙区」の字の中心（端で切れないように寄せる） */
  labelX: number;
  /** labelX：字の中心（端で切れないように寄せる） */
  ticks: { x: number; labelX: number; label: string }[];
}

/** values：全部の区の数。own：この選挙区が何番目か */
export function electorStrip(values: readonly number[], own: number): ElectorStrip {
  const min = Math.min(...values);
  const max = Math.max(...values);
  // 目盛りは、10万人・20万人・50万人…のうち、6本までに収まる刻み
  const tick =
    [100_000, 200_000, 500_000, 1_000_000].find(
      (t) => Math.ceil(max / t) - Math.floor(min / t) <= 5,
    ) ?? 2_000_000;
  const lo = Math.floor(min / tick) * tick;
  const hi = Math.max(Math.ceil(max / tick) * tick, lo + tick);
  const { width, pad, step } = STRIP;
  const xOf = (v: number) => pad + ((v - lo) / (hi - lo)) * (width - pad * 2);
  const binOf = (v: number) => Math.round(xOf(v) / step);
  const used = new Map<number, number>();
  // この選挙区の点は、いちばん下に置く（ほかの点は、その上に積む）
  const ownValue = values[own] as number;
  used.set(binOf(ownValue), 1);
  const at = [...values]
    .filter((_, i) => i !== own)
    .map((v) => {
      const bin = binOf(v);
      const level = used.get(bin) ?? 0;
      used.set(bin, level + 1);
      return { bin, level };
    });
  const top = Math.max(...used.values());
  const axisY = 28 + top * step + 4;
  const y = (level: number) => axisY - 4 - level * step;
  const ownX = binOf(ownValue) * step;
  return {
    height: axisY + 20,
    axisY,
    dots: at.map(({ bin, level }) => ({ x: bin * step, y: y(level) })),
    own: { x: ownX, y: y(0) },
    labelX: Math.min(Math.max(ownX, 34), width - 34),
    ticks: Array.from({ length: Math.round((hi - lo) / tick) + 1 }, (_, i) => {
      const x = xOf(lo + i * tick);
      return {
        x,
        labelX: Math.min(Math.max(x, 28), width - 28),
        label: `${(lo + i * tick) / 10_000}万人`,
      };
    }),
  };
}
