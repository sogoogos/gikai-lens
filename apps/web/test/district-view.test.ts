/** 選挙区の共有用の画像に書くもの。サンプルデータ（架空）で確かめる */
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

let data: typeof import("../src/lib/data.ts");
let view: typeof import("../src/lib/district-view.ts");
let committee: typeof import("../src/lib/committee-view.ts");

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  data = await import("../src/lib/data.ts");
  view = await import("../src/lib/district-view.ts");
  committee = await import("../src/lib/committee-view.ts");
});

describe("名前の並びを行に分ける", () => {
  const names = ["架空市", "見本町", "例示村", "仮名市"];

  it("収まれば全部を書き、名前の途中では切らない", () => {
    expect(view.nameLines(names, 20, 2, "市区町村")).toEqual(["架空市・見本町・例示村・仮名市"]);
    expect(view.nameLines(names, 8, 2, "市区町村")).toEqual(["架空市・見本町", "例示村・仮名市"]);
  });

  it("収まらなければ、残りの数を書く。書いた名前と残りを足すと全部の数になる", () => {
    const lines = view.nameLines([...names, "試作町", "想定市", "仮想村"], 12, 2, "市区町村");
    expect(lines).toEqual(["架空市・見本町・例示村", "仮名市 ほか3市区町村"]);
    for (const l of lines) expect(committee.textUnits(l)).toBeLessThanOrEqual(12);
  });

  it("1つも書けないほど狭ければ、数だけを書く", () => {
    expect(view.nameLines(names, 5, 1, "市区町村")).toEqual(["4市区町村"]);
  });
});

describe("選挙区の共有用の画像", () => {
  const shown = () => data.ds.districts.filter(view.districtHasImage);

  it("廃止された区には作らない", () => {
    expect(data.ds.districts.some((d) => d.abolished)).toBe(true);
    expect(shown().some((d) => d.abolished)).toBe(false);
  });

  it("区域は2行までで、幅に収まる", () => {
    for (const d of shown()) {
      const lines = view.districtAreaLines(d, 27);
      expect(lines.length, d.name).toBeLessThanOrEqual(2);
      for (const l of lines) expect(committee.textUnits(l), d.name).toBeLessThanOrEqual(27);
    }
  });

  it("載せているものの説明に、議員の氏名を書かない", () => {
    const names = data.ds.people.map((p) => p.name.value).filter((n) => n !== null);
    for (const d of shown()) {
      const text = `${view.districtAreaLines(d, 27).join("")}${view.districtContents(d)}`;
      expect(
        names.some((n) => text.includes(n)),
        d.name,
      ).toBe(false);
    }
  });

  it("解散していなければ、解散したときの議員と書かない", () => {
    for (const d of shown().filter(
      (d) => !data.dissolutionOf(data.get(data.chamberById, d.chamberId)),
    ))
      expect(view.districtContents(d) ?? "").not.toContain("解散");
  });
});
