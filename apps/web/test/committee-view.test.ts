/** 委員会の委員と会派ごとの人数（ページと共有用の画像で使う）。サンプルデータ（架空）で確かめる */
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

let data: typeof import("../src/lib/data.ts");
let view: typeof import("../src/lib/committee-view.ts");
let chamberView: typeof import("../src/lib/chamber-view.ts");

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  data = await import("../src/lib/data.ts");
  view = await import("../src/lib/committee-view.ts");
  chamberView = await import("../src/lib/chamber-view.ts");
});

describe("委員会の会派ごとの人数", () => {
  it("どの委員会でも、会派ごとの人数の合計が委員の数と同じ", () => {
    const withMembers = data.ds.committees.filter((c) => view.committeeRoles(c).length > 0);
    expect(withMembers.length).toBeGreaterThan(0);
    for (const c of withMembers) {
      const sum = view.committeeFactions(c).reduce((a, r) => a + r.count, 0);
      expect(sum, c.id).toBe(view.committeeRoles(c).length);
    }
  });

  it("並びは、委員会の中の人数の順ではなく、議席図の会派の順", () => {
    for (const chamber of data.chambers.filter(data.hasMemberData)) {
      const all = chamberView.lensesFor(chamber).find((l) => l.predicate === "all");
      if (!all) throw new Error("「すべて」レンズがない");
      const order = chamberView.buildChamberView(chamber, all).factions.map((f) => f.faction.id);
      for (const c of data.ds.committees.filter((x) => x.chamberId === chamber.id)) {
        const ids = view.committeeFactions(c).flatMap((r) => (r.faction ? [r.faction.id] : []));
        expect(ids, c.id).toEqual(order.filter((id) => ids.includes(id)));
      }
    }
  });

  it("委員のいない会派と、人数が0の行は出さない", () => {
    for (const c of data.ds.committees) {
      expect(view.committeeFactions(c).every((r) => r.count > 0)).toBe(true);
    }
  });
});

describe("画像に書く委員会の名前の行", () => {
  it("長い名前は「特別委員会」「調査会」の前で分ける", () => {
    expect(view.committeeNameLines("架空の問題に関する特別委員会")).toEqual([
      "架空の問題に関する",
      "特別委員会",
    ]);
    expect(view.committeeNameLines("架空の生活に関する調査会")).toEqual([
      "架空の生活に関する",
      "調査会",
    ]);
  });

  it("短い名前は分けない", () => {
    expect(view.committeeNameLines("予算委員会")).toEqual(["予算委員会"]);
    expect(view.committeeNameLines("架空対策特別委員会")).toEqual(["架空対策特別委員会"]);
  });
});
