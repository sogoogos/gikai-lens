import type { FinanceReport } from "@gikai-lens/schema";

export type ReconcileMismatch = {
  orgId: string;
  side: "income" | "expenditure";
  /** 明細の合計 */
  itemsTotal: number;
  /** 報告書に記載された合計 */
  stated: number | null;
};

/**
 * 合計値の照合：団体ごとに「明細の合計＝報告書記載の合計」を確かめる。
 * 1件でも合わなければ公開しない（呼び出し側で reconciliation.status を mismatch にする）。
 */
export function reconcileFinance(report: FinanceReport): {
  ok: boolean;
  mismatches: ReconcileMismatch[];
} {
  const mismatches: ReconcileMismatch[] = [];
  for (const org of report.organizations) {
    for (const side of ["income", "expenditure"] as const) {
      const itemsTotal = report[side]
        .filter((i) => i.orgId === org.id)
        .reduce((s, i) => s + (i.amount.value ?? Number.NaN), 0);
      const stated = org.statedTotals[side].value;
      if (stated === null || Number.isNaN(itemsTotal) || itemsTotal !== stated) {
        mismatches.push({ orgId: org.id, side, itemsTotal, stated });
      }
    }
  }
  return { ok: mismatches.length === 0, mismatches };
}

/**
 * 関係団体をまとめた収入合計。団体間の資金移動は、受け取った側の収入から除いて二重計上を防ぐ。
 */
export function consolidatedIncome(report: FinanceReport): number {
  const gross = report.income.reduce((s, i) => s + (i.amount.value ?? 0), 0);
  const ids = new Set(report.organizations.map((o) => o.id));
  const internal = report.transfers
    .filter((t) => ids.has(t.fromOrgId) && ids.has(t.toOrgId))
    .reduce((s, t) => s + (t.amount.value ?? 0), 0);
  return gross - internal;
}
