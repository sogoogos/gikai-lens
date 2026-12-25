/** 政党・会派のページと共有用の画像に書く人数。サンプルデータ（架空）で確かめる */
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

let data: typeof import("../src/lib/data.ts");
let view: typeof import("../src/lib/group-view.ts");

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  data = await import("../src/lib/data.ts");
  view = await import("../src/lib/group-view.ts");
});

describe("政党・会派の人数", () => {
  it("院の会派の人数を全部足すと、会派のデータがある議員の数になる", () => {
    for (const chamber of data.chambers) {
      const sum = data.ds.factions
        .filter((f) => f.chamberId === chamber.id)
        .reduce((a, f) => a + view.factionMembers(f).length, 0);
      expect(sum, chamber.name).toBe(
        data.currentMembers(chamber).filter((m) => data.factionOf(m)).length,
      );
    }
  });

  it("政党の行の院ごとの人数を足すと、国会議員の数になる", () => {
    for (const party of data.ds.parties) {
      const line = view.partyCountLine(party);
      const [total, ...each] = [...line.matchAll(/\d+/g)].map((m) => Number(m[0]));
      expect(line, party.name).toMatch(/^国会議員 \d+人/);
      expect(
        each.reduce((a, b) => a + b, 0),
        party.name,
      ).toBe(total);
    }
  });

  it("一覧の取得日は、数えた議員が載っている一覧の日のどれか", () => {
    for (const party of data.ds.parties) {
      const dates = data.ds.partyMemberships
        .filter((m) => m.partyId === party.id)
        .map((m) => data.resolveSource(m.sourceId).retrievedAt);
      const all = [
        ...dates,
        ...party.memberListSourceIds.map((id) => data.resolveSource(id).retrievedAt),
      ];
      expect(all, party.name).toContain(view.partyListDate(party));
    }
  });

  it("なくなった会派には画像を作らない", () => {
    const faction = data.ds.factions[0];
    if (!faction) throw new Error("会派がない");
    expect(view.factionHasImage({ ...faction, validTo: null })).toBe(true);
    expect(view.factionHasImage({ ...faction, validTo: "2025-01-01" })).toBe(false);
  });
});
