import { describe, expect, it } from "vitest";
import {
  apportion,
  assignSeats,
  fillFromFront,
  layoutHemicycle,
  layoutRings,
} from "../src/seat-layout.ts";

describe("apportion", () => {
  it("合計が必ず total になる", () => {
    for (let total = 0; total <= 600; total += 7) {
      const counts = apportion(total, [0.38, 0.5, 0.7, 0.9, 1]);
      expect(counts.reduce((s, c) => s + c, 0)).toBe(total);
    }
  });
});

describe("layoutRings（半数ずつ選ぶ議会の2つの輪）", () => {
  it.each([
    [124, 124],
    [121, 121],
    [124, 121],
    [25, 25],
    [3, 2],
    [1, 0],
    [0, 5],
  ])("人数のとおりに置き、席は重ならず、外側の輪は内側より外にある（%i人と%i人）", (a, b) => {
    const { outer, inner, seatRadius } = layoutRings(a, b);
    expect([outer.length, inner.length]).toEqual([a, b]);
    const all = [...outer, ...inner];
    for (const [i, p] of all.entries())
      for (const q of all.slice(i + 1))
        expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(seatRadius * 2);
    const far = (s: { x: number; y: number }) => Math.hypot(s.x, s.y);
    if (a > 0 && b > 0)
      // 輪のあいだは、席1つ分より広く空ける（2つの輪に見えるように）
      expect(Math.min(...outer.map(far)) - Math.max(...inner.map(far))).toBeGreaterThan(
        seatRadius * 4,
      );
    for (const ring of [outer, inner])
      for (const [i, s] of ring.entries())
        if (i > 0) expect(s.angle).toBeLessThanOrEqual(ring[i - 1]?.angle ?? 9);
  });

  it.each([
    [124, 124, 3, 5],
    [40, 208, 1, 7],
    [208, 40, 6, 2],
  ])("行は、人数の比に近い所で分ける（%i人と%i人で、外側%i行・内側%i行）", (a, b, o, i) => {
    const rowsIn = (seats: { x: number; y: number }[]) =>
      new Set(seats.map((s) => Math.hypot(s.x, s.y).toFixed(6))).size;
    const { outer, inner } = layoutRings(a, b);
    expect([rowsIn(outer), rowsIn(inner)]).toEqual([o, i]);
  });

  it("席の数が不正なら止める", () => {
    expect(() => layoutRings(-1, 3)).toThrow("席数が不正");
    expect(() => layoutRings(1.5, 3)).toThrow("席数が不正");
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

describe("fillFromFront（会派の中の席の割り当て）", () => {
  const block = layoutHemicycle(465).seats.slice(200, 260);

  it("先の人ほど前（内側の行）に座り、全員が1席ずつになる", () => {
    const people = block.map((_, i) => i);
    const sitting = fillFromFront(block, people);
    expect([...sitting.values()].sort((a, b) => a - b)).toEqual(people);
    const rowOf = new Map(block.map((s) => [sitting.get(s.index) as number, s.row]));
    for (const i of people.slice(1))
      expect(rowOf.get(i)).toBeGreaterThanOrEqual(rowOf.get(i - 1) as number);
  });

  it("同じ行の中は左から", () => {
    const sitting = fillFromFront(
      block,
      block.map((_, i) => i),
    );
    const row = block.filter((s) => s.row === 5).map((s) => sitting.get(s.index) as number);
    expect(row).toEqual([...row].sort((a, b) => a - b));
  });

  it("席と人の数が違えば止める", () => {
    expect(() => fillFromFront(block, [1])).toThrow("数が合わない");
  });
});
