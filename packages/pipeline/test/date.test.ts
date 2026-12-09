import { describe, expect, it } from "vitest";
import { jstDate } from "../src/util/date.ts";

describe("jstDate（日本時間の日付）", () => {
  it.each([
    // 夜間の取り込み（日本時間 3:17 = UTC の前日 18:17）は、日本時間の日付になる
    ["2026-12-09T18:17:00Z", "2026-12-10"],
    ["2026-12-09T14:59:59Z", "2026-12-09"],
    ["2026-12-09T15:00:00Z", "2026-12-10"],
    ["2026-12-31T15:00:00.000Z", "2027-01-01"],
  ])("%s → %s", (at, date) => {
    expect(jstDate(at)).toBe(date);
  });

  it("読めない日時は止める", () => {
    expect(() => jstDate("きのう")).toThrow();
  });
});
