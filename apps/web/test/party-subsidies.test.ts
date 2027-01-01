import { beforeAll, describe, expect, it } from "vitest";
import { SUBSIDY_LABEL } from "../src/lib/subsidy-labels.ts";

const DATA_DIR = new URL("../../../data/sample", import.meta.url).pathname;
let lib: typeof import("../src/lib/party-subsidies.ts");
let data: typeof import("../src/lib/data.ts");

beforeAll(async () => {
  process.env.GIKAI_DATA_DIR_ABS = DATA_DIR;
  lib = await import("../src/lib/party-subsidies.ts");
  data = await import("../src/lib/data.ts");
});

describe("政党交付金の表示（決定事項75）", () => {
  it("千円単位の金額を、1万円未満を四捨五入して書く。1万円に満たない額は千円のまま", () => {
    expect(lib.formatThousands(13_162_429)).toBe("131億6,243万円");
    expect(lib.formatThousands(1_005)).toBe("101万円");
    expect(lib.formatThousands(10)).toBe("1万円");
    expect(lib.formatThousands(7)).toBe("7,000円");
    expect(lib.formatThousands(0)).toBe("0円");
    expect(lib.formatThousands(null)).toBe("不明");
  });

  it("一覧は、いまの政党の五十音順（政党の一覧の順）で、金額の順ではない。資料の党を1つも落とさない", () => {
    const { current, others } = lib.subsidyList();
    const order = data.ds.parties.map((p) => p.id);
    const at = current.map((x) => order.indexOf(x.party?.id ?? ""));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(current.length + others.length).toBe(data.ds.partySubsidies?.parties.length);
    expect(others.map((x) => x.row.name)).toEqual(["L党", "M党"]);
    expect(lib.partiesWithoutSubsidy().length).toBe(data.ds.parties.length - current.length);
  });

  it("使い道は資料の項目の順で、支出のない項目は出さない。割合を足すと100%になる", () => {
    for (const { row } of lib.subsidyList().current) {
      const items = lib.subsidyItemRows(row);
      expect(items.some((x) => x.both === 0)).toBe(false);
      const labels = Object.values(SUBSIDY_LABEL);
      const at = items.map((x) => labels.indexOf(x.label));
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(items.reduce((n, x) => n + (x.share ?? 0), 0)).toBeCloseTo(100, 5);
    }
  });

  it("政党のページと、政党交付金のページのURLが重ならない", () => {
    expect(data.ds.parties.some((p) => p.slug === "subsidies")).toBe(false);
  });
});
