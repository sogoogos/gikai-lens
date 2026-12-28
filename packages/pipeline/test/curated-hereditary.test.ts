import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Person } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  applyCuratedHereditary,
  readCuratedHereditary,
  SPECIAL_WARDS,
  SPECIAL_WARDS_WITH_TOKYO,
} from "../src/curated/hereditary.ts";

// 架空の議員と親族
const person = (id: string, name: string): Person => ({
  id,
  slug: id,
  name: { value: name, sourceId: "src-x" },
  nameKana: { value: "かくう", sourceId: "src-x" },
  birthDate: { value: null, sourceId: "src-x" },
  gender: { value: null, sourceId: "src-x" },
  career: [],
  hereditary: {
    value: null,
    sourceId: "src-x",
    note: "出典で確かめたものだけを載せる（まだ登録していない）",
  },
  exBureaucrat: { value: null, sourceId: "src-x" },
  photo: null,
  selfReportedTags: [],
});
const PEOPLE = [person("m1", "架空 一郎"), person("m2", "見本 花子")];

const site = {
  url: "https://example.com/kakuu/profile",
  title: "プロフィール",
  publisher: "架空一郎事務所",
  retrievedAt: "2026-12-08",
  licenseId: "member-site",
};
const record = (over: Record<string, unknown> = {}, rel: Record<string, unknown> = {}) => ({
  personId: "m1",
  name: "架空一郎",
  relatives: [
    {
      relation: "父",
      degree: 1,
      name: "架空 太郎",
      offices: ["衆議院議員", "国務大臣（架空庁長官）"],
      relationshipSources: [site],
      officeSources: [
        {
          url: "https://example.com/rekidai",
          title: "歴代の議員",
          publisher: "衆議院",
          retrievedAt: "2026-12-08",
          licenseId: "shugiin",
        },
      ],
      ...rel,
    },
  ],
  checkedAt: "2026-12-08",
  ...over,
});

describe("世襲の登録（data/curated/hereditary/）", () => {
  it("出典に姓名がそろっていない親族にだけ、公式の記録で決めた印を付ける（決定事項57）", () => {
    const relative = (rel: Record<string, unknown>) =>
      applyCuratedHereditary(PEOPLE, [{ file: "m1.json", json: record({}, rel) }]).people[0]
        ?.hereditary.value?.relatives[0];
    expect(relative({ nameFromRecord: true })?.nameFromRecord).toBe(true);
    expect(relative({})).not.toHaveProperty("nameFromRecord");
  });

  it("登録した議員だけを「該当」にし、親族ごとに関係と公職の出典を付ける", () => {
    const r = applyCuratedHereditary(PEOPLE, [{ file: "m1.json", json: record() }]);
    expect(r.problems).toEqual([]);
    expect(r.applied).toBe(1);
    const m1 = r.people.find((p) => p.id === "m1");
    expect(m1?.hereditary.value).toEqual({
      hasRelative: true,
      relatives: [
        {
          relation: "父",
          degree: 1,
          name: "架空 太郎",
          offices: ["衆議院議員", "国務大臣（架空庁長官）"],
          sourceIds: [r.sources[0]?.id, r.sources[1]?.id],
        },
      ],
    });
    expect(m1?.hereditary.sourceId).toBe(r.sources[0]?.id);
    expect(m1?.hereditary.note).toBe("運営者が出典で確かめて登録（2026-12-08）");
    expect(r.sources.map((s) => [s.publisher, s.licenseId])).toEqual([
      ["架空一郎事務所", "member-site"],
      ["衆議院", "shugiin"],
    ]);
    // 登録のない議員は「データなし」のまま
    expect(r.people.find((p) => p.id === "m2")?.hereditary.value).toBeNull();
  });

  it("ファイル名・人の ID・氏名・続柄と親等・公職が合わなければ問題として返す", () => {
    const problems = (file: string, json: unknown) =>
      applyCuratedHereditary(PEOPLE, [{ file, json }]).problems;
    expect(problems("m2.json", record())).toEqual([expect.stringContaining("ファイル名")]);
    expect(problems("m9.json", record({ personId: "m9" }))).toEqual([
      expect.stringContaining("人 m9 がデータにいない"),
    ]);
    expect(problems("m1.json", record({ name: "見本 花子" }))).toEqual([
      expect.stringContaining("取り違え"),
    ]);
    expect(problems("m1.json", record({}, { relation: "祖父", degree: 1 }))).toEqual([
      expect.stringContaining("続柄「祖父」は2親等"),
    ]);
    expect(problems("m1.json", record({}, { offices: ["架空副大臣", "架空市議会議員"] }))).toEqual([
      expect.stringContaining("「架空副大臣」は国会議員・首長・閣僚ではない"),
      expect.stringContaining("「架空市議会議員」は国会議員・首長・閣僚ではない"),
    ]);
    expect(problems("m1.json", record({}, { degree: 4 }))).toEqual([
      expect.stringContaining("形式が合わない"),
    ]);
    expect(problems("m1.json", record({}, { officeSources: [] }))).toEqual([
      expect.stringContaining("形式が合わない"),
    ]);
  });
});

