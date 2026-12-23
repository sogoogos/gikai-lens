/**
 * 架空の政治資金（資金管理団体と、その収支報告書の読み取り結果）。実在の団体・金額とは関係ない。
 * 画面の政治資金の欄を、サンプルデータで確かめられるようにする（決定事項31）。
 * 衆議院のいまの議員の全員について、数値か理由つきの「データなし」かを決めておく（サンプルは準備中にしない）。
 * 数値はどれも、内訳の合計が報告書の合計と一致するように作る（core の fundValuesProblems が通る）
 */
import { createHash } from "node:crypto";
import type {
  District,
  FundReport,
  FundReportValues,
  Membership,
  Person,
  PoliticalOrganization,
  RelatedFundReport,
  RelatedOrganization,
} from "@gikai-lens/schema";
import type { Rng } from "./rng.ts";

export const SAMPLE_FUNDS_YEAR = 2025;

export interface SampleFundsInput {
  memberships: Membership[];
  people: Person[];
  districts: District[];
  checkedOn: string;
  sourceIds: {
    /** 政治団体名簿 */
    orgList: string;
    /** 収支報告書（PDF） */
    reports: string;
    /** 定期公表の一覧（報告書が見つからないとき） */
    publication: string;
  };
}

/** たまに 0、それ以外は a〜b 円 */
const maybe = (rng: Rng, p: number, a: number, b: number) => (rng.chance(p) ? rng.int(a, b) : 0);

/** noIncome：本年の収入が 0 円の団体（前年からの繰越だけで支出する。画面の「本年の収入はありません」を確かめるため） */
function sampleValues(rng: Rng, noIncome = false): FundReportValues {
  const p = noIncome ? 0 : 1;
  const individual = maybe(rng, 0.9 * p, 100_000, 20_000_000);
  const corporate = maybe(rng, 0.4 * p, 100_000, 5_000_000);
  const politicalOrg = maybe(rng, 0.6 * p, 500_000, 30_000_000);
  const partyAnonymous = maybe(rng, 0.03 * p, 10_000, 300_000);
  const subtotal = individual + corporate + politicalOrg;
  const donations = {
    individual,
    corporate,
    politicalOrg,
    subtotal,
    partyAnonymous,
    total: subtotal + partyAnonymous,
  };
  const income = {
    membershipFees: maybe(rng, 0.15 * p, 10_000, 3_000_000),
    donations,
    business: maybe(rng, 0.5 * p, 1_000_000, 40_000_000),
    loans: maybe(rng, 0.05 * p, 1_000_000, 10_000_000),
    grants: maybe(rng, 0.2 * p, 100_000, 10_000_000),
    other: noIncome ? 0 : rng.int(0, 80_000),
  };
  const incomeThisYear =
    income.membershipFees +
    donations.total +
    income.business +
    income.loans +
    income.grants +
    income.other;

  const ordinary = {
    personnel: maybe(rng, 0.5, 100_000, 8_000_000),
    utilities: maybe(rng, 0.2, 10_000, 500_000),
    supplies: rng.int(0, 2_000_000),
    office: rng.int(0, 3_000_000),
  };
  const business = {
    publication: maybe(rng, 0.2, 50_000, 2_000_000),
    advertising: maybe(rng, 0.2, 50_000, 2_000_000),
    // 事業による収入がある団体だけ、パーティーの開催の費用を持たせる
    fundraisingParty:
      income.business > 0 ? Math.floor(income.business * (0.2 + rng.next() * 0.3)) : 0,
    other: maybe(rng, 0.1, 10_000, 500_000),
  };
  const businessTotal =
    business.publication + business.advertising + business.fundraisingParty + business.other;
  const political = {
    organization: rng.int(0, 10_000_000),
    election: maybe(rng, 0.3, 100_000, 5_000_000),
    business: { total: businessTotal, ...business },
    research: maybe(rng, 0.2, 10_000, 1_000_000),
    donationsGrants: maybe(rng, 0.5, 100_000, 20_000_000),
    other: maybe(rng, 0.3, 10_000, 1_000_000),
  };
  const ordinarySubtotal =
    ordinary.personnel + ordinary.utilities + ordinary.supplies + ordinary.office;
  const politicalSubtotal =
    political.organization +
    political.election +
    businessTotal +
    political.research +
    political.donationsGrants +
    political.other;
  const expenditureTotal = ordinarySubtotal + politicalSubtotal;
  // 繰越が負にならないように、前年からの繰越で足りない分を補う
  const carriedFromLastYear =
    rng.int(0, 30_000_000) + Math.max(0, expenditureTotal - incomeThisYear);
  const incomeTotal = carriedFromLastYear + incomeThisYear;
  return {
    summary: {
      incomeTotal,
      carriedFromLastYear,
      incomeThisYear,
      expenditureTotal,
      carriedToNextYear: incomeTotal - expenditureTotal,
    },
    income,
    expenditure: {
      ordinary: { ...ordinary, subtotal: ordinarySubtotal },
      political: { ...political, subtotal: politicalSubtotal },
      total: expenditureTotal,
    },
  };
}

