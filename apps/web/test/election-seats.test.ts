/** 選挙の当選者の議席図（時間スライダー。#29）。サンプルデータ（架空）で確かめる */
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  carriesOver,
  electionSeats,
  ringSeats,
  type SeatBlock,
} from "../src/lib/election-seats.ts";
import { VIEW } from "../src/lib/seat-view.ts";

let data: typeof import("../src/lib/data.ts");
let elections: typeof import("../src/lib/elections.ts");

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  data = await import("../src/lib/data.ts");
  elections = await import("../src/lib/elections.ts");
});

describe("選挙の当選者の議席図", () => {
  const seatsIn = (blocks: readonly SeatBlock[] | undefined) =>
    (blocks ?? []).reduce((n, [count]) => n + count, 0);

  it("総選挙：並べる回は、もっと古い回も含めて古い順で、席の数が当選者の数と合う", () => {
    const chambers = data.chambers.filter((c) =>
      elections.electionsOf(c).some((e) => e.kind === "general"),
    );
    expect(chambers.length).toBeGreaterThan(0);
    for (const chamber of chambers) {
      const rounds = elections.timelineRounds(chamber);
      const own = elections.electionsOf(chamber);
      const past = elections.pastRoundsOf(chamber)?.rounds ?? [];
      expect(rounds.map((r) => r.date)).toEqual([...past, ...own].map((e) => e.date).sort());
      expect(rounds.every((r) => r.groups.length === 1)).toBe(true);
      expect(rounds.map((r) => seatsIn(elections.ringsOf(r)[0]))).toEqual([
        ...past.map((r) => r.total),
        ...own.map((e) => elections.electionView(chamber, e).total.total),
      ]);
    }
  });

  it("通常選挙：前の回のある回だけを並べ、外側にその回、内側に前の回の当選者を置く", () => {
    const chambers = data.chambers.filter((c) =>
      elections.electionsOf(c).some((e) => e.kind === "regular"),
    );
    expect(chambers.length).toBeGreaterThan(0);
    for (const chamber of chambers) {
      const own = elections.electionsOf(chamber);
      const totals = own.map((e) => elections.electionView(chamber, e).total.total);
      const rounds = elections.timelineRounds(chamber);
      expect(rounds.map((r) => r.date)).toEqual(own.slice(1).map((e) => e.date));
      for (const [i, r] of rounds.entries()) {
        expect(r.groups.map((g) => g.date)).toEqual([own[i + 1]?.date, own[i]?.date]);
        const [outer, inner] = elections.ringsOf(r);
        expect([seatsIn(outer), seatsIn(inner)]).toEqual([totals[i + 1], totals[i]]);
        expect(r.total).toBe((totals[i] ?? 0) + (totals[i + 1] ?? 0));
        // となりの回では、外側の輪の人がそのまま内側の輪になる（切り替えたときに席を動かす前提）
        const next = rounds[i + 1];
        if (next) expect(elections.ringsOf(next)[1]).toEqual(outer);
      }
    }
  });

  it("前の回と組にするのは、回次が1つ違いのときだけ。間が抜けた回と、回次の分からない名前は組にしない", () => {
    const names = [
      "第1回の選挙",
      "第2回の選挙",
      "第4回の選挙",
      "第5回の選挙",
      "選挙",
      "第1回の選挙",
    ];
    const pairs = elections.halfPairs(names.map((name) => ({ name })));
    expect(pairs.map(([now, before]) => [now.name, before.name])).toEqual([
      ["第2回の選挙", "第1回の選挙"],
      ["第5回の選挙", "第4回の選挙"],
    ]);
  });

  it("席を動かすのは、古い回の外側の輪が、そのまま新しい回の内側の輪になるときだけ", () => {
    const a: SeatBlock[] = [
      [3, "c1"],
      [2, "c2"],
    ];
    const b: SeatBlock[] = [
      [3, "c1"],
      [1, "c2"],
    ];
    expect(carriesOver([a, b], [b, a])).toBe(true);
    expect(carriesOver([a, b], [a, b])).toBe(false);
    expect(carriesOver([a], [b])).toBe(false);
    // 人数が同じでも、色か党派の数が違えば動かさない
    expect(
      carriesOver(
        [a, b],
        [
          b,
          [
            [3, "c1"],
            [2, "c3"],
          ],
        ],
      ),
    ).toBe(false);
    expect(carriesOver([a, b], [b, [...a, [1, "c3"]]])).toBe(false);
  });

  it("2つの輪の席は、外側・内側の順に並び、党派の番号は外側から続く。どの席も図に収まる", () => {
    const seats = ringSeats([
      [
        [80, "c1"],
        [44, "c2"],
      ],
      [
        [100, "c1"],
        [24, "neutral"],
      ],
    ]);
    expect(seats).toHaveLength(248);
    const far = seats.map((s) => Math.hypot(Number(s.x) - VIEW.cx, Number(s.y) - VIEW.cy));
    expect(Math.min(...far.slice(0, 124))).toBeGreaterThan(Math.max(...far.slice(124)));
    expect([0, 80, 124, 224].map((i) => seats[i]?.block)).toEqual([0, 1, 2, 3]);
    expect([79, 123, 223, 247].map((i) => seats[i]?.block)).toEqual([0, 1, 2, 3]);
    for (const s of seats) {
      expect(Number(s.x) - Number(s.r)).toBeGreaterThanOrEqual(0);
      expect(Number(s.x) + Number(s.r)).toBeLessThanOrEqual(VIEW.width);
      expect(Number(s.y) + Number(s.r)).toBeLessThanOrEqual(VIEW.height);
    }
  });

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

  it("同じ灰色の党派がいくつあっても、席がどの党派のものかを区別する（名前を押して確かめるため）", () => {
    const seats = electionSeats([
      [3, "c1"],
      [2, "neutral"],
      [1, "neutral"],
    ]);
    expect(seats.map((s) => s.block)).toEqual([0, 0, 0, 1, 1, 2]);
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
