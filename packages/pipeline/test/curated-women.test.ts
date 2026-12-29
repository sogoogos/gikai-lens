import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkWomen, clearRegisteredGender } from "@gikai-lens/core";
import type { Dataset, Faction, Person } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { applyCuratedHereditary, readCuratedHereditary } from "../src/curated/hereditary.ts";
import { applyCuratedWomen, readCuratedWomen, womenNotes } from "../src/curated/women.ts";
import { generateSampleDataset } from "../src/sample/generate.ts";

// 架空の議員
const person = (id: string, name: string): Person => ({
  id,
  slug: `${id}-kakuu`,
  name: { value: name, sourceId: "src-shugiin-list" },
  nameKana: { value: "かくう", sourceId: "src-shugiin-list" },
  birthDate: { value: null, sourceId: `src-shugiin-profile-${id}` },
  gender: {
    value: null,
    sourceId: `src-shugiin-profile-${id}`,
    note: "衆議院のサイトに記載がない",
  },
  career: [],
  hereditary: { value: null, sourceId: `src-shugiin-profile-${id}` },
  exBureaucrat: { value: null, sourceId: `src-shugiin-profile-${id}` },
  photo: null,
  selfReportedTags: [],
});
const PEOPLE = [person("m1", "架空 花子"), person("m2", "見本 一郎")];
const file = (over: Record<string, unknown> = {}, src: Record<string, unknown> = {}) => ({
  basis: "self",
  source: {
    url: "https://example.com/profile",
    title: "プロフィール",
    publisher: "架空花子事務所",
    retrievedAt: "2026-12-29",
    licenseId: "member-site",
    ...src,
  },
  members: [{ personId: "m1", name: "架空花子" }],
  checkedAt: "2026-12-29",
  ...over,
});
const problems = (...jsons: unknown[]) =>
  applyCuratedWomen(
    PEOPLE,
    jsons.map((json, i) => ({ file: `f${i}.json`, json })),
  ).problems;

describe("女性の登録（data/curated/women/。決定事項60）", () => {
  it("登録した議員だけを「女性」にし、出典と確かめ方を付ける。ほかの議員は「データなし」のまま", () => {
    const r = applyCuratedWomen(PEOPLE, [{ file: "a.json", json: file() }]);
    expect(r.problems).toEqual([]);
    expect(r.applied).toBe(1);
    expect(r.people[0]?.gender).toEqual({
      value: "female",
      sourceId: r.sources[0]?.id,
      note: "2026年12月29日に本人の公表で確認",
    });
    expect(r.people[1]).toEqual(PEOPLE[1]);
  });

  it("氏名の違い・いない人・二重の登録・根拠と出典の区分の食い違いを知らせる", () => {
    expect(problems(file({ members: [{ personId: "m1", name: "見本 花子" }] }))).toEqual([
      expect.stringContaining("取り違え"),
    ]);
    expect(problems(file({ members: [{ personId: "m9", name: "架空 花子" }] }))).toEqual([
      expect.stringContaining("人 m9 がデータにいない"),
    ]);
    expect(problems(file(), file({}, { url: "https://example.com/other" }))).toEqual([
      expect.stringContaining("m1 は f0.json にも登録されている"),
    ]);
    expect(problems(file({ basis: "party-list" }))).toEqual([
      expect.stringContaining("出典の区分は party-site"),
    ]);
  });

  it("「男性」や、確かめられなかった印は登録できない", () => {
    for (const extra of [{ gender: "male" }, { unconfirmed: true }])
      expect(problems(file(extra))).toEqual([expect.stringContaining("形式が合わない")]);
  });

  it("前回のデータの登録を外すと、登録の前と同じになる（取り下げた登録が残らない）", () => {
    const r = applyCuratedWomen(PEOPLE, [{ file: "a.json", json: file() }]);
    expect(r.people.map(clearRegisteredGender)).toEqual(PEOPLE);
  });

  it("世襲の登録と同じ URL を出典にしても、出典の ID が重ならない", () => {
    const url = "https://example.com/profile";
    const women = applyCuratedWomen(PEOPLE, [{ file: "a.json", json: file({}, { url }) }]);
    const hereditaryId = `src-curated-${createHash("sha256").update(url).digest("hex").slice(0, 12)}`;
    expect(women.sources[0]?.url).toBe(url);
    expect(women.sources[0]?.id).not.toBe(hereditaryId);
  });

  it("登録してあるファイル（data/curated/women/）は、世襲の登録と一緒に、いまのデータに問題なく反映できる", async () => {
    const data = join(import.meta.dirname, "../../../data");
    const dir = join(data, "normalized/people");
    const people = readdirSync(dir)
      .filter((f) => /^m\d+\.json$/.test(f))
      .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Person);
    const hered = applyCuratedHereditary(
      people,
      await readCuratedHereditary(join(data, "curated/hereditary")),
    );
    const r = applyCuratedWomen(hered.people, await readCuratedWomen(join(data, "curated/women")));
    expect(r.problems).toEqual([]);
    const ids = [...hered.sources, ...r.sources].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("会派別の公表数との照らし合わせ", () => {
  const f = (id: string, n?: number) =>
    ({ id, ...(n === undefined ? {} : { womenCount: { value: n, sourceId: "s" } }) }) as Faction;
  const m = (factionId: string, female: boolean) => ({
    factionId,
    person: { gender: { value: female ? ("female" as const) : null, sourceId: "s" } },
  });
  const complete = (...args: Parameters<typeof checkWomen>) =>
    checkWomen(...args)
      .filter((c) => c.complete)
      .map((c) => c.factionId);

  it("同じ人数の会派だけを「そろった」とする。多くても少なくても、公表がなくても、そろわない", () => {
    const factions = [f("same", 1), f("less", 2), f("more", 0), f("zero", 0), f("none")];
    const members = [m("same", true), m("same", false), m("less", true), m("more", true)];
    expect(complete(factions, members)).toEqual(["same", "zero"]);
  });

  it("その院で1人も登録していなければ、0人の会派も「そろった」としない", () => {
    expect(complete([f("zero", 0), f("a", 2)], [m("a", false)])).toEqual([]);
  });

  it("登録が公表数より多い会派と、そろわなくなった会派を、夜間の Pull Request で知らせる", () => {
    const ds = generateSampleDataset();
    const refDate = ds.manifest.generatedAt;
    const at = (count: number) => ({
      refDate,
      ds: {
        ...ds,
        factions: ds.factions.map((x) =>
          x.id === "shugiin-a" && x.womenCount
            ? { ...x, womenCount: { ...x.womenCount, value: (x.womenCount.value ?? 0) + count } }
            : x,
        ),
      } as Dataset,
    });
    expect(womenNotes(at(0), at(0))).toEqual([]);
    expect(womenNotes(at(1), at(0))).toEqual([expect.stringContaining("そろわなくなり")]);
    expect(womenNotes(at(1), at(1))).toEqual([]);
    expect(womenNotes(at(-1), null)).toEqual([expect.stringContaining("より多い")]);
  });
});
