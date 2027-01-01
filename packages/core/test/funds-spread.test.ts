import type { Chamber, Membership } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { amountSpread, fundsSpread } from "../src/funds-spread.ts";
import type { FundsContext } from "../src/funds-view.ts";
import { fundsContext } from "../src/funds-view.ts";
import type { MemberRelatedFunds } from "../src/related-funds.ts";

const REF = "2026-12-01";
const SHUGIIN = "kokkai-shugiin";
const chamber = { id: SHUGIIN } as Chamber;
const memberships = ["a", "b", "c", "d"].map(
  (personId) =>
    ({
      id: `ms-${personId}`,
      personId,
      chamberId: SHUGIIN,
      from: "2024-10-27",
      to: null,
    }) as unknown as Membership,
);
const summary = (incomeThisYear: number, expenditureTotal: number) => ({
  status: "ok",
  values: { summary: { incomeThisYear, expenditureTotal } },
});
const noData = { status: "not-found" };

/** a・b は数値あり、c は理由つきの「データなし」、d は資金管理団体がない */
const ctx = fundsContext(
  {
    memberships,
    politicalOrganizations: ["a", "b", "c"].map((personId) => ({
      id: `org-${personId}`,
      personId,
      kind: "fund-management",
      name: `架空の会 ${personId}`,
      filedWith: { kind: "minister" },
      sourceId: "src-list",
    })),
    fundReports: [
      { personId: "a", ...summary(5_000_000, 12_000_000) },
      { personId: "b", ...summary(25_000_000, 0) },
      { personId: "c", ...noData },
    ].map((r) => ({ id: `r-${r.personId}`, orgId: `org-${r.personId}`, year: 2025, ...r })),
    sources: [],
  } as unknown as Parameters<typeof fundsContext>[0],
  REF,
) as FundsContext;

const item = (report: unknown) => ({ org: {}, report });
const related: Record<string, unknown[]> = {
  a: [item(summary(0, 0)), item(summary(300_000_000, 9_999_999))],
  b: [item(noData), item(null)],
  d: [item(summary(10_000_000, 99_999_999))],
};
const relatedOf =
  (year = 2025) =>
  (personId: string) =>
    ({
      year,
      own: related[personId] ?? [],
      // 政策研究団体は数に入れない
      groups: [item(summary(77_000_000, 77_000_000))],
      rosterSourceId: "src-roster",
    }) as unknown as MemberRelatedFunds;

describe("団体ごとの金額の広がり（決定事項84）", () => {
  it("段の境目：ちょうどの金額は上の段に入り、0円と1億円以上は分ける", () => {
    const s = amountSpread([0, 1, 9_999_999, 10_000_000, 99_999_999, 100_000_000, 230_000_000]);
    expect(s).toMatchObject({ count: 7, zero: 1, over: 2, median: 10_000_000 });
    expect(s?.bands).toEqual([2, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
  });

  it("どの団体も、ちょうど1つの段に入る", () => {
    const values = Array.from({ length: 400 }, (_, i) => i * 777_777);
    const s = amountSpread(values);
    expect((s?.zero ?? 0) + (s?.over ?? 0) + (s?.bands.reduce((n, x) => n + x, 0) ?? 0)).toBe(400);
  });

  it("まん中は、偶数なら中央の2つの平均。1つもなければ null", () => {
    expect(amountSpread([4, 1, 100, 2])).toMatchObject({ median: 3, mean: 26.75 });
    expect(amountSpread([])).toBeNull();
  });

  it("資金管理団体と、政党の支部・後援会などを別に数え、数値のない団体の数も持つ", () => {
    const s = fundsSpread({ memberships }, ctx, chamber, REF, relatedOf());
    expect(s?.own).toMatchObject({ missing: 1, income: { count: 2 }, spent: { zero: 1 } });
    expect(s?.related).toMatchObject({
      missing: 2,
      income: { count: 3, zero: 1, over: 1 },
      spent: { count: 3, zero: 1, over: 0 },
    });
    expect(s?.related.spent.bands.at(-1)).toBe(1);
    expect(s?.rosterSourceId).toBe("src-roster");
  });

  it("解散中は、解散したときの議員の団体を数える", () => {
    const until = memberships.map((m) => ({ ...m, to: m.personId === "a" ? "2026-11-20" : null }));
    const dissolved = { id: SHUGIIN, dissolution: { date: "2026-11-20", sourceId: "src-d" } };
    const count = (c: Chamber) =>
      fundsSpread({ memberships: until }, ctx, c, REF, relatedOf())?.own.income.count;
    expect(count(dissolved as unknown as Chamber)).toBe(2);
    expect(count(chamber)).toBe(1);
  });

  it("まだ読み取っていない資金管理団体も、数値のない団体に数える", () => {
    const reportByOrg = new Map([...ctx.reportByOrg].filter(([id]) => id !== "org-c"));
    const s = fundsSpread({ memberships }, { ...ctx, reportByOrg }, chamber, REF, relatedOf());
    expect(s?.own).toMatchObject({ missing: 1, income: { count: 2 } });
  });

  it("名前や議員ごとの金額を持たない", () => {
    const text = JSON.stringify(fundsSpread({ memberships }, ctx, chamber, REF, relatedOf()));
    expect(text).not.toMatch(/架空の会|org-|personId/);
    // いちばん大きい金額も、そのままは残さない
    expect(text).not.toContain("300000000");
  });

  it("ほかの団体が準備中・年分が違うときは出さない", () => {
    expect(fundsSpread({ memberships }, ctx, chamber, REF, null)).toBeNull();
    expect(fundsSpread({ memberships }, ctx, chamber, REF, relatedOf(2024))).toBeNull();
  });
});
