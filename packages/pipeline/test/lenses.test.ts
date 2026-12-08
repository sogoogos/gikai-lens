import { checkIntegrity } from "@gikai-lens/core";
import { Lens } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { kokkaiLenses, PENDING_LENSES } from "../src/normalize/lenses.ts";
import { generateSampleDataset, SAMPLE_DATE } from "../src/sample/generate.ts";

describe("議場レンズの準備中（決定事項28）", () => {
  const chamberIds = ["kokkai-shugiin", "kokkai-sangiin"];

  it("準備中の理由は、指定したレンズにだけ付く", () => {
    const lenses = kokkaiLenses(chamberIds, { hereditary: "調べている途中です。" });
    for (const l of lenses) expect(Lens.safeParse(l).success).toBe(true);
    expect(lenses.filter((l) => l.pending).map((l) => l.predicate)).toEqual(["hereditary"]);
    expect(lenses.find((l) => l.predicate === "hereditary")?.pending).toBe("調べている途中です。");
  });

  it("指定がなければ準備中のレンズはない（サンプルデータ）", () => {
    expect(kokkaiLenses(chamberIds).some((l) => "pending" in l)).toBe(false);
    expect(generateSampleDataset().lenses.some((l) => l.pending)).toBe(false);
  });

  it("実データでは、世襲を調べ終えるまで準備中にする。「すべて」は準備中にしない", () => {
    expect(Object.keys(PENDING_LENSES)).toEqual(["hereditary"]);
    expect(PENDING_LENSES.all).toBeUndefined();
  });

  it("「すべて」のレンズを準備中にすると、参照整合性のエラーにする", () => {
    const ds = generateSampleDataset();
    const lenses = ds.lenses.map((l) => (l.predicate === "all" ? { ...l, pending: "準備中" } : l));
    expect(checkIntegrity({ ...ds, lenses }, SAMPLE_DATE).join("\n")).toContain(
      "「すべて」のレンズは準備中にできない",
    );
  });
});
