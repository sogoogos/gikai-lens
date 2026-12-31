/** 図のある月がこれより少ない年は、まだ言葉がたまっていないとみて、トップページには前の年を出す */
export const TOP_MIN_MONTHS = 6;

/** トップページに出す年（古い順に並んだ years から）。どの年もたまっていなければ、いちばん新しい年 */
export function topWordYear<T extends { months: readonly unknown[] }>(
  years: readonly T[],
): T | null {
  return years.findLast((y) => y.months.length >= TOP_MIN_MONTHS) ?? years.at(-1) ?? null;
}
