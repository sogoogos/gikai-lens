import { Chamber, type Membership, type Source } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  assembleKokkaiDataset,
  keepUnchangedSources,
  kokkaiChambers,
  manifestDescription,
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
  it("第四条の定数と内訳。始まりは、施行日ではなく定数がその人数になった日", () => {
    const since = (from: string, lawNum: string) => ({
      date: "2019-12-01",
      lawTitle: "架空の改正法",
      lawNum,
      applied: { from, electionId: null, note: `附則により、${from}から` },
    });
    const chambers = kokkaiChambers(
      {
        shugiin: { total: 10, singleMember: 6, pr: 4 },
        sangiin: { total: 8, pr: 3, prefectural: 5 },
      },
      { shugiin: since("2020-01-01", "架空第一号"), sangiin: since("2021-01-01", "架空第二号") },
      "src-law",
    );
    for (const c of chambers) expect(Chamber.safeParse(c).success).toBe(true);
    expect(chambers[0]?.seatCounts[0]).toMatchObject({
      value: { from: "2020-01-01", total: 10 },
      sourceId: "src-law",
      locator: "第四条第一項",
      note: "定数は架空の改正法（架空第一号）による（2019-12-01施行。附則により、2020-01-01から）",
    });
    expect(chambers[1]?.seatCounts[0]).toMatchObject({
      value: { from: "2021-01-01", total: 8 },
      locator: "第四条第二項",
      note: "定数は架空の改正法（架空第二号）による（2019-12-01施行。附則により、2021-01-01から）",
    });
    expect(chambers[1]?.seatCounts[0]?.value?.breakdown).toEqual([
      { kind: "councillor-prefectural", count: 5 },
      { kind: "councillor-national-pr", count: 3 },
    ]);
    // 解散していなければ、欄ごと書かない
    expect(chambers.every((c) => !("dissolution" in c))).toBe(true);
    const dissolution = {
      sourceId: "src-kaiki",
      locator: "第9回国会の会期終了日の欄",
      date: "2026-12-20",
    };
    const dissolved = kokkaiChambers(
      {
        shugiin: { total: 10, singleMember: 6, pr: 4 },
        sangiin: { total: 8, pr: 3, prefectural: 5 },
      },
      { shugiin: since("2020-01-01", "架空第一号"), sangiin: since("2021-01-01", "架空第二号") },
      "src-law",
      dissolution,
    );
    // 衆議院だけに書く
    expect(dissolved.map((c) => c.dissolution)).toEqual([dissolution, undefined]);
    for (const c of dissolved) expect(Chamber.safeParse(c).success).toBe(true);
  });
});

describe("manifest.json の説明（#53）", () => {
  const ms = (chamberId: string) => ({ chamberId }) as Membership;
  it("データに入っているものを並べ、入っていないものは準備中と書く", () => {
    expect(manifestDescription({})).toBe(
      "公式の出典から取得した実データ。国会の院・都道府県・選挙区・郵便番号、選挙の党派別の結果。政党、政党の役職は準備中（空）。",
    );
    expect(manifestDescription({ members: { memberships: [ms("kokkai-shugiin")] } })).toBe(
      "公式の出典から取得した実データ。国会の院・都道府県・選挙区・郵便番号、選挙の党派別の結果、衆議院の議員・会派・委員会・役職（議長・副議長、委員会の役職、内閣の役職）。参議院の議員・会派・委員会、政党、政党の役職は準備中（空）。",
    );
  });

  it("政党の代表者があれば、政党の役職を準備中と書かない（準備中のものがなければ、その文を書かない）", () => {
    const party = (leader: boolean) =>
      ({ leader: { value: leader ? { title: "代表", name: "架空 一郎" } : null } }) as never;
    const desc = (leader: boolean) =>
      manifestDescription({
        members: { memberships: [ms("kokkai-sangiin")], parties: [party(leader)] },
      });
    expect(desc(false)).toContain("政党の役職は準備中（空）。");
    expect(desc(true)).toContain("、政党の代表者。");
    expect(desc(true)).not.toContain("準備中");
  });

  it("人口・有権者の数・昔の総選挙・国会で出た言葉・政党交付金と、参議院の候補者ごとの結果があれば、それも書く", () => {
    const results = (electionId: string) => ({ electionId }) as never;
    const elections = [
      { id: "e-shu", chamberId: "kokkai-shugiin" },
      { id: "e-san", chamberId: "kokkai-sangiin" },
    ] as never[];
    const text = manifestDescription({
      elections: { elections, candidateResults: [results("e-san")] },
      population: {} as never,
      electors: {} as never,
      pastElections: { rounds: [{ date: "1993-07-18" }, { date: "1990-02-18" }] } as never,
      kokkaiWords: {} as never,
      partySubsidies: {} as never,
    });
    expect(text).toContain(
      "選挙の党派別の結果、参議院議員通常選挙の候補者ごとの結果、1990〜1993年の総選挙の党派別の当選者数、選挙区ごとの有権者の数、日本の人口（年齢・男女別）、国会会議録に出た言葉と発言の数、政党交付金の党ごとの額と使い道。",
    );
    expect(text).not.toContain("衆議院議員総選挙の候補者");
  });

  it("発言件数・資金管理団体・収支報告書・候補者ごとの結果・政党があれば、それも書く", () => {
    const one = [{}] as never[];
    expect(
      manifestDescription({
        elections: {
          elections: [{ id: "e-shu", chamberId: "kokkai-shugiin" }] as never[],
          candidateResults: [{ electionId: "e-shu" }] as never[],
        },
        members: {
          memberships: [ms("kokkai-shugiin"), ms("kokkai-sangiin")],
          speechStats: one,
          politicalOrganizations: one,
          fundReports: one,
          parties: [{ leader: { value: null } }] as never[],
        },
      }),
    ).toBe(
      "公式の出典から取得した実データ。国会の院・都道府県・選挙区・郵便番号、選挙の党派別の結果、衆議院議員総選挙の候補者ごとの結果、衆議院・参議院の議員・会派・委員会・役職（議長・副議長、委員会の役職、内閣の役職）、国会での発言件数、議員の資金管理団体、資金管理団体の収支報告書から読み取った区分ごとの合計、政党と政党への所属（政党の公式サイトの所属国会議員の一覧）。政党の役職は準備中（空）。",
    );
  });
});