describe("世襲の登録：公職と続柄の確かめ（#46）", () => {
  const problems = (rel: Record<string, unknown>) =>
    applyCuratedHereditary(PEOPLE, [{ file: "m1.json", json: record({}, rel) }]).problems;

  it("国会議員・首長・閣僚は通る", () => {
    expect(
      problems({
        offices: [
          "衆議院議員",
          "参議院議員",
          "貴族院議員",
          "内閣総理大臣",
          "国務大臣",
          "国務大臣（架空庁長官）",
          "内閣官房長官",
          "架空大臣",
          "架空県知事",
          "東京都知事",
          "架空市長",
          "津市長",
          "架空町長",
          "架空村長",
          "世田谷区長",
          "東京都北区長",
          "内務大臣",
          "国務大臣（架空・見本担当）",
          "国務大臣（内閣府特命担当大臣（架空））",
        ],
      }),
    ).toEqual([]);
  });

  it("特別区の区長は23区すべて通る。中央区・港区・北区は「東京都」を付けたものだけ", () => {
    expect(SPECIAL_WARDS.length + SPECIAL_WARDS_WITH_TOKYO.length).toBe(23);
    expect(
      problems({
        offices: [
          ...SPECIAL_WARDS.flatMap((w) => [`${w}区長`, `東京都${w}区長`]),
          ...SPECIAL_WARDS_WITH_TOKYO.map((w) => `東京都${w}区長`),
        ],
      }),
    ).toEqual([]);
    const offices = ["中央区長", "港区長", "北区長"];
    expect(problems({ offices })).toEqual(
      offices.map((o) => expect.stringContaining(`「${o}」は国会議員・首長・閣僚ではない`)),
    );
  });

  it("副市長などの副首長、政令指定都市の区長、宮中の職、政党・影の内閣の役職、1つの欄に2つ書いたものは止める", () => {
    const offices = [
      "架空市副市長",
      "架空町副町長",
      "架空村副村長",
      "架空区副区長",
      "架空市北区長",
      "架空党第三地区長",
      "架空党架空市長",
      "ネクスト架空大臣",
      "影の架空大臣",
      "次の内閣架空大臣",
      "架空県副知事",
      "架空副大臣",
      "内大臣",
      "宮内大臣",
      "太政大臣",
      "左大臣",
      "右大臣",
      "元内大臣",
      "前宮内大臣",
      "元太政大臣",
      ...[
        "党",
        "ネクスト",
        "影の",
        "次の内閣",
        "明日の内閣",
        "NC",
        "ＮＣ",
        "シャドウ",
        "シャドー",
      ].map((w) => `${w}架空大臣`),
      "架空県議会議員・架空大臣",
      "衆議院議員、架空大臣",
      "衆議院議員 架空大臣",
      "衆議院議員･架空大臣",
      "衆議院議員､架空大臣",
    ];
    expect(problems({ offices })).toEqual(
      offices.map((o) => expect.stringContaining(`「${o}」は国会議員・首長・閣僚ではない`)),
    );
  });

  it("続柄は表にあるものだけ。表にない続柄は、親等に何を書いても止める", () => {
    for (const relation of ["甥", "姪", "曽祖父", "曽祖母", "曽孫"])
      expect(problems({ relation, degree: 3 })).toEqual([]);
    for (const degree of [1, 2, 3])
      expect(problems({ relation: "従兄", degree })).toEqual([
        expect.stringContaining("続柄「従兄」が表（RELATION_DEGREES）にない"),
      ]);
    expect(problems({ relation: "甥", degree: 2 })).toEqual([
      expect.stringContaining("続柄「甥」は3親等"),
    ]);
  });

  it("登録してあるファイル（data/curated/hereditary/）は、いまのデータに問題なく反映できる", async () => {
    const data = join(import.meta.dirname, "../../../data");
    const dir = join(data, "normalized/people");
    const people = readdirSync(dir)
      .filter((f) => /^m\d+\.json$/.test(f))
      .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Person);
    const files = await readCuratedHereditary(join(data, "curated/hereditary"));
    const r = applyCuratedHereditary(people, files);
    expect(r.problems).toEqual([]);
    expect(r.applied).toBe(files.length);
  });
});