const ORG_NAME_FORMS = [
  (sei: string, mei: string) => `${sei}${mei}後援会`,
  (sei: string) => `${sei}政策研究会`,
  (_sei: string, mei: string) => `${mei}の会`,
  (sei: string, mei: string) => `${sei}${mei}を支える会`,
] as const;

export function sampleFunds(
  rng: Rng,
  input: SampleFundsInput,
): { politicalOrganizations: PoliticalOrganization[]; fundReports: FundReport[] } {
  const personById = new Map(input.people.map((p) => [p.id, p]));
  const districtById = new Map(input.districts.map((d) => [d.id, d]));
  const current = input.memberships.filter(
    (m) => m.chamberId === "kokkai-shugiin" && m.to === null,
  );
  const politicalOrganizations: PoliticalOrganization[] = [];
  const fundReports: FundReport[] = [];
  current.forEach((m, i) => {
    // 名簿に資金管理団体が載っていない議員（理由つきの「データなし」）
    if (i % 25 === 11) return;
    const [sei = "架空", mei = ""] = (personById.get(m.personId)?.name.value ?? "").split(/\s+/);
    const district = m.districtId.value ? districtById.get(m.districtId.value) : undefined;
    const prefCodes = district?.prefCodes ?? [];
    const org: PoliticalOrganization = {
      id: `fund-org-${m.personId}`,
      personId: m.personId,
      kind: "fund-management",
      name: rng.pick(ORG_NAME_FORMS)(sei, mei),
      filedWith:
        rng.chance(0.45) || prefCodes.length === 0
          ? { kind: "minister" }
          : { kind: "prefecture", prefCode: rng.pick(prefCodes) },
      sourceId: input.sourceIds.orgList,
    };
    politicalOrganizations.push(org);

    const base = {
      id: `fund-report-${SAMPLE_FUNDS_YEAR}-${org.id}`,
      orgId: org.id,
      personId: m.personId,
      year: SAMPLE_FUNDS_YEAR,
      checkedOn: input.checkedOn,
    };
    if (i % 30 === 7) {
      fundReports.push({
        ...base,
        status: "not-found",
        sourceId: input.sourceIds.publication,
        note: "定期公表の一覧に、この団体の報告書がない（サンプル）",
      });
      return;
    }
    const pages = rng.int(8, 40);
    const incomePages = Array.from({ length: rng.int(1, 3) }, (_, k) => 3 + k);
    const pdf = {
      sha256: createHash("sha256").update(base.id).digest("hex"),
      pages,
      // 届出先のサイトのリンクの決まりで、PDF へ直接リンクしない団体（都道府県届出の一部）
      ...(org.filedWith.kind === "prefecture" && i % 3 === 0 ? { notLinked: true as const } : {}),
      read: {
        summary: 2,
        income: incomePages,
        expenditure: rng.int(incomePages.length + 4, pages),
        incomeBands: incomePages,
      },
    };
    if (i % 10 === 3) {
      fundReports.push({
        ...base,
        status: "mismatch",
        sourceId: input.sourceIds.reports,
        // 総括表のページを見分けられなかった団体は、金額を読んでいないので、報告書の情報（pdf）がない
        ...(i % 20 === 3
          ? { pdf, note: "本年の収入の内訳の合計が合わない（サンプル）" }
          : { note: "総括表のページを見分けられない（サンプル）" }),
      });
      return;
    }
    // 数値はいつも作り、ほかの議員の乱数の並びを変えない
    const values = sampleValues(rng, i % 40 === 17);
    if (i % 30 === 19 && org.filedWith.kind === "prefecture") {
      fundReports.push({
        ...base,
        status: "not-collected",
        sourceId: input.sourceIds.publication,
        note: "届出先の選挙管理委員会のサイトが自動の取得を受け付けていないため、取り込んでいません（サンプル）",
      });
      return;
    }
    fundReports.push({
      ...base,
      status: "ok",
      sourceId: input.sourceIds.reports,
      pdf,
      values,
      ...(i % 40 === 5 ? { corrections: ["summary.incomeTotal", "summary.incomeThisYear"] } : {}),
    });
  });
  return { politicalOrganizations, fundReports };
}

