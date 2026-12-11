import type {
  FundReport,
  FundReportValues,
  Manifest,
  Membership,
  PoliticalOrganization,
} from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  fundsContext,
  fundValuesProblems,
  memberFunds,
  primaryChamberOf,
  recordFundsPublication,
} from "../src/funds-view.ts";

const REF = "2026-12-01";
const SHUGIIN = "kokkai-shugiin";
const SANGIIN = "kokkai-sangiin";

function membership(
  personId: string,
  chamberId = SHUGIIN,
  from = "2024-10-27",
  to: string | null = null,
): Membership {
  return {
    id: `ms-${personId}-${chamberId}-${from}`,
    personId,
    chamberId,
    from,
    to,
    electionId: null,
    electedVia: { value: "district", sourceId: "src-x" },
    districtId: { value: null, sourceId: "src-x" },
    timesElected: { value: 1, sourceId: "src-x" },
    affiliations: [],
  } as unknown as Membership;
}

function org(
  personId: string,
  filedWith: PoliticalOrganization["filedWith"] = { kind: "minister" },
): PoliticalOrganization {
  return {
    id: `fund-org-${personId}`,
    personId,
    kind: "fund-management",
    name: `架空の会 ${personId}`,
    filedWith,
    sourceId: "src-org-list",
  };
}

function report(personId: string, status: FundReport["status"], year = 2025): FundReport {
  return {
    id: `fund-report-${year}-${personId}`,
    orgId: `fund-org-${personId}`,
    personId,
    year,
    status,
    sourceId: `src-pdf-${personId}`,
    ...(status === "ok" ? { values: values() } : { note: "理由" }),
    checkedOn: "2026-12-10",
  } as FundReport;
}

function values(): FundReportValues {
  return {
    summary: {
      incomeTotal: 1_500_000,
      carriedFromLastYear: 500_000,
      incomeThisYear: 1_000_000,
      expenditureTotal: 700_000,
      carriedToNextYear: 800_000,
    },
    income: {
      membershipFees: 0,
      donations: {
        individual: 300_000,
        corporate: 100_000,
        politicalOrg: 200_000,
        subtotal: 600_000,
        partyAnonymous: 0,
        total: 600_000,
      },
      business: 350_000,
      loans: 0,
      grants: 0,
      other: 50_000,
    },
    expenditure: {
      ordinary: {
        personnel: 100_000,
        utilities: 0,
        supplies: 50_000,
        office: 50_000,
        subtotal: 200_000,
      },
      political: {
        organization: 100_000,
        election: 0,
        business: {
          total: 300_000,
          publication: 0,
          advertising: 0,
          fundraisingParty: 300_000,
          other: 0,
        },
        research: 0,
        donationsGrants: 100_000,
        other: 0,
        subtotal: 500_000,
      },
      total: 700_000,
    },
  };
}

