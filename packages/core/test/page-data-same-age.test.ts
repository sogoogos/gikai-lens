/** 同い年の国会議員のページの更新日（決定事項91）：ページに出すものが変わったときだけ進める */
import { fileURLToPath } from "node:url";
import type { Dataset } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { affiliationAt, currentMemberships } from "../src/index.ts";
import { loadDataset } from "../src/node/dataset-io.ts";
import { canonicalJson, pageDataEntries } from "../src/page-data.ts";

const ds = await loadDataset(fileURLToPath(new URL("../../../data/sample", import.meta.url)));
const refDate = ds.manifest.generatedAt;
const entry = (d: Dataset) => canonicalJson(pageDataEntries(d, refDate).get("same-age"));
const before = entry(ds);

/** いまの議員のうち、生まれた年が分かる1人 */
const member = currentMemberships(ds, "kokkai-shugiin", refDate).find(
  (m) => ds.people.find((p) => p.id === m.personId)?.birthDate.value,
);
if (!member) throw new Error("サンプルに議員がいない");
type Person = Dataset["people"][number];
const person = (change: (p: Person) => Person): Dataset => ({
  ...ds,
  people: ds.people.map((p) => (p.id === member.personId ? change(p) : p)),
});
const born = (value: string | null) =>
  person((p) => ({ ...p, birthDate: { ...p.birthDate, value } }) as Person);
const year = Number(ds.people.find((p) => p.id === member.personId)?.birthDate.value?.slice(0, 4));

it("キーがあり、国会の2つの院の議員が全員入っている", () => {
  const data = pageDataEntries(ds, refDate).get("same-age") as {
    chambers: { chamberId: string; members: unknown[] }[];
  };
  expect(data.chambers.map((c) => [c.chamberId, c.members.length])).toEqual(
    ["kokkai-shugiin", "kokkai-sangiin"].map((id) => [
      id,
      currentMemberships(ds, id, refDate).length,
    ]),
  );
});

describe("ページに出すものが変わると、進む", () => {
  const factionId = affiliationAt(member, refDate)?.factionId;
  it.each<[string, () => Dataset]>([
    ["生まれた年", () => born(String(year + 1))],
    ["生まれた年の記載がなくなる", () => born(null)],
    ["氏名", () => person((p) => ({ ...p, name: { ...p.name, value: "架空の名前" } }) as Person)],
    [
      "ふりがな",
      () => person((p) => ({ ...p, nameKana: { ...p.nameKana, value: "かくうのかな" } }) as Person),
    ],
    [
      "会派の略称",
      () => ({
        ...ds,
        factions: ds.factions.map((f) => (f.id === factionId ? { ...f, shortName: "別" } : f)),
      }),
    ],
    [
      "会派の色",
      () => ({
        ...ds,
        factions: ds.factions.map((f) =>
          f.id === factionId ? { ...f, colorToken: f.colorToken === "c1" ? "c2" : "c1" } : f,
        ),
      }),
    ],
    [
      "選挙区の名前",
      () => ({
        ...ds,
        districts: ds.districts.map((d) =>
          d.id === member.districtId.value ? { ...d, name: "別の区" } : d,
        ),
      }),
    ],
    [
      "議員が1人減る",
      () => ({ ...ds, memberships: ds.memberships.filter((m) => m.id !== member.id) }),
    ],
  ])("%s", (_, change) => expect(entry(change())).not.toBe(before));
});

it("生まれた月と日だけが変わっても、進まない", () => {
  expect(entry(born(`${year}-01-01`))).toBe(entry(born(`${year}-12-31`)));
  expect(entry(born(`${year}-01-01`))).toBe(before);
});
