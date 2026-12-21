import type { Membership, PoliticalOrganization } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { selectSavedPdfs } from "../src/build/funds-manual.ts";

const org = (
  personId: string,
  filedWith: PoliticalOrganization["filedWith"],
): PoliticalOrganization => ({
  id: `fund-org-${personId}`,
  personId,
  kind: "fund-management",
  name: "架空会",
  filedWith,
  sourceId: "src-x",
});
const serving = (personId: string, to: string | null = null) =>
  ({ id: `ms-${personId}`, personId, chamberId: "kokkai-shugiin", to }) as Membership;

const ds = {
  politicalOrganizations: [
    org("m1", { kind: "prefecture", prefCode: "23" }),
    org("m2", { kind: "prefecture", prefCode: "03" }),
    org("m3", { kind: "prefecture", prefCode: "13" }),
    org("m4", { kind: "minister" }),
    org("m6", { kind: "prefecture", prefCode: "23" }),
  ],
  memberships: [
    serving("m1"),
    serving("m2"),
    serving("m3"),
    serving("m4"),
    serving("m5"),
    serving("m6", "2026-12-01"),
  ],
};
const blocked = new Set(["23", "03"]);

describe("運営者が保存した PDF のうち、読むもの", () => {
  it("断っている届出先の、いまの衆議院議員の団体の「議員の ID.pdf」だけを読み、ほかは名前と理由を返す", () => {
    const files = [
      "m1.pdf",
      "m2.pdf",
      "m3.pdf",
      "m4.pdf",
      "m5.pdf",
      "m6.pdf",
      "M1.pdf",
      "m1 (1).pdf",
      "メモ.txt",
      ".DS_Store",
    ];
    expect(selectSavedPdfs(files, ds, blocked, null)).toEqual({
      ids: ["m1", "m2"],
      unused: [
        "M1.pdf（名前が「議員の ID.pdf」（m135.pdf）の形でない）",
        "m1 (1).pdf（名前が「議員の ID.pdf」（m135.pdf）の形でない）",
        "m3.pdf（自動の取得を断っている届出先の団体ではない）",
        "m4.pdf（自動の取得を断っている届出先の団体ではない）",
        "m5.pdf（資金管理団体がない）",
        "m6.pdf（いまの衆議院議員でない）",
        "メモ.txt（名前が「議員の ID.pdf」（m135.pdf）の形でない）",
      ],
    });
  });

  it("--only を付けたときは、その人だけ", () => {
    expect(selectSavedPdfs(["m1.pdf", "m2.pdf"], ds, blocked, new Set(["m2"]))).toEqual({
      ids: ["m2"],
      unused: ["m1.pdf（--only にない）"],
    });
  });
});
