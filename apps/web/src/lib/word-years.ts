/** 図のある月がこれより少ない年は、まだ言葉がたまっていないとみて、トップページには前の年を出す */
export const TOP_MIN_MONTHS = 6;

/** トップページに出す年（古い順に並んだ years から）。どの年もたまっていなければ、いちばん新しい年 */
export function topWordYear<T extends { months: readonly unknown[] }>(
  years: readonly T[],
): T | null {
  return years.findLast((y) => y.months.length >= TOP_MIN_MONTHS) ?? years.at(-1) ?? null;
}

/** まだ会議録を数えていない月（「3月から12月まで」「1月・5月から12月まで」）。なければ null */
export function unreadMonthsText(year: {
  entries: { monthly: (number | null)[] }[];
}): string | null {
  const unread = (year.entries[0]?.monthly ?? []).flatMap((n, i) => (n === null ? [i + 1] : []));
  const runs: number[][] = [];
  for (const m of unread) {
    const run = runs.at(-1);
    if (run && run.at(-1) === m - 1) run.push(m);
    else runs.push([m]);
  }
  const text = runs.map((r) => (r.length > 1 ? `${r[0]}月から${r.at(-1)}月まで` : `${r[0]}月`));
  return text.length > 0 ? text.join("・") : null;
}
