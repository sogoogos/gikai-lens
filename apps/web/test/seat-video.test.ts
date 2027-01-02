/** 議席の移り変わりの動画（決定事項92）の動きの計算 */
import { describe, expect, it } from "vitest";
import {
  FPS,
  frameCount,
  type Link,
  labelAt,
  linkSeats,
  momentAt,
  type Seat,
  seatAt,
} from "../scripts/seat-video/motion.ts";
import { electionSeats, type SeatBlock } from "../src/lib/election-seats.ts";

const seats = (...blocks: [party: string, n: number, color: SeatBlock[1]][]): Seat[] =>
  electionSeats(blocks.map(([, n, color]) => [n, color] as SeatBlock)).map((s) => ({
    x: Number(s.x),
    y: Number(s.y),
    r: Number(s.r),
    color: s.color,
    party: blocks[s.block]?.[0] ?? "",
  }));
const before = seats(["甲党", 275, "c1"], ["乙党", 136, "c2"], ["丙党", 101, "c3"]);
const after = seats(
  ["乙党", 308, "c2"],
  ["甲党", 119, "c1"],
  ["丁党", 52, "c4"],
  ["戊党", 1, "c5"],
);
const links = linkSeats(before, after);
const shown = (list: readonly Link[], k: number) => list.flatMap((l) => seatAt(l, k) ?? []);
const places = (xs: readonly { x: number; y: number; r: number; color: string }[]) =>
  xs.map((s) => [s.x, s.y, s.r].map((v) => v.toFixed(1)).join() + s.color).sort();

describe("席の結び方", () => {
  it("前の回と次の回の席を、どれもちょうど1回ずつ使う", () => {
    const from = links.flatMap(([a]) => a ?? []);
    const to = links.flatMap(([, b]) => b ?? []);
    expect([from.length, new Set(from).size]).toEqual([before.length, before.length]);
    expect([to.length, new Set(to).size]).toEqual([after.length, after.length]);
  });
  it("ほかの党派の席とは結ばない", () => {
    for (const [a, b] of links) if (a && b) expect(a.party).toBe(b.party);
  });
  it("続いている党派は、少ないほうの人数だけ動き、残りは消えるか現れる", () => {
    const moved = (party: string) => links.filter(([a, b]) => a?.party === party && b).length;
    expect(["甲党", "乙党", "丙党"].map(moved)).toEqual([119, 136, 0]);
  });
});

describe("列をまたぐ結び方", () => {
  it("同じ列で余った席は、別の列で余った同じ党派の席と結ぶ（消したり現したりしない）", () => {
    // 内側と外側の2列。前の回は内側に多く、次の回は外側に多い
    const at = (radius: number, x: number): Seat => ({
      x: 500 + x,
      y: 500 - Math.sqrt(radius ** 2 - x ** 2),
      r: 10,
      color: "c1",
      party: "甲党",
    });
    const inner = [-60, -20, 20, 60].map((x) => at(200, x));
    const outer = [-60, -20, 20, 60].map((x) => at(300, x));
    const moved = linkSeats([...inner, ...outer.slice(0, 1)], [...inner.slice(0, 1), ...outer]);
    expect(moved).toHaveLength(5);
    expect(moved.every(([a, b]) => a && b)).toBe(true);
  });
});

describe("席の動き", () => {
  it("始まりは前の回、終わりは次の回の議席図と、位置・大きさ・色が同じ", () => {
    expect(places(shown(links, 0))).toEqual(places(before));
    expect(places(shown(links, 1))).toEqual(places(after));
  });
  it("どの席も、1コマで動くのは移る道のりの4%まで（急に動かない）", () => {
    const frames = 1.75 * FPS;
    for (const link of links.filter(([a, b]) => a && b)) {
      const steps = Array.from({ length: Math.ceil(frames) }, (_, i) => {
        const [a, b] = [seatAt(link, i / frames), seatAt(link, (i + 1) / frames)];
        return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
      });
      const way = steps.reduce((sum, v) => sum + v, 0);
      if (way > 1) expect(Math.max(...steps) / way).toBeLessThan(0.04);
    }
  });
});

describe("時間の割り当て", () => {
  const rounds = 13;
  const moments = Array.from({ length: frameCount(rounds) }, (_, i) => momentAt(i, rounds));
  it("13回で30秒以内。はじめは最初の回、おわりは最後の回で止まっている", () => {
    expect(frameCount(rounds) / FPS).toBeLessThan(30);
    expect(moments[0]).toEqual({ round: 0, k: 1, key: "stop0" });
    expect(moments.at(-1)).toEqual({ round: 12, k: 1, key: "stop12" });
  });
  const seconds = (test: (m: (typeof moments)[number]) => boolean) =>
    moments.filter(test).length / FPS;
  it("はじめは1.2秒、途中の回は約0.45秒、おわりは2.5秒、止まる", () => {
    expect(seconds((m) => m.key === "stop0")).toBeCloseTo(1.2, 1);
    for (let i = 1; i < rounds - 1; i++) {
      const stop = seconds((m) => m.key === `stop${i}`);
      expect(stop).toBeGreaterThan(0.4);
      expect(stop).toBeLessThan(0.5);
    }
    expect(seconds((m) => m.key === `stop${rounds - 1}`)).toBeCloseTo(2.5, 1);
  });
  it("回と回のあいだは、約1.75秒かけて、少しずつ進む", () => {
    for (let i = 1; i < rounds; i++) {
      const moving = moments.filter((m) => m.round === i && m.k < 1);
      expect(moving.length / FPS).toBeGreaterThan(1.7);
      expect(moving.length / FPS).toBeLessThan(1.8);
      const ks = moving.map((m) => m.k);
      expect(ks).toEqual([...ks].sort((a, b) => a - b));
      expect(new Set(moving.map((m) => m.key)).size).toBe(moving.length);
    }
  });
  it("止まっているあいだは、その回の年と人数をはっきり出す", () => {
    for (const m of moments.filter((x) => x.k === 1))
      expect(labelAt(m)).toEqual({ round: m.round, opacity: 1 });
  });
  it("年と人数は、古い回から新しい回へ1つずつ進む", () => {
    const shownRounds = moments.map((m) => labelAt(m).round);
    expect(shownRounds).toEqual([...shownRounds].sort((a, b) => a - b));
    expect(new Set(shownRounds).size).toBe(rounds);
  });
});
