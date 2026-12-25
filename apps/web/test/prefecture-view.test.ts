/** 都道府県のページの共有用の画像に書くもの。サンプルデータ（架空）で確かめる */
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

let data: typeof import("../src/lib/data.ts");
let view: typeof import("../src/lib/prefecture-view.ts");

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  data = await import("../src/lib/data.ts");
  view = await import("../src/lib/prefecture-view.ts");
});

describe("都道府県の共有用の画像", () => {
  it("小選挙区の数を全部足すと、いまの小選挙区の数になる", () => {
    const counted = data.ds.prefectures
      .flatMap((p) => view.prefectureImageLines(p))
      .reduce((a, l) => a + Number(/小選挙区（全(\d+)区）/.exec(l)?.[1] ?? 0), 0);
    expect(counted).toBe(data.currentDistricts.filter((d) => d.kind === "single-member").length);
  });

  it("どの都道府県にも、衆議院と参議院の行がある", () => {
    for (const p of data.ds.prefectures) {
      const lines = view.prefectureImageLines(p);
      expect(
        lines.map((l) => l.split("：")[0]),
        p.name,
      ).toEqual(["衆議院", "参議院"]);
    }
  });

  it("議員の氏名を書かない", () => {
    const names = data.ds.people.map((p) => p.name.value).filter((n) => n !== null);
    const text = data.ds.prefectures.flatMap((p) => view.prefectureImageLines(p)).join();
    expect(names.some((n) => `${text}${view.prefectureContents()}`.includes(n))).toBe(false);
  });
});
