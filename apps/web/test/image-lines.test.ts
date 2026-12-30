/** 共有画像の長い行と名前の分け方 */
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

let wrapImageLine: typeof import("../src/lib/image-lines.ts").wrapImageLine;
let wrapImageName: typeof import("../src/lib/image-lines.ts").wrapImageName;

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  ({ wrapImageLine, wrapImageName } = await import("../src/lib/image-lines.ts"));
});

describe("共有画像の行の分け方", () => {
  it("収まる行は分けない。長い行は（ ）の前か「・」で分け、言葉を落とさない", () => {
    expect(wrapImageLine("会派・選挙区・当選回数", 15)).toEqual(["会派・選挙区・当選回数"]);
    expect(wrapImageLine("国会議員 55人（衆議院36・参議院19）", 15)).toEqual([
      "国会議員 55人",
      "衆議院36・参議院19",
    ]);
    expect(wrapImageLine("小選挙区・比例代表ブロック・参議院の選挙区", 15)).toEqual([
      "小選挙区・比例代表ブロック",
      "参議院の選挙区",
    ]);
  });

  it("長い会派の名前は「・」のあとで分け、つなげるともとの名前になる", () => {
    expect(wrapImageName("架空民主党・無所属の会", 9)).toEqual(["架空民主党・", "無所属の会"]);
    expect(wrapImageName("架空の会・無所属", 9)).toEqual(["架空の会・無所属"]);
    expect(wrapImageName("架空のとても長い名前の会", 9)).toEqual(["架空のとても長い名前の会"]);
  });
});
