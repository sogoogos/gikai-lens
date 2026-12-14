import { Chamber, type Source } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  assembleKokkaiDataset,
  keepUnchangedSources,
  kokkaiChambers,
} from "../src/normalize/kokkai-dataset.ts";

const src = (id: string, sha: string, retrievedAt: string): Source => ({
  id,
  url: `https://example.com/${id}`,
  title: id,
  publisher: "架空の発行者",
  retrievedAt,
  raw: { path: `data/raw/example.com/${retrievedAt}/${id}`, sha256: sha.repeat(64) },
  licenseId: "other",
});

describe("出典の取得日", () => {
  it("原本の中身が前回と同じなら前回の記録のまま、変わったら新しい記録", () => {
    const prev = [src("src-a", "a", "2026-01-01"), src("src-b", "b", "2026-01-01")];
    const next = [src("src-a", "a", "2026-02-01"), src("src-b", "c", "2026-02-01")];
    expect(keepUnchangedSources(next, prev).map((s) => s.retrievedAt)).toEqual([
      "2026-01-01",
      "2026-02-01",
    ]);
  });

  it("使った部分のハッシュがあれば、原本のハッシュが違っても同じ中身とみなす", () => {
    const withContent = (s: Source, c: string): Source => ({
      ...s,
      raw: { ...(s.raw as NonNullable<Source["raw"]>), contentSha256: c.repeat(64) },
    });
    const prev = [withContent(src("src-a", "a", "2026-01-01"), "c")];
    expect(keepUnchangedSources([withContent(src("src-a", "b", "2026-02-01"), "c")], prev)).toEqual(
      prev,
    );
    expect(
      keepUnchangedSources([withContent(src("src-a", "b", "2026-02-01"), "d")], prev)[0]
        ?.retrievedAt,
    ).toBe("2026-02-01");
  });

  it("ハッシュが同じでも、URL や、記録に書く題名・発行者・利用条件が変わったら新しい記録（#47）", () => {
    const prev = [src("src-a", "a", "2026-01-01")];
    const next = (o: Partial<Source>) => [{ ...src("src-a", "a", "2026-02-01"), ...o }];
    expect(keepUnchangedSources(next({}), prev)).toEqual(prev);
    for (const o of [
      { url: "https://example.com/src-a2" },
      { title: "議員プロフィール（架空 二郎）" },
      { publisher: "架空の発行者2" },
      { licenseId: "shugiin" as const },
    ])
      expect(keepUnchangedSources(next(o), prev)[0]).toEqual(next(o)[0]);
  });

  it("データの日付は出典の取得日のうち最も新しい日", () => {
    const ds = assembleKokkaiDataset({
      sources: [src("src-a", "a", "2026-01-01"), src("src-b", "b", "2026-03-01")],
      chambers: [],
      districts: { prefectures: [], districts: [], postal: [] },
      pageLastmod: {},
    });
    expect(ds.manifest).toMatchObject({ mode: "real", generatedAt: "2026-03-01" });
    expect(ds.people).toEqual([]);
  });
});

describe("院", () => {
  it("第四条の定数と内訳、今の内容になった日", () => {
    const since = (date: string) => ({ date, lawTitle: null, lawNum: null });
    const chambers = kokkaiChambers(
      {
        shugiin: { total: 10, singleMember: 6, pr: 4 },
        sangiin: { total: 8, pr: 3, prefectural: 5 },
      },
      { shugiin: since("2020-01-01"), sangiin: since("2021-01-01") },
      "src-law",
    );
    for (const c of chambers) expect(Chamber.safeParse(c).success).toBe(true);
    expect(chambers[0]?.seatCounts[0]).toMatchObject({
      value: { from: "2020-01-01", total: 10 },
      sourceId: "src-law",
      locator: "第四条第一項",
    });
    expect(chambers[1]?.seatCounts[0]?.value?.breakdown).toEqual([
      { kind: "councillor-prefectural", count: 5 },
      { kind: "councillor-national-pr", count: 3 },
    ]);
  });
});
