import { describe, expect, it } from "vitest";
import { gapText, majorityOf, seatThresholds, twoThirdsOf } from "../src/lib/seat-thresholds.ts";

describe("議席の基準（定数から計算した目安）", () => {
  it("過半数は半数を超える最小の数、3分の2以上は3分の2に達する最小の数", () => {
    expect([1, 2, 3, 4, 5, 6].map(majorityOf)).toEqual([1, 2, 2, 3, 3, 4]);
    expect([1, 2, 3, 4, 5, 6].map(twoThirdsOf)).toEqual([1, 2, 2, 3, 4, 4]);
  });

  it("衆議院（定数465）：過半数233、再可決310、憲法改正の発議310", () => {
    expect(seatThresholds(465, true).map((t) => [t.id, t.seats, t.article])).toEqual([
      ["majority", 233, "日本国憲法第56条第2項"],
      ["repass", 310, "日本国憲法第59条第2項"],
      ["amendment", 310, "日本国憲法第96条第1項"],
    ]);
  });

  it("参議院（定数248）：過半数125、憲法改正の発議166。再可決の基準はない", () => {
    expect(seatThresholds(248, false).map((t) => [t.id, t.seats])).toEqual([
      ["majority", 125],
      ["amendment", 166],
    ]);
  });

  it("選んだ合計と基準の差（色や良し悪しの言葉は使わない）", () => {
    expect(gapText(200, 233)).toBe("必要な233人まで、あと33人");
    expect(gapText(233, 233)).toBe("必要な233人とちょうど同じ");
    expect(gapText(250, 233)).toBe("必要な233人より17人多い");
  });
});
