/** 総選挙の当選者の議席図（時間スライダー。#29）。サンプルデータ（架空）で確かめる */
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { electionSeats } from "../src/lib/election-seats.ts";
import { VIEW } from "../src/lib/seat-view.ts";

let data: typeof import("../src/lib/data.ts");
let elections: typeof import("../src/lib/elections.ts");

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  data = await import("../src/lib/data.ts");
  elections = await import("../src/lib/elections.ts");
});

describe("総選挙の当選者の議席図", () => {
  it("当選者の数だけの席を、党派の並びの順に左から割り当てる", () => {
    const seats = electionSeats([
      [300, "c1"],
      [165, "neutral"],
    ]);
    expect(seats).toHaveLength(465);
    expect(seats.slice(0, 300).every((s) => s.color === "c1")).toBe(true);
    expect(seats.slice(300).every((s) => s.color === "neutral")).toBe(true);
    for (const s of seats) {
      expect(Number(s.x) - Number(s.r)).toBeGreaterThanOrEqual(0);
      expect(Number(s.x) + Number(s.r)).toBeLessThanOrEqual(VIEW.width);
      expect(Number(s.y) - Number(s.r)).toBeGreaterThanOrEqual(0);
      expect(Number(s.y) + Number(s.r)).toBeLessThanOrEqual(VIEW.height);
    }
  });

  it("どの総選挙でも、党派ごとの人数を足すと当選者の数になる", () => {
    for (const chamber of data.chambers)
      for (const e of elections.electionsOf(chamber).filter((x) => x.kind === "general")) {
        const v = elections.electionView(chamber, e);
        const seats = electionSeats(v.rows.map((r) => [r.elected?.total ?? 0, r.colorToken]));
        expect(seats, e.name).toHaveLength(v.total.total);
      }
  });
});
