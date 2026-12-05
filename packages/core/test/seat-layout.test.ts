import { describe, expect, it } from "vitest";
import { apportion, assignSeats, layoutHemicycle } from "../src/seat-layout.ts";

describe("apportion", () => {
  it("合計が必ず total になる", () => {
    for (let total = 0; total <= 600; total += 7) {
      const counts = apportion(total, [0.38, 0.5, 0.7, 0.9, 1]);
      expect(counts.reduce((s, c) => s + c, 0)).toBe(total);
    }
  });
});

describe("layoutHemicycle", () => {
  it.each([465, 248, 1, 2, 3, 10, 45, 100, 127, 480, 500, 512])(
    "席数の合計が定数と一致する（%i席）",
    (total) => {
      expect(layoutHemicycle(total).seats).toHaveLength(total);
    },
  );

  it("0席なら空", () => {
    expect(layoutHemicycle(0).seats).toHaveLength(0);
  });

  it("衆院465席は11行", () => {
    expect(layoutHemicycle(465).rows).toBe(11);
  });

  it.each([465, 248, 50, 12])("席どうしが重ならない（%i席）", (total) => {
    const { seats, seatRadius } = layoutHemicycle(total);
    for (let i = 0; i < seats.length; i++) {
      for (let j = i + 1; j < seats.length; j++) {
        const a = seats[i];
        const b = seats[j];
        if (!a || !b) continue;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        expect(d).toBeGreaterThan(seatRadius * 2);
      }
    }
  });

  it("全席が半円の内側（y>=0, 半径<=1）にある", () => {
    for (const s of layoutHemicycle(465).seats) {
      expect(s.y).toBeGreaterThanOrEqual(-1e-9);
      expect(Math.hypot(s.x, s.y)).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it("左から右へ角度順に並ぶ", () => {
    const { seats } = layoutHemicycle(465);
    for (let i = 1; i < seats.length; i++) {
      expect(seats[i]?.angle).toBeLessThanOrEqual(seats[i - 1]?.angle ?? Number.POSITIVE_INFINITY);
    }
  });

  it("同じ入力なら同じ出力", () => {
    expect(layoutHemicycle(465)).toEqual(layoutHemicycle(465));
  });
});

describe("assignSeats", () => {
  const layout = layoutHemicycle(465);

  it("グループの順に左から割り当て、余りは欠員（null）", () => {
    const out = assignSeats(layout, [
      { key: "A", count: 200 },
      { key: "B", count: 150 },
      { key: "C", count: 110 },
    ]);
    expect(out).toHaveLength(465);
    expect(out.filter((o) => o.key === "A")).toHaveLength(200);
    expect(out.filter((o) => o.key === null)).toHaveLength(5);
    // A は B より左（角度が大きい）
    const lastA = out.filter((o) => o.key === "A").at(-1);
    const firstB = out.find((o) => o.key === "B");
    expect(lastA?.seat.angle).toBeGreaterThanOrEqual(firstB?.seat.angle ?? 0);
    // 欠員は右端
    expect(out.at(-1)?.key).toBeNull();
  });

  it("定数を超える人数は割り当てない", () => {
    expect(() => assignSeats(layout, [{ key: "A", count: 466 }])).toThrow();
  });
});
