/**
 * 政治資金の全体のまとめ（docs/plan.md の決定事項48）。
 * いまの議員の資金管理団体のうち、数値を載せている団体の金額を、項目ごとに合計する。
 *
 * - 議員ごとの金額・政党や会派ごとの合計は作らない（議員どうしを比べる表示は、ほかの国会議員関係政治団体が
 *   そろってから。決定事項31）。団体ごとの金額の広がりは funds-spread.ts。
 * - 団体どうしの資金移動は除いていない（ほかの団体の報告書がそろわないと分からない）。画面に書く。
 * - 載せていない団体の数を、理由ごとに数える（画面で、合計が何団体分かを必ず示すため）。
 */
import type { Dataset, FundReportValues, PoliticalOrganization } from "@gikai-lens/schema";
import { currentMemberships, memberDate } from "./dataset-helpers.ts";
import { FUNDS_CHAMBER_IDS, type FundsContext, memberFunds } from "./funds-view.ts";

export interface FundsOverview {
  year: number;
  /** いまの議員の数（解散中は、解散したときの議員） */
  members: number;
  /** 合計に入れた団体の数 */
  included: number;
  /** 合計に入れていない議員の数（理由ごと） */
  excluded: {
    noOrg: number;
    mismatch: number;
    notFound: number;
    notCollected: number;
    unread: number;
  };
  /** 項目ごとの合計（円） */
  totals: FundReportValues;
  /** 項目ごとの、0円でない団体の数 */
  nonZero: FundReportValues;
  /** 合計に入れた団体の届出先（総務大臣、都道府県のコード順） */
  filedWith: { filedWith: PoliticalOrganization["filedWith"]; count: number }[];
}

type Numbers = { [k: string]: number | Numbers };

/** 同じ形の数値の組を、項目ごとに足す */
function sumOf(list: readonly Numbers[], pick: (n: number) => number): Numbers {
  const first = list[0];
  if (!first) throw new Error("足す団体がない");
  return Object.fromEntries(
    Object.keys(first).map((k) => {
      const parts = list.map((x) => x[k]);
      return [
        k,
        typeof first[k] === "number"
          ? parts.reduce<number>((s, n) => s + pick(n as number), 0)
          : sumOf(parts as Numbers[], pick),
      ];
    }),
  );
}

/** まとめを出せないとき（準備中・数値のある団体がない・まだ取り込んでいない院）は null */
export function fundsOverview(
  ds: Pick<Dataset, "memberships">,
  ctx: FundsContext,
  chamber: Pick<Dataset["chambers"][number], "id" | "dissolution">,
  refDate: string,
): FundsOverview | null {
  if (ctx.year === null || !FUNDS_CHAMBER_IDS.includes(chamber.id)) return null;
  const members = currentMemberships(ds, chamber.id, memberDate(chamber, refDate));
  const excluded = { noOrg: 0, mismatch: 0, notFound: 0, notCollected: 0, unread: 0 };
  const values: FundReportValues[] = [];
  const filed = new Map<string, FundsOverview["filedWith"][number]>();
  for (const m of members) {
    const f = memberFunds(ctx, m.personId, chamber.id);
    if (f.kind === "pending") return null;
    if (f.kind === "no-org") excluded.noOrg++;
    else if (f.kind === "unread") excluded.unread++;
    else if (f.report.status === "ok" && f.report.values) {
      values.push(f.report.values);
      const to = f.org.filedWith;
      const key = to.kind === "minister" ? "" : to.prefCode;
      const row = filed.get(key) ?? { filedWith: to, count: 0 };
      row.count++;
      filed.set(key, row);
    } else if (f.report.status === "not-found") excluded.notFound++;
    else if (f.report.status === "not-collected") excluded.notCollected++;
    else excluded.mismatch++;
  }
  if (values.length === 0) return null;
  const list = values as unknown as Numbers[];
  return {
    year: ctx.year,
    members: members.length,
    included: values.length,
    excluded,
    totals: sumOf(list, (n) => n) as unknown as FundReportValues,
    nonZero: sumOf(list, (n) => (n === 0 ? 0 : 1)) as unknown as FundReportValues,
    filedWith: [...filed].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, r]) => r),
  };
}
