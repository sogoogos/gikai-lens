/** 議席図の前後の並び（決定事項89）：会派の中では、当選回数の多い議員ほど後ろ（外側）の行 */
import { fileURLToPath } from "node:url";
import { layoutHemicycle } from "@gikai-lens/core";
import { describe, expect, it, vi } from "vitest";

vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
const { buildChamberView, lensesFor } = await import("../src/lib/chamber-view.ts");
const { ds, factionOf } = await import("../src/lib/data.ts");

describe.each(ds.chambers.map((c) => [c.name, c] as const))("議席図の並び（%s）", (_, chamber) => {
  const lenses = lensesFor(chamber);
  const view = buildChamberView(chamber, lenses[0] as (typeof lenses)[number]);
  const rowOf = new Map(layoutHemicycle(view.seats.length).seats.map((s) => [s.index, s.row]));
  const seated = view.seats.flatMap((s) =>
    s.member
      ? [
          {
            id: s.member.membership.id,
            faction: factionOf(s.member.membership)?.id,
            row: rowOf.get(s.index) as number,
            wins: s.member.membership.timesElected.value ?? 0,
          },
        ]
      : [],
  );

  it("現職の全員が、1人1席で座る", () => {
    expect(new Set(seated.map((s) => s.id)).size).toBe(view.memberCount);
    expect(seated).toHaveLength(view.memberCount);
  });

  it("どの会派も、後ろの行の議員の当選回数は、前の行の議員より少なくない", () => {
    for (const { faction } of view.factions) {
      const rows = seated
        .filter((s) => s.faction === faction.id)
        .sort((a, b) => a.row - b.row || a.wins - b.wins);
      for (const [i, s] of rows.entries())
        if (i > 0) expect(s.wins).toBeGreaterThanOrEqual(rows[i - 1]?.wins ?? 0);
    }
  });

  it("当選回数が同じ議員は、五十音順に前の行から、行の中は左から座る", () => {
    const kana = new Map(ds.people.map((p) => [p.id, p.nameKana.value ?? ""]));
    const order = view.seats
      .flatMap((s) => (s.member ? [{ index: s.index, x: s.x, ...s.member }] : []))
      .map((s) => ({
        key: `${factionOf(s.membership)?.id}/${s.membership.timesElected.value}`,
        row: rowOf.get(s.index) as number,
        x: s.x,
        kana: kana.get(s.person.id) as string,
      }))
      .sort((a, b) => a.key.localeCompare(b.key) || a.row - b.row || a.x - b.x);
    let pairs = 0;
    for (const [i, s] of order.entries()) {
      const before = order[i - 1];
      if (before?.key !== s.key) continue;
      pairs++;
      expect(before.kana.localeCompare(s.kana, "ja")).toBeLessThanOrEqual(0);
    }
    expect(pairs).toBeGreaterThan(0);
  });

  it("レンズを替えても、座る席は変わらない", () => {
    for (const lens of lenses.slice(1))
      expect(buildChamberView(chamber, lens).seats.map((s) => s.member?.membership.id)).toEqual(
        view.seats.map((s) => s.member?.membership.id),
      );
  });
});
