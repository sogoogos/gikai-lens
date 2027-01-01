import { describe, expect, it } from "vitest";
import { pastPartyColors } from "../src/elections.ts";

describe("古い総選挙の党派の色（決定事項71）", () => {
  it("いまの表にもある党派は同じ色、ない党派は合計の多い順に3つだけ別の色、残りと無所属は灰色", () => {
    const parties = (seats: Record<string, number>) => ({
      parties: Object.entries(seats).map(([party, n]) => ({ party, seats: n })),
    });
    const colors = pastPartyColors(
      [
        parties({ 甲党: 5, 乙党: 9, 丙党: 40, 丁党: 20, 戊党: 10, 己党: 3, 無所属: 99 }),
        parties({ 乙党: 30, 己党: 1 }),
      ],
      new Map([
        ["甲党", "c4"],
        ["戊党", "neutral"],
      ]),
    );
    expect(Object.fromEntries(colors)).toEqual({
      甲党: "c4",
      丙党: "c13",
      乙党: "c12",
      丁党: "c11",
      戊党: "neutral",
      己党: "neutral",
      無所属: "neutral",
    });
  });
});
