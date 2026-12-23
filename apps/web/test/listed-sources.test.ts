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
  const ids = (hidden: Set<string>) => listedSources(ds, hidden, new Set()).map((s) => s.id);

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

describe("「データの出典」のページに並べる出典（決定事項31）", () => {
  const base = generateSampleDataset();
  const [first] = base.people;
  if (!first) throw new Error("サンプルに議員がいない");
  const roster = {
    id: "src-test-fund-org-list",
    url: "https://example.go.jp/meibo.pdf",
    title: "架空の政治団体名簿",
    publisher: "架空の省",
    retrievedAt: "2026-12-09",
    licenseId: "pdl-1.0",
  };
  const ds = {
    ...base,
    sources: [...base.sources, roster] as typeof base.sources,
    politicalOrganizations: [
      {
        id: `fund-org-${first.id}`,
        personId: first.id,
        kind: "fund-management" as const,
        name: "架空会",
        filedWith: { kind: "minister" as const },
        sourceId: roster.id,
      },
    ],
  };

  const all = new Set(base.people.map((p) => p.id));

  it("政治資金の欄を準備中にしている議員の政治団体と読み取り結果だけが使う出典は並べない", () => {
    const listed = listedSources(ds, new Set(), all).map((s) => s.id);
    expect(listed).not.toContain(roster.id);
    for (const r of ds.fundReports) expect(listed).not.toContain(r.sourceId);
    expect(listed).toContain("src-sample-elections");
  });

  it("議員に関係する政治団体の名簿は、画面に出すまで並べない（決定事項49・52）", () => {
    const related = { ...roster, id: "src-test-related-org-list" };
    const withRelated = {
      ...ds,
      sources: [...ds.sources, related] as typeof ds.sources,
      relatedOrganizations: [
        {
          id: `related-org-${first.id}-0`,
          personId: first.id,
          name: "架空の後援会",
          filedWith: { kind: "minister" as const },
          categories: ["2" as const],
          sourceId: related.id,
        },
      ],
    };
    const listed = listedSources(withRelated, new Set(), new Set()).map((s) => s.id);
    expect(listed).not.toContain(related.id);
    expect(listed).toContain(roster.id);
    const shown = listedSources(withRelated, new Set(), new Set(), true).map((s) => s.id);
    expect(shown).toContain(related.id);
  });

  it("政治資金の欄を出している議員の政治団体の出典は並べる", () => {
    expect(listedSources(ds, new Set(), new Set()).map((s) => s.id)).toContain(roster.id);
    const others = new Set([...all].filter((id) => id !== first.id));
    expect(listedSources(ds, new Set(), others).map((s) => s.id)).toContain(roster.id);
  });
});
