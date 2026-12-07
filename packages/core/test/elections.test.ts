import type { DistrictKind, ElectionPartyResult } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { partyColors, partyRows, summarizeElected } from "../src/elections.ts";

// 架空の党派名・人数だけの結果
const sex = (male: number, female: number) => ({ male, female, total: male + female });
const zero = sex(0, 0);
const result = (
  electionId: string,
  party: string,
  kind: DistrictKind,
  elected: { m: number; f: number; former?: number; by?: number } | null,
  votes: number | null = 100,
): ElectionPartyResult => ({
  electionId,
  party,
  kind,
  elected: {
    value: elected
      ? {
          new: sex(elected.m - (elected.former ?? 0), elected.f),
          incumbent: zero,
          former: sex(elected.former ?? 0, 0),
          total: sex(elected.m, elected.f),
          ...(elected.by
            ? {
                concurrentByElection: {
                  new: sex(elected.by, 0),
                  incumbent: zero,
                  former: zero,
                  total: sex(elected.by, 0),
                },
              }
            : {}),
        }
      : null,
    sourceId: "src-x",
  },
  votes: { value: votes, sourceId: "src-x" },
});

describe("党派の色", () => {
  it("全期間の当選者数の多い順に割り当て、同じ名前はどの回でも同じ色", () => {
    const colors = partyColors([
      result("e1", "B党", "single-member", { m: 5, f: 0 }),
      result("e1", "A党", "single-member", { m: 3, f: 0 }),
      result("e2", "A党", "pr-block", { m: 4, f: 1 }),
      result("e2", "C党", "pr-block", { m: 6, f: 0 }),
    ]);
    // A党 8・C党 6・B党 5
    expect(Object.fromEntries(colors)).toEqual({ A党: "c1", B党: "c3", C党: "c2" });
  });

  it("無所属・諸派・当選者のいない党派・11番目以降は neutral。同数は五十音順", () => {
    // 同数の11党派（ア〜コ、サ）
    const many = [..."サコケクキカオエウイア"].map((k) =>
      result("e1", `党${k}`, "pr-block", { m: 1, f: 0 }),
    );
    const colors = partyColors([
      ...many,
      result("e1", "無所属", "single-member", { m: 40, f: 0 }),
      result("e1", "諸派", "single-member", { m: 9, f: 0 }),
      result("e1", "得票だけの党", "pr-block", null),
    ]);
    expect(colors.get("無所属")).toBe("neutral");
    expect(colors.get("諸派")).toBe("neutral");
    expect(colors.get("得票だけの党")).toBe("neutral");
    expect(colors.get("党ア")).toBe("c1");
    expect(colors.get("党オ")).toBe("c5");
    expect(colors.get("党コ")).toBe("c10");
    expect(colors.get("党サ")).toBe("neutral");
  });
});

describe("1回の選挙のまとめ", () => {
  const rows = partyRows([
    result("e1", "A党", "single-member", { m: 2, f: 1, former: 1 }),
    result("e1", "A党", "pr-block", { m: 1, f: 1, by: 1 }),
    result("e1", "B党", "pr-block", { m: 5, f: 0 }),
    result("e1", "得票だけの党", "pr-block", null, 50),
    result("e1", "C党", "single-member", { m: 0, f: 0 }),
  ]);

  it("区分を足し合わせ、当選者数の多い順。当選人数のない党派は null", () => {
    expect(rows.map((r) => [r.party, r.elected?.total ?? null])).toEqual([
      ["A党", 5],
      ["B党", 5],
      ["C党", 0],
      ["得票だけの党", null],
    ]);
    expect(rows[0]?.elected).toEqual({
      total: 5,
      female: 2,
      new: 4,
      incumbent: 0,
      former: 1,
      concurrentByElection: 1,
    });
    expect(Object.keys(rows[0]?.byKind ?? {})).toEqual(["single-member", "pr-block"]);
  });

  it("当選人数の行がひとつもなければ null", () => {
    expect(summarizeElected([result("e1", "X党", "pr-block", null)])).toBeNull();
  });
});
