import { describe, expect, it } from "vitest";
import { generateSampleDataset } from "../../pipeline/src/sample/generate.ts";
import { canonicalJson, pageDataEntries, unregisteredHereditary } from "../src/page-data.ts";

const sample = generateSampleDataset();
const refDate = sample.manifest.generatedAt;
const dataset = (o: { pending: boolean; registered: boolean }) => ({
  ...sample,
  lenses: sample.lenses.map((l) =>
    l.predicate === "hereditary" && o.pending ? { ...l, pending: "調べている途中" } : l,
  ),
  people: o.registered
    ? sample.people
    : sample.people.map((p) => ({ ...p, hereditary: unregisteredHereditary(p.gender.sourceId) })),
});
const changed = (pending: boolean) => {
  const before = pageDataEntries(dataset({ pending, registered: false }), refDate);
  const after = pageDataEntries(dataset({ pending, registered: true }), refDate);
  return [...after].filter(([k, v]) => canonicalJson(v) !== canonicalJson(before.get(k)));
};

describe("世襲の登録とページの更新日", () => {
  it("準備中のあいだは、登録してもどのページの更新日も進めない", () => {
    expect(changed(true)).toEqual([]);
  });
  it("準備中を外すと、登録のない議員のページも「データなし」に変わるので、更新日を進める", () => {
    const before = pageDataEntries(dataset({ pending: true, registered: false }), refDate);
    const after = pageDataEntries(dataset({ pending: false, registered: false }), refDate);
    for (const [k, v] of after)
      if (k.startsWith("member:")) expect(canonicalJson(v)).not.toBe(canonicalJson(before.get(k)));
  });
  it("準備中でなければ、登録した議員のページの更新日を進める", () => {
    expect(changed(false).some(([k]) => k.startsWith("member:"))).toBe(true);
  });
});
