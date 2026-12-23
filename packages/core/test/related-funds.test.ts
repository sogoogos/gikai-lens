import { describe, expect, it } from "vitest";
import { generateSampleDataset } from "../../pipeline/src/sample/generate.ts";
import { fundsContext, memberFunds } from "../src/funds-view.ts";
import { checkIntegrity } from "../src/integrity.ts";
import { pageDataEntries } from "../src/page-data.ts";
import { relatedFundsByPerson } from "../src/related-funds.ts";

const ds = generateSampleDataset();
const refDate = ds.manifest.generatedAt;
const year = fundsContext(ds, refDate).year;
const unpublished = {
  ...ds,
  manifest: { ...ds.manifest, relatedFundsPublishedYears: [] },
};

describe("議員ページの、ほかの国会議員関係政治団体（決定事項50・52）", () => {
  it("公開した年分に記録するまで出さない。資金管理団体の欄が準備中のときも出さない", () => {
    expect(relatedFundsByPerson(ds, year)).not.toBeNull();
    expect(relatedFundsByPerson(unpublished, year)).toBeNull();
    expect(relatedFundsByPerson(ds, null)).toBeNull();
    expect(relatedFundsByPerson(ds, (year ?? 0) + 1)).toBeNull();
  });

  it("団体を、その議員の団体と政策研究団体に分ける。政策研究団体は、関係するどの議員にも同じ結果を出す", () => {
    const of = relatedFundsByPerson(ds, year);
    const group = ds.relatedOrganizations.filter((o) => o.name === "架空政策研究会");
    expect(group.length).toBeGreaterThan(1);
    const seen = group.map((o) => of?.(o.personId).groups.find((g) => g.org.name === o.name));
    expect(new Set(seen.map((x) => JSON.stringify(x))).size).toBe(1);
    expect(seen[0]?.org.personIds).toHaveLength(group.length);
    expect(seen[0]?.report?.year).toBe(year);
    for (const o of ds.relatedOrganizations.filter((x) => !x.categories.includes("3")))
      expect(of?.(o.personId).own.map((x) => x.org.id)).toContain(o.id);
  });

  it("団体がない議員は空、まだ読み取っていない団体は report が null", () => {
    const of = relatedFundsByPerson(ds, year);
    const withOrg = new Set(ds.relatedOrganizations.map((o) => o.personId));
    const none = ds.people.find((p) => !withOrg.has(p.id));
    expect(of?.(none?.id ?? "")).toMatchObject({ own: [], groups: [] });
    const all = [...withOrg].flatMap((id) => of?.(id).own ?? []);
    expect(all.some((x) => x.report === null)).toBe(true);
  });

  it("ページの更新日：出すまでは進めず、読み取った日だけの違いでも進めない", () => {
    const id = ds.relatedOrganizations.find(
      (o) =>
        ds.relatedFundReports.some((r) => r.orgId === o.id) &&
        memberFunds(fundsContext(ds, refDate), o.personId, "kokkai-shugiin").kind !== "pending",
    )?.personId;
    const page = (x: typeof ds) => JSON.stringify(pageDataEntries(x, refDate).get(`member:${id}`));
    const later = (x: typeof ds) => ({
      ...x,
      relatedFundReports: x.relatedFundReports.map((r) => ({ ...r, checkedOn: "2099-01-01" })),
    });
    expect(page(ds)).toContain("relatedFunds");
    expect(page(unpublished)).not.toContain("relatedFunds");
    expect(page(later(ds))).toBe(page(ds));
    expect(page({ ...ds, relatedFundReports: [] })).not.toBe(page(ds));
  });

  it("整合性：読み取り結果のない年分を、公開した年分に書けない", () => {
    const wrong = { ...ds, manifest: { ...ds.manifest, relatedFundsPublishedYears: [2001] } };
    expect(checkIntegrity(wrong, refDate).filter((p) => p.includes("2001"))).toHaveLength(1);
  });
});
