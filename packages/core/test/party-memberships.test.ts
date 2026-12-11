import type { PartyMembership } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { currentPartyMemberships, partyMembershipsOn } from "../src/dataset-helpers.ts";

const pm = (partyId: string, from: string, to: string | null): PartyMembership => ({
  personId: "m1",
  partyId,
  from,
  to,
  sourceId: "src-a",
});

describe("政党への所属の決め方（決定事項33）", () => {
  it("在職中の議員のいまの所属は、終わりの日がない記録（基準日より後に確かめた記録も含む）", () => {
    const xs = [
      pm("party-a", "2026-01-01", "2026-12-01"),
      pm("party-b", "2026-12-02", null),
      { ...pm("party-c", "2026-01-01", null), personId: "m2" },
    ];
    expect(currentPartyMemberships(xs, "m1").map((x) => x.partyId)).toEqual(["party-b"]);
  });

  it("終わりの日は、その日に載っていないのを確かめた日なので、その日の所属に含めない", () => {
    const xs = [pm("party-a", "2026-01-01", "2026-12-01"), pm("party-b", "2026-12-01", null)];
    expect(partyMembershipsOn(xs, "m1", "2026-11-30").map((x) => x.partyId)).toEqual(["party-a"]);
    expect(partyMembershipsOn(xs, "m1", "2026-12-01").map((x) => x.partyId)).toEqual(["party-b"]);
    expect(partyMembershipsOn(xs, "m1", "2025-12-31")).toEqual([]);
  });
});
