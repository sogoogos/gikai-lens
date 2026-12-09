import { describe, expect, it } from "vitest";
import { numberRuns } from "../src/lib/number-runs.ts";

describe("出典番号のまとまり", () => {
  it("3つ以上続く番号だけをまとめ、重複を除いて小さい順に並べる", () => {
    expect(numberRuns([15, 16, 17, 18, 3, 1, 2, 2, 20, 21])).toEqual([
      [1, 3],
      [15, 18],
      [20, 20],
      [21, 21],
    ]);
    expect(numberRuns([5])).toEqual([[5, 5]]);
    expect(numberRuns([])).toEqual([]);
  });
});
