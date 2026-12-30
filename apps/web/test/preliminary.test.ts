import { describe, expect, it } from "vitest";
import {
  isDisputed,
  preliminaryLabel,
  preliminaryNote,
  preliminaryNoteByRound,
  preliminaryShort,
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

  it("確定した結果と照らし合わせた回は、そのことを書く。まだの回が混ざれば、その回の名前を書く", () => {
    const s = (title: string) => ({
      title: `${title} 速報結果：党派別得票数`,
      publisher: "総務省",
    });
    const s49 = s("第49回衆議院議員総選挙");
    const c26 = s("第26回参議院議員通常選挙");
    const c27 = s("第27回参議院議員通常選挙");
    const checked = preliminaryNote("得票数", [s49]) as string;
    expect(checked).toBe(
      "得票数は、総務省の速報結果によります。確定した結果と照らし合わせ、大きな違いがないことを確かめています。",
    );
    expect(preliminaryNote("当選者数", [s49])).toContain("同じであることを確かめています。");
    expect(preliminaryShort("得票数", checked)).toBe("得票数は速報結果（照合済み）");
    const some = preliminaryNote("得票数", [s49, prelim]) as string;
    expect(some).toContain("（第51回は、確定した結果がまだないので、違うことがあります）。");
    expect(preliminaryShort("得票数", some)).toBe("得票数は速報結果");
    // 院によって回の数字が違うので、院を取り違えない（第26回は参議院だけ）
    expect(preliminaryNote("得票数", [s("第26回衆議院議員総選挙")])).toContain(
      "違うことがあります",
    );
    expect(preliminaryNote("得票数", [c26, c27, prelim])).toContain(
      "（第27回参議院議員通常選挙・第51回衆議院議員総選挙は、",
    );
    // 題名から回が分からない出典は、題名のまま書く
    expect(preliminaryNote("得票数", [s49, { ...prelim, title: "ある選挙の速報" }])).toContain(
      "（ある選挙の速報は、",
    );
    // 結果調の中で数が食い違う区だけは、照らし合わせたと書かない
    expect(isDisputed({ electionId: "election-sangiin-26", districtId: "sangiin-03" })).toBe(true);
    expect(isDisputed({ electionId: "election-sangiin-25", districtId: "sangiin-03" })).toBe(false);
    expect(preliminaryNote("得票数", [c26], [], true)).not.toContain("照らし合わせ");
    // だれが当選したかは照らし合わせていない
    expect(preliminaryNote("当選人", [s49])).toBe(
      "当選人は、総務省の速報結果によります。確定した結果と違うことがあります。",
    );
    expect(preliminaryNote("得票数と当落", [s49])).not.toContain("照らし合わせ");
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