describe("政治資金の欄に何を出すか（決定事項31）", () => {
  const memberships = [
    membership("m1"),
    membership("m2"),
    membership("m3"),
    membership("m9", SANGIIN),
  ];

  it("読み取り結果がなければ、全員「準備中」", () => {
    const ctx = fundsContext(
      { memberships, politicalOrganizations: [org("m1")], fundReports: [] },
      REF,
    );
    expect(ctx.pending).toBe("none");
    expect(memberFunds(ctx, "m1", SHUGIIN)).toEqual({ kind: "pending", why: "none" });
  });

  it("都道府県届出の団体の報告書がまだない衆議院議員がいれば、数値のある人も含めて全員「準備中」", () => {
    const ctx = fundsContext(
      {
        memberships,
        politicalOrganizations: [org("m1"), org("m2", { kind: "prefecture", prefCode: "13" })],
        fundReports: [report("m1", "ok")],
      },
      REF,
    );
    expect(ctx.pending).toBe("incomplete");
    expect(ctx.undetermined).toBe(1);
    expect(ctx.undeterminedPrefecture).toBe(1);
    expect(memberFunds(ctx, "m1", SHUGIIN)).toEqual({ kind: "pending", why: "incomplete" });
  });

  it("全員が、数値か理由つきの「データなし」に決まれば出す（名簿にない人・合わない人・報告書がない人）", () => {
    const ctx = fundsContext(
      {
        memberships,
        politicalOrganizations: [org("m1"), org("m2")],
        fundReports: [report("m1", "ok"), report("m2", "mismatch")],
      },
      REF,
    );
    expect(ctx.pending).toBeNull();
    expect(memberFunds(ctx, "m1", SHUGIIN)).toMatchObject({
      kind: "report",
      year: 2025,
      report: { status: "ok" },
    });
    expect(memberFunds(ctx, "m2", SHUGIIN)).toMatchObject({
      kind: "report",
      report: { status: "mismatch" },
    });
    expect(memberFunds(ctx, "m3", SHUGIIN)).toEqual({
      kind: "no-org",
      year: 2025,
      sourceId: "src-org-list",
    });
  });

  it("参議院議員は、衆議院議員の分がそろっても「準備中」", () => {
    const ctx = fundsContext(
      { memberships, politicalOrganizations: [org("m1")], fundReports: [report("m1", "ok")] },
      REF,
    );
    expect(ctx.pending).toBeNull();
    expect(memberFunds(ctx, "m9", SANGIIN)).toEqual({ kind: "pending", why: "chamber" });
  });

  it("次の年分が一部だけ入っても、全員がそろっている前の年分を出し続ける", () => {
    const ctx = fundsContext(
      {
        memberships,
        politicalOrganizations: [org("m1"), org("m2", { kind: "prefecture", prefCode: "13" })],
        fundReports: [
          report("m1", "ok", 2024),
          report("m2", "mismatch", 2024),
          report("m1", "ok", 2025),
        ],
      },
      REF,
    );
    expect(ctx.pending).toBeNull();
    expect(ctx.year).toBe(2024);
    expect(memberFunds(ctx, "m1", SHUGIIN)).toMatchObject({
      kind: "report",
      year: 2024,
      report: { year: 2024, status: "ok" },
    });
    expect(memberFunds(ctx, "m2", SHUGIIN)).toMatchObject({
      kind: "report",
      report: { year: 2024 },
    });
  });

  it("次の年分で全員がそろえば、その年分に移る", () => {
    const ctx = fundsContext(
      {
        memberships,
        politicalOrganizations: [org("m1"), org("m2")],
        fundReports: [
          report("m1", "ok", 2024),
          report("m2", "ok", 2024),
          report("m1", "ok", 2025),
          report("m2", "not-found", 2025),
        ],
      },
      REF,
    );
    expect(ctx.year).toBe(2025);
    expect(memberFunds(ctx, "m2", SHUGIIN)).toMatchObject({
      report: { year: 2025, status: "not-found" },
    });
  });

  it("どの年分もそろっていなければ準備中。決まっていない人は、いちばん新しい年分で数える", () => {
    const ctx = fundsContext(
      {
        memberships,
        politicalOrganizations: [org("m1"), org("m2", { kind: "prefecture", prefCode: "13" })],
        fundReports: [report("m1", "ok", 2025), report("m2", "ok", 2024)],
      },
      REF,
    );
    expect(ctx.year).toBeNull();
    expect(ctx.pending).toBe("incomplete");
    expect(ctx.undetermined).toBe(1);
    expect(ctx.undeterminedPrefecture).toBe(1);
    expect(memberFunds(ctx, "m1", SHUGIIN)).toEqual({ kind: "pending", why: "incomplete" });
  });

  it("一度公開した年分は、あとから団体が増えても全員を準備中に戻さず、増えた団体の議員だけ「まだ読み取っていない」", () => {
    const input = {
      memberships,
      politicalOrganizations: [
        org("m1"),
        org("m2"),
        org("m3", { kind: "prefecture", prefCode: "13" }),
      ],
      fundReports: [report("m1", "ok"), report("m2", "mismatch")],
    };
    // 公開していなければ、増えた団体の読み取り結果ができるまで全員準備中
    expect(fundsContext(input, REF).pending).toBe("incomplete");
    const ctx = fundsContext({ ...input, manifest: { fundsPublishedYears: [2025] } }, REF);
    expect(ctx.pending).toBeNull();
    expect(ctx.year).toBe(2025);
    expect(memberFunds(ctx, "m1", SHUGIIN)).toMatchObject({
      kind: "report",
      report: { status: "ok" },
    });
    expect(memberFunds(ctx, "m3", SHUGIIN)).toMatchObject({
      kind: "unread",
      year: 2025,
      org: { id: "fund-org-m3" },
    });
  });

  it("公開した年分より新しい年分は、全員がそろったときに移る", () => {
    const input = {
      memberships,
      politicalOrganizations: [org("m1"), org("m2")],
      manifest: { fundsPublishedYears: [2024] },
    };
    const partial = fundsContext(
      { ...input, fundReports: [report("m1", "ok", 2024), report("m1", "ok", 2025)] },
      REF,
    );
    expect(partial.year).toBe(2024);
    expect(memberFunds(partial, "m2", SHUGIIN)).toMatchObject({ kind: "unread", year: 2024 });
    const full = fundsContext(
      {
        ...input,
        fundReports: [report("m1", "ok", 2024), report("m1", "ok", 2025), report("m2", "ok", 2025)],
      },
      REF,
    );
    expect(full.year).toBe(2025);
  });

  it("全員がそろった年分を、公開した年分として記録する（そろっていなければ記録しない。記録済みなら変えない）", () => {
    const manifest: Manifest = {
      mode: "real",
      schemaVersion: 1,
      generatedAt: REF,
      description: "架空",
      lastPersonNumber: 9,
    };
    const complete = {
      manifest,
      memberships,
      politicalOrganizations: [org("m1"), org("m2")],
      fundReports: [report("m1", "ok"), report("m2", "not-found")],
    };
    expect(recordFundsPublication(complete, REF).manifest.fundsPublishedYears).toEqual([2025]);
    const incomplete = { ...complete, fundReports: [report("m1", "ok")] };
    expect(recordFundsPublication(incomplete, REF)).toBe(incomplete);
    const recorded = { ...complete, manifest: { ...manifest, fundsPublishedYears: [2024, 2025] } };
    expect(recordFundsPublication(recorded, REF)).toBe(recorded);
  });

  it("元議員は決まっているかどうかに数えない（元議員で読み取り結果のない人は、その人だけ「まだ読み取っていない」）", () => {
    const ms = [membership("m1"), membership("m4", SHUGIIN, "2021-10-31", "2024-10-09")];
    const ctx = fundsContext(
      {
        memberships: ms,
        politicalOrganizations: [org("m1"), org("m4")],
        fundReports: [report("m1", "ok")],
      },
      REF,
    );
    expect(ctx.pending).toBeNull();
    expect(memberFunds(ctx, "m4", SHUGIIN)).toMatchObject({ kind: "unread", year: 2025 });
  });

  it("議員ページを置く院は、いちばん新しい在職先", () => {
    expect(
      primaryChamberOf([
        membership("m5", SHUGIIN, "2017-10-22", "2022-06-01"),
        membership("m5", SANGIIN, "2022-07-10"),
      ]),
    ).toBe(SANGIIN);
  });
});

describe("載せる数値の内訳と合計の照合", () => {
  it("内訳の合計が報告書の合計と合えば、問題なし", () => {
    expect(fundValuesProblems(values())).toEqual([]);
  });

  it("本年の収入の内訳の和が合わなければ見つける", () => {
    const v = values();
    v.income.other += 1;
    expect(fundValuesProblems(v)).toEqual([
      expect.stringContaining("本年の収入 = 党費・会費 + 寄附 + 事業 + 借入金 + 交付金 + その他"),
    ]);
  });

  it("支出の合計と収支の総括表の支出総額が食い違えば見つける", () => {
    const v = values();
    v.summary.expenditureTotal = 700_001;
    v.summary.carriedToNextYear = 799_999;
    expect(fundValuesProblems(v)).toEqual([
      expect.stringContaining("収支の総括表の支出総額 = 支出の合計"),
    ]);
  });
});
