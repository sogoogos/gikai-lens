/** 一覧などのページの共有用の画像。サンプルデータ（架空）で確かめる */
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

let data: typeof import("../src/lib/data.ts");
let images: typeof import("../src/lib/page-images.ts");

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  data = await import("../src/lib/data.ts");
  images = await import("../src/lib/page-images.ts");
});

describe("一覧などのページの共有用の画像", () => {
  it("ページの URL も画像のファイルも重ならない", () => {
    const { pageImages } = images;
    expect(new Set(pageImages.map((p) => p.path)).size).toBe(pageImages.length);
    expect(new Set(pageImages.map((p) => p.file)).size).toBe(pageImages.length);
  });

  it("どの選挙の回にも画像があり、区分ごとの人数を足すと当選者の数になる", () => {
    for (const e of data.ds.elections) {
      const p = images.pageImages.find((x) => x.name === e.name);
      expect(p, e.name).toBeDefined();
      const [total, ...kinds] = [...(p?.line ?? "").replaceAll(",", "").matchAll(/\d+/g)].map((m) =>
        Number(m[0]),
      );
      expect(
        kinds.reduce((a, b) => a + b, 0),
        e.name,
      ).toBe(total);
    }
  });

  it("委員会の一覧の種類ごとの数を足すと、院の委員会などの数になる", () => {
    for (const chamber of data.chambers) {
      const total = data.ds.committees.filter((c) => c.chamberId === chamber.id).length;
      const p = images.pageImages.find((x) => x.path === `${data.chamberBase(chamber)}committees/`);
      const counted = [...(p?.line ?? "").matchAll(/\d+/g)].reduce((a, m) => a + Number(m[0]), 0);
      expect(counted, chamber.name).toBe(total);
    }
  });

  it("月ごとの変更とデータの種類ごとのページは、親のページの画像を使う。ほかのページは決めない", () => {
    expect(images.pageImageFor("/changes/2026-12/")?.path).toBe("/changes/");
    expect(images.pageImageFor("/data/members/")?.path).toBe("/data/");
    expect(images.pageImageFor("/glossary/kaiha/")?.name).toBe("会派");
    expect(images.pageImageFor("/about/")?.art).toBe("chamber");
    expect(images.pageImageFor("/about/report/")?.art).toBe("report");
    expect(images.pageImageFor("/about/operator/")).toBeNull();
    expect(images.pageImageFor("/kokkai/organization/")?.name).toBe("組織図");
    expect(images.pageImageFor("/kokkai/population/")?.name).toBe("国会議員と人口");
    expect(images.pageImageFor("/kokkai/same-age/")?.art).toBe("births");
    expect(images.pageImageFor("/")).toBeNull();
  });

  it("選挙の名前は、回と選挙の名前の2行に分ける。つなげると元の名前になる", () => {
    expect(images.splitElectionName("第45回衆議院議員総選挙")).toEqual([
      "第45回",
      "衆議院議員総選挙",
    ]);
    expect(images.splitElectionName("架空の選挙")).toEqual(["架空の選挙"]);
    for (const p of images.pageImages) if (p.nameLines) expect(p.nameLines.join("")).toBe(p.name);
  });
});
