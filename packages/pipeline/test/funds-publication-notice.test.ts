import type { FundReport, Manifest, Membership, PoliticalOrganization } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { publicationNotice } from "../src/funds/publications.ts";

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
      "この Pull Request をマージすると、2025年分の政治資金が議員ページに出ます。",
    );
    expect(text).not.toContain("準備中");
  });

  it("公開している年分を読み直したら、マージで議員ページの数値が変わると書く", () => {
    const d = data([2025], [report("m1", 2025), report("m2", 2025)]);
    expect(publicationNotice(d, d, 2025, REF)).toContain(
      "2025年分は、議員ページに出している年分です。**マージすると、今回読んだ団体の分が議員ページで変わります。**",
    );
  });

  it("前の年分を出しているあいだに次の年分を読んだら、次の年分は全員がそろうまで出さないと書く", () => {
    const d = data([2024], [report("m1", 2024), report("m2", 2024), report("m1", 2025)]);
    expect(publicationNotice(d, d, 2025, REF)).toBe(
      "議員ページには2024年分を出しています。2025年分は、衆議院議員全員がそろうまで出しません（決定事項31）。",
    );
  });
});
