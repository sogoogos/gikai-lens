import type { Person } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { applyCuratedHereditary } from "../src/curated/hereditary.ts";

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
