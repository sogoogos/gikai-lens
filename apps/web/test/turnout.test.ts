import { turnoutRate } from "@gikai-lens/core";
import { describe, expect, it } from "vitest";
import { turnoutLine } from "../src/lib/turnout-line.ts";
import { votingAgeChange } from "../src/lib/voting-age.ts";

describe("投票率", () => {
  it("小数第2位までに四捨五入する", () => {
    expect(turnoutRate({ electors: 3, voters: 2 })).toBe(66.67);
    expect(turnoutRate({ electors: 100, voters: 0 })).toBe(0);
    expect(turnoutRate({ electors: 7, voters: 7 })).toBe(100);
  });
  it("選挙権の年齢の注は、変わる前の回と並ぶときだけ、変わった回を返す", () => {
    const rounds = (chamber: string, ...ns: number[]) =>
      ns.map((n) => ({ id: `election-${chamber}-${n}` }));
    expect(votingAgeChange(rounds("shugiin", 47, 48, 49))?.id).toBe("election-shugiin-48");
    expect(votingAgeChange(rounds("sangiin", 23, 24))?.id).toBe("election-sangiin-24");
    expect(votingAgeChange(rounds("shugiin", 48, 49))).toBeNull();
    expect(votingAgeChange([{ id: "shugiin-sample-general-1" }])).toBeNull();
  });
  it("折れ線は、横を等間隔、縦を0〜100%で置き、数のない回で線を切る", () => {
    const box = { left: 0, right: 30, top: 0, bottom: 100 };
    const { points, path } = turnoutLine([50, null, 100, 0], box);
    expect(points).toEqual([{ x: 0, y: 50 }, null, { x: 20, y: 0 }, { x: 30, y: 100 }]);
    expect(path).toBe("M0.0 50.0M20.0 0.0L30.0 100.0");
    expect(turnoutLine([50], box).points).toEqual([{ x: 15, y: 50 }]);
  });
});
