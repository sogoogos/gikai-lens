import type { FinanceReport, Membership, Person } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { consolidatedIncome, reconcileFinance } from "../src/finance.ts";
import { addToTally, emptyTally, evaluateLens, ratio } from "../src/lens.ts";

const ref = { sourceId: "src-sample-x" };

function person(over: Partial<Person> = {}): Person {
  return {
    id: "m1",
    slug: "m1-kaku",
    name: { value: "架空 一郎", ...ref },
    nameKana: { value: "かくう いちろう", ...ref },
    birthDate: { value: "1950-01-01", ...ref },
    gender: { value: "male", ...ref },
    career: [],
    hereditary: { value: { hasRelative: false, relatives: [] }, ...ref },
    exBureaucrat: { value: { isExBureaucrat: true, organizations: ["〇〇省"] }, ...ref },
    photo: null,
    selfReportedTags: [],
    ...over,
  };
}

const membership: Membership = {
  id: "ms1",
  personId: "m1",
  chamberId: "kokkai-shugiin",
  electionId: null,
  from: "2024-10-27",
  to: null,
  districtId: { value: "d1", ...ref },
  electedVia: { value: "district", ...ref },
  timesElected: { value: 1, ...ref },
  affiliations: [
    { value: { factionId: "f1", partyId: null, from: "2024-10-27", to: null }, ...ref },
  ],
};

const refDate = "2026-12-05";

describe("evaluateLens", () => {
  it("各レンズの判定", () => {
    const ctx = { person: person(), membership, refDate };
    expect(evaluateLens("all", ctx)).toBe(true);
    expect(evaluateLens("hereditary", ctx)).toBe(false);
    expect(evaluateLens("first-term", ctx)).toBe(true);
    expect(evaluateLens("female", ctx)).toBe(false);
    expect(evaluateLens("ex-bureaucrat", ctx)).toBe(true);
    expect(evaluateLens("age-70-plus", ctx)).toBe(true);
  });

  it("データがなければ推測せず null（データなし）", () => {
    const p = person({
      gender: { value: null, ...ref },
      hereditary: { value: null, ...ref },
      birthDate: { value: null, ...ref },
    });
    const ctx = { person: p, membership, refDate };
    expect(evaluateLens("female", ctx)).toBeNull();
    expect(evaluateLens("hereditary", ctx)).toBeNull();
    expect(evaluateLens("age-70-plus", ctx)).toBeNull();
  });

  it("年だけ分かる人が境界にいるときは null", () => {
    const p = person({ birthDate: { value: "1956", ...ref } });
    expect(evaluateLens("age-70-plus", { person: p, membership, refDate })).toBeNull();
  });
});

describe("tally", () => {
  it("割合の分母からデータなしを除く", () => {
    const t = emptyTally();
    for (const r of [true, true, false, null] as const) addToTally(t, r);
    expect(t).toEqual({ matched: 2, notMatched: 1, unknown: 1, known: 3, total: 4 });
    expect(ratio(t)).toBeCloseTo(66.666, 2);
  });
});

describe("政治資金の合計値照合", () => {
  const s = (v: number) => ({ value: v, sourceId: "src-sample-f", locator: "p.1" });
  const report: FinanceReport = {
    id: "fr1",
    personId: "m1",
    year: 2025,
    organizations: [
      {
        id: "o1",
        name: "架空一郎後援会",
        kind: "fund-management",
        pdf: { url: "https://example.com/a.pdf", retrievedAt: "2026-11-28" },
        statedTotals: { income: s(300), expenditure: s(100) },
      },
      {
        id: "o2",
        name: "A党 架空県第1支部",
        kind: "party-branch",
        pdf: { url: "https://example.com/b.pdf", retrievedAt: "2026-11-28" },
        statedTotals: { income: s(500), expenditure: s(450) },
      },
    ],
    income: [
      { orgId: "o1", category: "寄附", amount: s(200), counterparty: { kind: "individual" } },
      {
        orgId: "o1",
        category: "寄附",
        amount: s(100),
        counterparty: { kind: "organization", name: "A党 架空県第1支部" },
      },
      {
        orgId: "o2",
        category: "政党交付金",
        amount: s(500),
        counterparty: { kind: "organization", name: "A党" },
      },
    ],
    expenditure: [
      { orgId: "o1", category: "事務所費", amount: s(100), counterparty: { kind: "none" } },
      { orgId: "o2", category: "人件費", amount: s(350), counterparty: { kind: "none" } },
      {
        orgId: "o2",
        category: "寄附",
        amount: s(100),
        counterparty: { kind: "organization", name: "架空一郎後援会" },
      },
    ],
    transfers: [{ fromOrgId: "o2", toOrgId: "o1", amount: s(100) }],
    reconciliation: { status: "unchecked", checkedAt: null },
  };

  it("明細の合計が報告書の合計と一致すれば ok", () => {
    expect(reconcileFinance(report)).toEqual({ ok: true, mismatches: [] });
  });

  it("一致しなければ不一致の箇所を返す", () => {
    const bad = { ...report, expenditure: report.expenditure.slice(1) };
    const r = reconcileFinance(bad);
    expect(r.ok).toBe(false);
    expect(r.mismatches).toEqual([
      { orgId: "o1", side: "expenditure", itemsTotal: 0, stated: 100 },
    ]);
  });

  it("金額が欠けていれば不一致として扱う", () => {
    const first = report.income[0];
    if (!first) throw new Error();
    const bad = {
      ...report,
      income: [{ ...first, amount: { ...first.amount, value: null } }, ...report.income.slice(1)],
    };
    expect(reconcileFinance(bad).ok).toBe(false);
  });

  it("関係団体間の資金移動は二重計上しない", () => {
    // 総収入 800 のうち 100 は団体間の移動
    expect(consolidatedIncome(report)).toBe(700);
  });
});
