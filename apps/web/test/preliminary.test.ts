import { describe, expect, it } from "vitest";
import {
  preliminaryLabel,
  preliminaryNote,
  preliminaryNoteByRound,
} from "../src/lib/preliminary.ts";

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

  it("回ごとの資料から決める：全部が速報なら回の名前は書かず、確定した回が混ざれば速報の回だけを書く", () => {
    const row = (round: string, source: typeof prelim) => ({ round, source });
    expect(preliminaryNoteByRound("得票数", [row("第50回", prelim), row("第51回", prelim)])).toBe(
      "得票数は、総務省の速報結果によります。確定した結果と違うことがあります。",
    );
    expect(
      preliminaryNoteByRound("得票数", [
        row("第49回", final),
        row("第51回", prelim),
        row("第51回", prelim),
      ]),
    ).toBe("第51回の得票数は、総務省の速報結果によります。確定した結果と違うことがあります。");
    expect(preliminaryNoteByRound("得票数", [row("第49回", final)])).toBeNull();
    expect(preliminaryNoteByRound("得票数", [])).toBeNull();
  });

  it("畳んだ注の押す所には、一部の回だけなら、全部が速報のように書かない", () => {
    const row = (round: string, source: typeof prelim) => ({ round, source });
    const all = preliminaryNoteByRound("当選者数", [row("第51回", prelim)]) as string;
    const some = preliminaryNoteByRound("当選者数", [
      row("第49回", final),
      row("第51回", prelim),
    ]) as string;
    expect(preliminaryLabel("当選者数", all)).toBe("当選者数は速報結果");
    expect(preliminaryLabel("当選者数", all, "人数")).toBe("人数は速報結果");
    expect(preliminaryLabel("当選者数", some, "人数")).toBe("一部の回は速報結果");
  });
});
