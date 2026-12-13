import { describe, expect, it } from "vitest";
import { statusShares } from "../src/lib/status-breakdown.ts";

describe("当選者の新人・前職・元職の内訳", () => {
  it("人数と割合を、新人・前職・元職の順に返す", () => {
    expect(statusShares({ new: 42, incumbent: 215, former: 32, total: 289 })).toEqual([
      { key: "new", label: "新人", count: 42, percent: (42 / 289) * 100 },
      { key: "incumbent", label: "前職", count: 215, percent: (215 / 289) * 100 },
      { key: "former", label: "元職", count: 32, percent: (32 / 289) * 100 },
    ]);
  });
  it("合計が当選者の数と合わなければ止める。当選者が0人なら割合はなし", () => {
    expect(() => statusShares({ new: 1, incumbent: 1, former: 1, total: 4 }, "架空の回：")).toThrow(
      "架空の回：新人・前職・元職の合計（3）が当選者の数（4）と合わない",
    );
    expect(statusShares({ new: 0, incumbent: 0, former: 0, total: 0 })[0]?.percent).toBeNull();
  });
});
