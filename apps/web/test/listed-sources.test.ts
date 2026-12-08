import { describe, expect, it } from "vitest";
import { generateSampleDataset } from "../../../packages/pipeline/src/sample/generate.ts";
import { listedSources } from "../src/lib/listed-sources.ts";

describe("「データの出典」のページに並べる出典（決定事項28）", () => {
  const base = generateSampleDataset();
  const target = base.people.find((p) => p.hereditary.value?.relatives.length);
  if (!target) throw new Error("サンプルに親族の登録がない");
  const ownSite = {
    id: "src-test-own-site",
    url: "https://example.com/profile/",
    title: "プロフィール",
    publisher: "架空の議員の公式サイト",
    retrievedAt: "2026-12-08",
    licenseId: "member-site",
  };
  const shared = "src-sample-members";
  const ds = {
    ...base,
    sources: [...base.sources, ownSite] as typeof base.sources,
    people: base.people.map((p) =>
      p.id === target.id
        ? {
            ...p,
            hereditary: {
              ...p.hereditary,
              value: {
                hasRelative: true,
                relatives: (p.hereditary.value?.relatives ?? []).map((r) => ({
                  ...r,
                  sourceIds: [ownSite.id, shared],
                })),
              },
            },
          }
        : p,
    ),
  } as typeof base;
  const ids = (hidden: Set<string>) => listedSources(ds, hidden).map((s) => s.id);

  it("準備中の人がいなければ、すべての出典を並べる", () => {
    expect(ids(new Set())).toEqual(ds.sources.map((s) => s.id));
  });

  it("準備中の世襲だけが使う出典は並べず、ほかの値でも使う出典は残す", () => {
    const listed = ids(new Set(ds.people.map((p) => p.id)));
    expect(listed).not.toContain(ownSite.id);
    expect(listed).not.toContain("src-sample-relatives");
    expect(listed).toContain(shared);
    expect(listed).toContain("src-sample-elections");
  });

  it("準備中でない人の世襲が使う出典は残す", () => {
    const others = new Set(ds.people.filter((p) => p.id !== target.id).map((p) => p.id));
    expect(ids(others)).toContain(ownSite.id);
  });
});
