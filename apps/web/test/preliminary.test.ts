import { describe, expect, it } from "vitest";
import { preliminaryNote } from "../src/lib/preliminary.ts";

describe("選挙の結果が速報結果によることの注記（#106）", () => {
  const prelim = { title: "第51回衆議院議員総選挙 速報結果：党派別得票数", publisher: "総務省" };
  const final = { title: "第49回衆議院議員総選挙 結果調", publisher: "総務省" };

  it("出典の題名に「速報」があれば書き、確定した資料だけなら書かない", () => {
    expect(preliminaryNote("得票数", [prelim])).toBe(
      "得票数は、総務省の速報結果によります。確定した結果と違うことがあります。",
    );
    expect(preliminaryNote("得票数", [final])).toBeNull();
    expect(preliminaryNote("得票数", [])).toBeNull();
  });

  it("一部の回だけが速報なら、その回の名前を書く", () => {
    expect(preliminaryNote("当選者数", [final, prelim], ["第50回", "第51回"])).toBe(
      "第50回・第51回の当選者数は、総務省の速報結果によります。確定した結果と違うことがあります。",
    );
  });
});
