import type { Membership } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { affiliationDate, memberLabel, shownAffiliation } from "../src/lib/member-status.ts";

const src = { sourceId: "src-x" };
const membership = (to: string | null): Membership => ({
  id: "ms-x",
  personId: "m1",
  chamberId: "kokkai-shugiin",
  electionId: null,
  from: "2024-10-27",
  to,
  districtId: { value: null, ...src },
  electedVia: { value: null, ...src },
  timesElected: { value: 1, ...src },
  affiliations: [
    { value: { factionId: "f-a", from: "2024-10-27", to: "2025-03-31" }, ...src },
    { value: { factionId: "f-b", from: "2025-04-01", to }, ...src },
  ],
});

describe("議員ページの、在職中と元議員の書き分け", () => {
  it("在職中は基準日の所属、元議員は在職の最後の日の所属を示す", () => {
    expect(affiliationDate(membership(null), "2026-12-10")).toBe("2026-12-10");
    expect(shownAffiliation(membership(null), "2026-12-10")?.factionId).toBe("f-b");
    // 在職が基準日より前に終わった人：基準日の所属はないので、最後の日の所属
    expect(affiliationDate(membership("2026-06-30"), "2026-12-10")).toBe("2026-06-30");
    expect(shownAffiliation(membership("2026-06-30"), "2026-12-10")?.factionId).toBe("f-b");
    // 在職の終わりが基準日より後なら、基準日の所属
    expect(affiliationDate(membership("2027-06-30"), "2026-12-10")).toBe("2026-12-10");
  });

  it("在職が終わった議員は「元{院}議員」と書く", () => {
    expect(memberLabel("衆議院", true)).toBe("衆議院議員");
    expect(memberLabel("参議院", false)).toBe("元参議院議員");
  });

  it("院の解散中は、解散したときの議員を「前{院}議員」と書く。在職が終わった人は「元」のまま（決定事項47②）", () => {
    expect(memberLabel("衆議院", true, true)).toBe("前衆議院議員");
    expect(memberLabel("衆議院", false, true)).toBe("元衆議院議員");
    expect(memberLabel("衆議院", true, false)).toBe("衆議院議員");
  });
});