/**
 * 架空の、ほかの国会議員関係政治団体（政党の支部・後援会・政策研究団体）と読み取り結果（決定事項50）。
 * 画面で出し分けるもの（数値・理由つきの「データなし」・まだ読み取っていない・団体のない議員・複数の議員の団体）がそろうように作る
 */
export function sampleRelatedFunds(
  rng: Rng,
  input: SampleFundsInput,
): { relatedOrganizations: RelatedOrganization[]; relatedFundReports: RelatedFundReport[] } {
  const personById = new Map(input.people.map((p) => [p.id, p]));
  const districtById = new Map(input.districts.map((d) => [d.id, d]));
  const relatedOrganizations: RelatedOrganization[] = [];
  const relatedFundReports: RelatedFundReport[] = [];
  const hash = (x: string) => createHash("sha256").update(x).digest("hex");
  let n = 0;
  const report = (orgId: string, filedWith: RelatedOrganization["filedWith"]) => {
    const i = n++;
    // まだ読み取っていない団体
    if (i % 40 === 31) return;
    const base = {
      id: `related-fund-report-${SAMPLE_FUNDS_YEAR}-${orgId}`,
      orgId,
      year: SAMPLE_FUNDS_YEAR,
    };
    const checkedOn = input.checkedOn;
    const values = sampleValues(rng);
    const absent = i % 12 === 5 ? "not-found" : i % 30 === 9 ? "not-collected" : null;
    if (absent) {
      relatedFundReports.push({
        ...base,
        status: absent,
        sourceId: input.sourceIds.publication,
        note:
          absent === "not-found"
            ? "公表の一覧で、名前の合う報告書を見つけられなかった（サンプル）"
            : "届出先の選挙管理委員会のサイトが自動の取得を受け付けていないため、取り込んでいません（サンプル）",
        checkedOn,
      });
      return;
    }
    const pdf = {
      sha256: hash(base.id),
      pages: rng.int(8, 40),
      ...(filedWith.kind === "prefecture" && i % 3 === 0 ? { notLinked: true as const } : {}),
      read: { summary: 2, expenditure: 6, income: [3], incomeBands: [3] },
    };
    const common = { sourceId: input.sourceIds.reports, pdf };
    relatedFundReports.push(
      i % 15 === 7
        ? {
            ...base,
            status: "mismatch",
            ...common,
            note: "本年の収入の内訳の合計が合わない（サンプル）",
            checkedOn,
          }
        : { ...base, status: "ok", ...common, values, checkedOn },
    );
  };
  const current = input.memberships.filter(
    (m) => m.chamberId === "kokkai-shugiin" && m.to === null,
  );
  current.forEach((m, i) => {
    // ほかの団体がない議員
    if (i % 15 === 4) return;
    const [sei = "架空", mei = ""] = (personById.get(m.personId)?.name.value ?? "").split(/\s+/);
    const district = m.districtId.value ? districtById.get(m.districtId.value) : undefined;
    const prefCode = district?.prefCodes[0];
    const filedWith: RelatedOrganization["filedWith"] = prefCode
      ? { kind: "prefecture", prefCode }
      : { kind: "minister" };
    const names = [
      `架空党${district?.name ?? "比例区"}支部`,
      `${sei}${mei}を囲む会`,
      `${mei}と歩む会`,
    ];
    names.slice(0, (i % 3) + 1).forEach((name, k) => {
      const id = `related-org-${m.personId}-${hash(name).slice(0, 10)}`;
      relatedOrganizations.push({
        id,
        personId: m.personId,
        name,
        filedWith,
        categories: k === 0 ? ["1"] : ["2"],
        sourceId: input.sourceIds.orgList,
      });
      report(id, filedWith);
    });
  });
  // 複数の議員が関係する政策研究団体
  for (const [name, start, count] of [
    ["架空政策研究会", 0, 12],
    ["架空地域フォーラム", 8, 5],
  ] as const) {
    const key = hash(name).slice(0, 10);
    for (const m of current.slice(start, start + count))
      relatedOrganizations.push({
        id: `related-org-${m.personId}-${key}`,
        personId: m.personId,
        name,
        filedWith: { kind: "minister" },
        categories: ["3"],
        role: "member",
        sourceId: input.sourceIds.orgList,
      });
    report(`related-group-${key}`, { kind: "minister" });
  }
  return { relatedOrganizations, relatedFundReports };
}
