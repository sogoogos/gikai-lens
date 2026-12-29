/** 女性のレンズ（決定事項60）：サンプルデータは、C党だけ、確かめられた人数が公表数とそろわない */
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
const { buildChamberView, lensesFor, noSeatReason } = await import("../src/lib/chamber-view.ts");
const { ds, factionOf } = await import("../src/lib/data.ts");

describe.each(ds.chambers.map((c) => [c.name, c] as const))("女性のレンズ（%s）", (_, chamber) => {
  const lens = lensesFor(chamber).find((l) => l.predicate === "female");
  if (!lens) throw new Error("レンズがない");
  const view = buildChamberView(chamber, lens);
  const factionId = (s: (typeof view.seats)[number]) =>
    s.member ? factionOf(s.member.membership)?.id : undefined;

  it("人数は、会派別の公表数の合計を使う", () => {
    const sum = view.factions.reduce((n, f) => n + (f.faction.womenCount?.value ?? 0), 0);
    expect(view.tally.matched).toBe(sum);
    expect(view.tally.known).toBe(view.memberCount);
    expect(view.positiveOnly).toBe(false);
    expect(view.official?.registered).toBe(true);
  });

  it("人数がそろわない会派は、確かめた議員がいても、席の強調にも一覧にも出さない", () => {
    const only = view.official?.countOnly.map((f) => f.id) ?? [];
    expect(only).toHaveLength(1);
    const seats = view.seats.filter((s) => only.includes(factionId(s) ?? ""));
    expect(seats.some((s) => s.member?.person.gender.value === "female")).toBe(true);
    expect(seats.every((s) => s.result === null)).toBe(true);
    expect(view.matched.some((m) => only.includes(factionOf(m)?.id ?? ""))).toBe(false);
  });

  it("そろった会派は、確かめた議員の席だけを強調し、その数は公表数と同じ", () => {
    for (const f of view.official?.shown ?? []) {
      const on = view.seats.filter((s) => factionId(s) === f.id && s.result === true);
      expect(on.length).toBe(f.womenCount?.value);
      expect(on.every((s) => s.member?.person.gender.value === "female")).toBe(true);
    }
    expect(view.matched.length).toBe(view.seats.filter((s) => s.result === true).length);
  });
});

it("性別に「男性」と書いた議員はいない", () => {
  expect(ds.people.filter((p) => p.gender.value === "male")).toEqual([]);
});

it("どの会派もそろっていないときのわけは、登録が1人でもあるかで書き分ける", () => {
  const base = { sourceIds: [], note: null, shown: [], countOnly: [] };
  expect(noSeatReason({ ...base, registered: false })).toContain("議員ごとの資料がない");
  expect(noSeatReason({ ...base, registered: true })).toContain("そろった会派がない");
});
