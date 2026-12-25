import type { FundReport, Manifest, Membership, PoliticalOrganization } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { publicationNotice, relatedPublicationNotice } from "../src/funds/publish-notice.ts";
import { unrenderedBold } from "./markdown-bold.ts";

const REF = "2026-12-01";

const manifest = (fundsPublishedYears?: number[]): Manifest => ({
  mode: "real",
  schemaVersion: 1,
  generatedAt: REF,
  description: "架空",
  lastPersonNumber: 2,
  ...(fundsPublishedYears ? { fundsPublishedYears } : {}),
});

const membership = (personId: string) =>
  ({
    personId,
    chamberId: "kokkai-shugiin",
    from: "2024-10-27",
    to: null,
  }) as unknown as Membership;

const org = (personId: string): PoliticalOrganization => ({
  id: `fund-org-${personId}`,
  personId,
  kind: "fund-management",
  name: `架空の会 ${personId}`,
  filedWith: { kind: "minister" },
  sourceId: "src-org-list",
});

const report = (personId: string, year: number): FundReport => ({
  id: `fund-report-${year}-${personId}`,
  orgId: `fund-org-${personId}`,
  personId,
  year,
  status: "not-found",
  sourceId: "src-index",
  note: "理由",
  checkedOn: "2026-12-10",
});

const data = (years: number[] | undefined, reports: FundReport[]) => ({
  manifest: manifest(years),
  memberships: [membership("m1"), membership("m2")],
  politicalOrganizations: [org("m1"), org("m2")],
  fundReports: reports,
});

describe("政治資金の取り込みの報告の先頭の文（決定事項31）", () => {
  it("まだそろっていなければ、準備中のままと書く", () => {
    const next = data(undefined, [report("m1", 2025)]);
    expect(publicationNotice(next, next, 2025, REF)).toBe(
      "画面は、衆議院議員全員がそろうまで準備中のままです（決定事項31）。",
    );
  });

  it("今回で全員がそろって公開した年分に記録されたら、マージで議員ページに出ると書く（準備中とは書かない）", () => {
    const prev = data(undefined, [report("m1", 2025)]);
    const next = data([2025], [report("m1", 2025), report("m2", 2025)]);
    const text = publicationNotice(prev, next, 2025, REF);
    expect(text).toContain(
      "**この Pull Request をマージすると、2025年分の政治資金が議員ページに出ます**。",
    );
    expect(text).not.toContain("準備中");
    expect(unrenderedBold(text)).toEqual([]);
  });

  it("公開している年分を読み直したら、マージで議員ページの数値が変わると書く", () => {
    const d = data([2025], [report("m1", 2025), report("m2", 2025)]);
    const text = publicationNotice(d, d, 2025, REF);
    expect(text).toBe(
      "2025年分は、議員ページに出している年分です。**マージすると、今回読んだ団体の分が議員ページで変わります**。",
    );
    expect(unrenderedBold(text)).toEqual([]);
  });

  it("確かめるだけの実行では、Pull Request を作らないので、マージのことは書かない", () => {
    const d = data([2025], [report("m1", 2025), report("m2", 2025)]);
    expect(publicationNotice(d, d, 2025, REF, { dryRun: true })).toBe(
      "2025年分は、議員ページに出している年分です。",
    );
    // 確かめるだけの実行は prev と next が同じなので、公開の知らせにもならない
    const notYet = data(undefined, [report("m1", 2025), report("m2", 2025)]);
    expect(publicationNotice(notYet, notYet, 2025, REF, { dryRun: true })).not.toContain("マージ");
  });

  it("出している年分より前の年分を読んだら、全員がそろっても議員ページには出ないと書く", () => {
    const d = data([2025], [report("m1", 2025), report("m2", 2025), report("m1", 2024)]);
    expect(publicationNotice(d, d, 2024, REF)).toBe(
      "議員ページには2025年分を出しています。2024年分はそれより前の年分なので、議員ページには出ません（議員ページには、全員がそろった年分のうち、いちばん新しい年分だけを出します）。",
    );
  });

  it("前の年分を出しているあいだに次の年分を読んだら、次の年分は全員がそろうまで出さないと書く", () => {
    const d = data([2024], [report("m1", 2024), report("m2", 2024), report("m1", 2025)]);
    expect(publicationNotice(d, d, 2025, REF)).toBe(
      "議員ページには2024年分を出しています。2025年分は、衆議院議員全員がそろうまで出しません（決定事項31）。",
    );
  });
});

describe("政党の支部・後援会などの報告の先頭の文", () => {
  const related = (years?: number[]) => {
    const d = data([2025], [report("m1", 2025), report("m2", 2025)]);
    return {
      ...d,
      manifest: { ...d.manifest, ...(years ? { relatedFundsPublishedYears: years } : {}) },
      relatedOrganizations: [
        {
          id: "related-org-1",
          personId: "m1",
          name: "架空後援会",
          filedWith: { kind: "minister" as const },
          categories: ["1" as const],
          sourceId: "src-roster",
        },
      ],
      relatedFundReports: [],
    };
  };

  it("公開した年分を読んだら、マージで議員ページが変わると書く", () => {
    const text = relatedPublicationNotice(related([2025]), 2025, REF);
    expect(text).toContain("**マージすると、今回読んだ団体の分が議員ページで変わります**");
    expect(unrenderedBold(text)).toEqual([]);
    expect(relatedPublicationNotice(related([2025]), 2025, REF, { dryRun: true })).not.toContain(
      "マージ",
    );
  });

  it("公開した年分がなければ、まだ出していないと書く", () => {
    expect(relatedPublicationNotice(related(), 2025, REF)).toContain(
      "まだ議員ページに出していません",
    );
  });

  it("公開した年分と違う年分なら、マージしても出ないと書く", () => {
    expect(relatedPublicationNotice(related([2025]), 2026, REF)).toBe(
      "議員ページには、政党の支部・後援会などの2025年分を出しています。2026年分は、マージしても議員ページには出ません。",
    );
  });
});
