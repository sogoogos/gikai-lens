/**
 * 当選者の新人・前職・元職の内訳（#126）。区分は総務省の資料（党派別の当選人数の表）のまま。
 * 内訳の合計が当選者の数と合わなければ止める（データの形の検査でも、党派ごとに確かめている）
 */

export interface StatusCounts {
  new: number;
  incumbent: number;
  former: number;
  total: number;
}

export const STATUS_LABELS = [
  ["new", "新人"],
  ["incumbent", "前職"],
  ["former", "元職"],
] as const;

export interface StatusShare {
  key: (typeof STATUS_LABELS)[number][0];
  label: string;
  count: number;
  /** 当選者に占める割合（%）。当選者が0人なら null */
  percent: number | null;
}

export function statusShares(c: StatusCounts, where = ""): StatusShare[] {
  if (c.new + c.incumbent + c.former !== c.total)
    throw new Error(
      `${where}新人・前職・元職の合計（${c.new + c.incumbent + c.former}）が当選者の数（${c.total}）と合わない`,
    );
  return STATUS_LABELS.map(([key, label]) => ({
    key,
    label,
    count: c[key],
    percent: c.total === 0 ? null : (c[key] / c.total) * 100,
  }));
}
