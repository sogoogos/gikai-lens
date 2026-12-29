import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ColorToken } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";

describe("新しい会派に割り当てる色", () => {
  it("両院とも、無所属の灰色を除くすべての色を使える（色を足したときの書き忘れを防ぐ）", () => {
    const all = ColorToken.options.filter((t) => t !== "neutral");
    for (const house of ["shugiin", "sangiin"]) {
      const text = readFileSync(
        join(import.meta.dirname, `../src/normalize/${house}-members.ts`),
        "utf8",
      );
      const list = /const PALETTE: ColorToken\[\] = \[([^\]]*)\]/.exec(text)?.[1] ?? "";
      expect(
        [...list.matchAll(/"(\w+)"/g)].map((m) => m[1]),
        house,
      ).toEqual(all);
    }
  });
});
