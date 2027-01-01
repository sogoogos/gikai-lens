import { describe, expect, it } from "vitest";
import { topWordYear } from "../src/lib/word-years.ts";

const year = (n: number, months: number) => ({ year: n, months: Array.from({ length: months }) });

describe("トップページに出す「国会で出た言葉」の年", () => {
  it("新しい年の言葉がたまるまでは、前の年を出す", () => {
    expect(topWordYear([year(2026, 8), year(2027, 5)])?.year).toBe(2026);
    expect(topWordYear([year(2026, 8), year(2027, 6)])?.year).toBe(2027);
  });

  it("どの年もたまっていなければ、いちばん新しい年。データがなければ出さない", () => {
    expect(topWordYear([year(2026, 3)])?.year).toBe(2026);
    expect(topWordYear([])).toBeNull();
  });
});
