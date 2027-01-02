import type { CabinetPost, Dataset } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { generateSampleDataset } from "../../pipeline/src/sample/generate.ts";
import { checkIntegrity } from "../src/integrity.ts";
import { canonicalJson, pageDataEntries } from "../src/page-data.ts";

const sample = generateSampleDataset();
const today = sample.manifest.generatedAt;
const history = sample.cabinetHistory as NonNullable<Dataset["cabinetHistory"]>;
const first = history.posts.find((p) => p.basis === "roster") as CabinetPost;
const start = history.cabinets.find((c) => c.id === first.cabinetId)?.startedOn as string;
/** サンプルの役職の1件だけを替えたデータ */
const changed = (o: Partial<CabinetPost>): Dataset => ({
  ...sample,
  cabinetHistory: {
    ...history,
    posts: history.posts.map((p) => (p === first ? { ...p, ...o } : p)),
  },
});

describe("歴代の内閣での役職の整合", () => {
  it("サンプルはそのまま通る", () => {
    expect(checkIntegrity(sample, today)).toEqual([]);
  });
  it("就いた日が年月だけで、内閣が始まった月と同じでも通る", () => {
    const cabinet = history.cabinets.find((c) => c.id === first.cabinetId);
    const from = cabinet?.startedOn.slice(0, 7) ?? "";
    expect(from).toMatch(/^\d{4}-\d{2}$/);
    expect(checkIntegrity(changed({ from, to: null }), today)).toEqual([]);
  });
  it.each<[string, Partial<CabinetPost>, string]>([
    ["知らない人", { personId: "m999999" }, "人がいない"],
    ["知らない内閣", { cabinetId: "cabinet-none" }, "内閣がない"],
    ["内閣より前に就いた", { from: "1900-01-01" }, "就いた日が内閣の始まりより前"],
    ["就く前に退いた", { from: null, to: "1900-01-01" }, "退いた日が就いた日より前"],
    ["会議録の役職に日付がない", { basis: "speech", from: null }, "会議録の役職に日付がない"],
    ["登録のない出典", { fromSourceId: "src-none" }, "未登録の出典ID: src-none"],
  ])("%s", (_, o, message) => {
    expect(checkIntegrity(changed(o), today).join("\n")).toContain(message);
  });
  it("内閣は始まった順で、ID が重ならない", () => {
    const cabinets = [...history.cabinets].reverse();
    expect(
      checkIntegrity({ ...sample, cabinetHistory: { ...history, cabinets } }, today).join("\n"),
    ).toContain("内閣が始まった順でない");
    expect(
      checkIntegrity(
        {
          ...sample,
          cabinetHistory: { ...history, cabinets: [...history.cabinets, ...history.cabinets] },
        },
        today,
      ).join("\n"),
    ).toContain("内閣の ID が重複");
  });
});

describe("歴代の内閣での役職とページの更新日", () => {
  const pages = (ds: Dataset) => pageDataEntries(ds, today);
  const before = pages(sample);
  const moved = (ds: Dataset) =>
    [...pages(ds)]
      .filter(([k, v]) => canonicalJson(v) !== canonicalJson(before.get(k)))
      .map(([k]) => k);

  it("役職が変わったら、その議員のページだけ更新日を進める", () => {
    const keys = moved(changed({ titles: ["架空の別の大臣"] }));
    expect(keys).toHaveLength(1);
    expect(keys[0]).toContain(first.personId);
  });
  it("名簿を初めて取り込んだときは、役職のある議員のページだけ進める", () => {
    const { cabinetHistory: _, ...without } = sample;
    const held = new Set(history.posts.map((p) => `member:${p.personId}`));
    expect(new Set(moved(without))).toEqual(held);
  });
  it("古い総選挙の日だけが増えても、どのページも進めない", () => {
    const pastElections = {
      sourceId: "s",
      chamberId: "kokkai-shugiin",
      rounds: [],
    } as unknown as NonNullable<Dataset["pastElections"]>;
    const olderDates = [{ name: "第38回衆議院議員総選挙", date: "1986-07-06" }];
    const withPast = (p: typeof pastElections) => pages({ ...sample, pastElections: p });
    const was = withPast(pastElections);
    expect(was.get("elections:kokkai-shugiin")).toHaveProperty("past");
    expect(
      [...withPast({ ...pastElections, olderDates })]
        .filter(([k, v]) => canonicalJson(v) !== canonicalJson(was.get(k)))
        .map(([k]) => k),
    ).toEqual([]);
  });
  it("画面に出る年月が変わらなければ、進めない", () => {
    expect(moved(changed({ from: start }))).toEqual([]);
  });
});
