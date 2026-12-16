import { checkIntegrity, electedTermsOf } from "@gikai-lens/core";
import type { Dataset, Membership } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { generateSampleDataset, SAMPLE_DATE } from "../src/sample/generate.ts";

const ds = generateSampleDataset();

describe("当選した回のデータ（決定事項39）", () => {
  it("サンプル：参議院は全員、衆議院は候補者ごとの結果と食い違わない組み合わせがある議員に入れる", () => {
    const current = (c: string) =>
      ds.memberships.filter((m) => m.chamberId === `kokkai-${c}` && m.to === null);
    expect(current("sangiin").every((m) => m.electedIn)).toBe(true);
    const shugiin = current("shugiin").filter((m) => m.electedIn);
    expect(shugiin.length).toBeGreaterThan(100);
    expect(shugiin.length).toBeLessThan(current("shugiin").length);
    expect(checkIntegrity(ds, SAMPLE_DATE)).toEqual([]);
  });

  it("整合性：当選回数と同じ数を古い順に書き、回次と年を混ぜず、結んだ候補者と食い違わない", () => {
    const at = ds.memberships.findIndex((m) => electedTermsOf(m.electedIn?.value).length === 2);
    const target = ds.memberships[at] as Membership;
    const terms = target.electedIn?.value ?? [];
    const errors = (electedIn: typeof terms, over: Partial<Dataset> = {}) =>
      checkIntegrity(
        {
          ...ds,
          memberships: ds.memberships.map((m, i) =>
            i === at
              ? { ...m, electedIn: { value: electedIn, sourceId: "src-sample-members" } }
              : m,
          ),
          ...over,
        },
        SAMPLE_DATE,
      ).join("\n");
    expect(errors(terms.slice(1))).toContain("当選した回の数が、当選回数 2 と違う");
    expect(errors([...terms].reverse())).toContain("古い順になっていない");
    expect(errors([{ year: 2020 }, ...terms.slice(1)])).toContain("回次と年が混ざっている");
    // 直近の回の当選人と結んであるのに、当選した回に直近の回がない
    expect(
      errors([
        { term: 1, via: "general" },
        { term: 2, via: "general" },
      ]),
    ).toContain(`${target.personId} の当選した回と食い違う`);
  });
});
