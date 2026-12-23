import type {
  Chamber,
  FundReport,
  FundReportValues,
  Membership,
  PoliticalOrganization,
} from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { fundsOverview } from "../src/funds-overview.ts";
import { fundsContext, fundValuesProblems } from "../src/funds-view.ts";

const REF = "2026-12-01";
const SHUGIIN = "kokkai-shugiin";
const chamber = (id = SHUGIIN, date?: string) =>
  ({ id, ...(date ? { dissolution: { date, sourceId: "src-d" } } : {}) }) as unknown as Chamber;

const membership = (personId: string, chamberId = SHUGIIN, to: string | null = null) =>
  ({ id: `ms-${personId}`, personId, chamberId, from: "2024-10-27", to }) as unknown as Membership;
const org = (personId: string, prefCode?: string): PoliticalOrganization => ({
  id: `org-${personId}`,
  personId,
  kind: "fund-management",
  name: `架空の会 ${personId}`,
  filedWith: prefCode ? { kind: "prefecture", prefCode } : { kind: "minister" },
  sourceId: "src-org-list",
});

/** 個人の寄附 donation 円を受け取り、事務所費に office 円を使った団体 */
function values(carried: number, donation: number, office: number): FundReportValues {
  return {
    summary: {
      incomeTotal: carried + donation,
      carriedFromLastYear: carried,
      incomeThisYear: donation,
      expenditureTotal: office,
      carriedToNextYear: carried + donation - office,
    },
    income: {
      membershipFees: 0,
      donations: {
        individual: donation,
        corporate: 0,
        politicalOrg: 0,
        subtotal: donation,
        partyAnonymous: 0,
        total: donation,
      },
      business: 0,
      loans: 0,
      grants: 0,
      other: 0,
    },
    expenditure: {
      ordinary: { personnel: 0, utilities: 0, supplies: 0, office, subtotal: office },
      political: {
        organization: 0,
        election: 0,
        business: { total: 0, publication: 0, advertising: 0, fundraisingParty: 0, other: 0 },
        research: 0,
        donationsGrants: 0,
        other: 0,
        subtotal: 0,
      },
      total: office,
    },
  };
}
const report = (personId: string, status: FundReport["status"], v?: FundReportValues) =>
  ({
    id: `r-${personId}`,
    orgId: `org-${personId}`,
    personId,
    year: 2025,
    status,
    sourceId: `src-${personId}`,
    ...(v ? { values: v } : { note: "理由" }),
    checkedOn: REF,
  }) as FundReport;

/** a・b・c は数値あり、d〜f は理由つきの「データなし」、g は名簿にない、z は前の議員 */
function data() {
  const people = ["a", "b", "c", "d", "e", "f", "g"];
  return {
    memberships: [
      ...people.map((p) => membership(p)),
      membership("z", SHUGIIN, "2025-12-31"),
      membership("s", "kokkai-sangiin"),
    ],
    politicalOrganizations: [
      org("a", "13"),
      org("b"),
      org("c", "01"),
      org("d"),
      org("e"),
      org("f"),
      org("z"),
    ],
    fundReports: [
      report("a", "ok", values(100, 300, 50)),
      report("b", "ok", values(1000, 0, 200)),
      report("c", "ok", values(0, 0, 0)),
      report("d", "mismatch"),
      report("e", "not-found"),
      report("f", "not-collected"),
      report("z", "ok", values(9999, 9999, 9999)),
    ],
  };
}
const overview = (d: ReturnType<typeof data>, c = chamber()) =>
  fundsOverview(d, fundsContext(d, REF), c, REF);

describe("政治資金の全体のまとめ（決定事項48）", () => {
  it("いまの議員の、数値のある団体だけを項目ごとに足す（前の議員・ほかの院は入れない）", () => {
    const o = overview(data());
    expect(o).toMatchObject({
      year: 2025,
      members: 7,
      included: 3,
      excluded: { noOrg: 1, mismatch: 1, notFound: 1, notCollected: 1, unread: 0 },
    });
    expect(o?.totals).toEqual(values(1100, 300, 250));
    expect(o && fundValuesProblems(o.totals)).toEqual([]);
  });

  it("0円でない団体の数を、項目ごとに数える", () => {
    const o = overview(data());
    expect(o?.nonZero.summary.carriedFromLastYear).toBe(2);
    expect(o?.nonZero.income.donations.individual).toBe(1);
    expect(o?.nonZero.expenditure.ordinary.office).toBe(2);
    expect(o?.nonZero.income.business).toBe(0);
  });

  it("合計に入れた団体と、入れていない議員を足すと、議員の数になる", () => {
    const o = overview(data());
    const out = Object.values(o?.excluded ?? {}).reduce((s, n) => s + n, 0);
    expect((o?.included ?? 0) + out).toBe(o?.members);
  });

  it("届出先は、総務大臣、都道府県のコード順", () => {
    expect(overview(data())?.filedWith).toEqual([
      { filedWith: { kind: "minister" }, count: 1 },
      { filedWith: { kind: "prefecture", prefCode: "01" }, count: 1 },
      { filedWith: { kind: "prefecture", prefCode: "13" }, count: 1 },
    ]);
  });

  it("準備中・まだ取り込んでいない院・数値のある団体がないときは出さない", () => {
    const d = data();
    expect(overview({ ...d, fundReports: d.fundReports.slice(1) })).toBeNull(); // a が決まっていない
    expect(overview(d, chamber("kokkai-sangiin"))).toBeNull();
    const none = d.fundReports.map((r) => report(r.personId, "mismatch"));
    expect(overview({ ...d, fundReports: none })).toBeNull();
  });

  it("解散中は、解散したときの議員の分を合計する", () => {
    const d = data();
    const ended = d.memberships.map((m) =>
      m.chamberId === SHUGIIN && m.to === null ? { ...m, to: "2026-11-20" } : m,
    );
    const o = overview({ ...d, memberships: ended }, chamber(SHUGIIN, "2026-11-20"));
    expect(o).toMatchObject({ members: 7, included: 3 });
  });
});
