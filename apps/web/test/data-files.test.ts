import type { CandidateResult, Source } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { generateSampleDataset } from "../../../packages/pipeline/src/sample/generate.ts";
import { parseCsv } from "../../../packages/pipeline/src/util/csv.ts";
import {
  buildDataFiles,
  COMMON_CSV_COLUMNS,
  type DataFileContext,
  isSharedCandidate,
  sourceIdsOfFile,
  toCsv,
  toJson,
  updatedAtOf,
} from "../src/lib/data-files.ts";
import { licenseTerms } from "../src/lib/license-terms.ts";

const ds = generateSampleDataset();
const refDate = ds.manifest.generatedAt;
const links = {
  member: (p: { id: string }) => `https://example.com/m/${p.id}/`,
  district: (d: { id: string }) => `https://example.com/d/${d.id}/`,
  election: (e: { id: string }) => `https://example.com/e/${e.id}/`,
};
const files = buildDataFiles(ds, refDate, links);
const sources = new Map(ds.sources.map((s) => [s.id, s]));
const source = (id: string): Source => {
  const s = sources.get(id);
  if (!s) throw new Error(id);
  return s;
};
const ctx: DataFileContext = {
  refDate,
  isSample: true,
  source,
  termsUrl: "https://example.com/data/#terms",
  pageUrl: (f) => `https://example.com/data/${f.slug}/`,
  license: { name: "CC BY 4.0", url: "https://example.com/by/" },
  publisher: "議会レンズ",
};
const file = (slug: string, from = files) => {
  const f = from.find((x) => x.slug === slug);
  if (!f) throw new Error(slug);
  return f;
};
const column = (slug: string, key: string, from = files) => {
  const f = file(slug, from);
  const i = f.columns.findIndex((c) => c.key === key);
  if (i < 0) throw new Error(`${slug}.${key}`);
  return f.rows.map((r) => r.cells[i]);
};

describe("データ配布の表（#125、決定事項34）", () => {
  // 使っている人がいるので、名前を変えたり消したりしない。足すときは最後に足す
  it("表の名前（URL）", () => {
    expect(files.map((f) => f.slug)).toEqual([
      "members",
      "factions",
      "roles",
      "speech-counts",
      "seats",
      "districts",
      "district-areas",
      "election-results",
      "candidates",
    ]);
  });

  it("どの行にも出典があり、項目の数がそろい、項目の名前と見出しが重ならない", () => {
    for (const f of files) {
      expect(new Set(f.columns.map((c) => c.key)).size).toBe(f.columns.length);
      const labels = [...f.columns.map((c) => c.label), ...COMMON_CSV_COLUMNS];
      expect(new Set(labels).size, f.slug).toBe(labels.length);
      for (const r of f.rows) {
        expect(r.cells).toHaveLength(f.columns.length);
        expect(r.sourceIds.length, f.slug).toBeGreaterThan(0);
      }
      // 構造化データの説明は50字以上（Google の決まり）
      expect([f.description, ...f.notes].join("").length).toBeGreaterThanOrEqual(50);
    }
  });

  it("議員は基準日に在職している人だけ。件数の順ではなく、院ごとの五十音順に並べる", () => {
    const current = ds.memberships.filter(
      (m) => m.from <= refDate && (m.to === null || refDate <= m.to),
    );
    expect(file("members").rows).toHaveLength(current.length);
    const chambers = column("members", "chamber");
    const kana = column("members", "nameKana").filter((_, i) => chambers[i] === chambers[0]);
    const collator = new Intl.Collator("ja");
    expect(kana).toEqual([...kana].sort((a, b) => collator.compare(String(a), String(b))));
    expect(column("speech-counts", "personId")).toEqual(
      column("members", "personId").filter((id) => ds.speechStats.some((s) => s.personId === id)),
    );
  });

  it("会派の議員数の合計は、会派のある議員の数と同じ", () => {
    const total = column("factions", "members").reduce<number>((n, v) => n + Number(v), 0);
    expect(total).toBe(column("members", "faction").filter((v) => v !== null).length);
  });

  it("世襲・政治資金・政党・性別・本人申告は入れない", () => {
    const keep = new Set(sourceIdsOfFile(file("members")));
    const all = files.map((f) => toJson(f, ctx)).join("");
    const relatives = ds.people.flatMap((p) => p.hereditary.value?.relatives ?? []);
    expect(relatives.length).toBeGreaterThan(0);
    expect(keep.has("src-sample-relatives")).toBe(false);
    expect(all).not.toContain("src-sample-relatives");
    expect(ds.politicalOrganizations.length).toBeGreaterThan(0);
    for (const o of ds.politicalOrganizations) expect(all).not.toContain(o.name);
    const keys = files.flatMap((f) => f.columns.map((c) => c.key));
    for (const k of ["gender", "hereditary", "party-membership", "tags", "photo"])
      expect(keys).not.toContain(k);
    // 党派別の結果の「党派」は、選挙のときの届出の党派。議員の表には党派の列がない
    expect(file("members").columns.map((c) => c.key)).not.toContain("party");
  });

  it("党の役職は、データが入っても配らない", () => {
    const role = ds.roles.find((r) => r.to === null);
    if (!role) throw new Error("役職がない");
    const withParty = {
      ...ds,
      roles: [
        ...ds.roles,
        { ...role, id: "role-x", kind: "party" as const, title: "架空の党役職" },
      ],
    };
    const out = buildDataFiles(withParty, refDate, links);
    expect(column("roles", "title", out)).not.toContain("架空の党役職");
  });
});

describe("配る候補者（決定事項34）", () => {
  const base: CandidateResult = {
    electionId: "e",
    districtId: "d",
    kind: "single-member",
    name: "架空 太郎",
    party: "架空の党",
    status: "new",
    votes: 10,
    elected: false,
    dualCandidacy: false,
    personId: null,
    sourceId: "src-x",
  };
  it("当選人・比例復活の人・いまの議員だけ", () => {
    expect(isSharedCandidate(base)).toBe(false);
    expect(isSharedCandidate({ ...base, dualCandidacy: true })).toBe(false);
    expect(isSharedCandidate({ ...base, elected: true })).toBe(true);
    expect(isSharedCandidate({ ...base, prWinner: true })).toBe(true);
    expect(isSharedCandidate({ ...base, personId: "m1" })).toBe(true);
  });

  it("配らない落選者は、名前も得票数も出さず、人数を書く", () => {
    const first = ds.candidateResults.find((r) => r.kind === "single-member");
    const election = ds.elections.find((e) => e.id === first?.electionId);
    if (!first || !election) throw new Error("サンプルに候補者がない");
    const loser: CandidateResult = {
      electionId: first.electionId,
      districtId: first.districtId,
      kind: first.kind,
      name: "配らない 花子",
      party: first.party,
      status: "new",
      votes: 987654321,
      elected: false,
      dualCandidacy: false,
      personId: null,
      sourceId: first.sourceId,
    };
    const before = ds.candidateResults.filter(
      (r) => r.electionId === election.id && !isSharedCandidate(r),
    ).length;
    const out = buildDataFiles(
      { ...ds, candidateResults: [...ds.candidateResults, loser] },
      refDate,
      links,
    );
    const f = file("candidates", out);
    for (const text of [toCsv(f, ctx), toJson(f, ctx)]) {
      expect(text).not.toContain("配らない 花子");
      expect(text).not.toContain("987654321");
    }
    expect(f.notes.join("")).toContain(
      `${election.name}では、ほかに落選した候補者が${before + 1}人います`,
    );
    expect(f.rows).toHaveLength(ds.candidateResults.filter(isSharedCandidate).length);
  });
});

describe("CSV と JSON", () => {
  it("中身が同じで、CSV のどの行にも基準日・出典・取得日・利用条件がある", () => {
    for (const f of files) {
      const csv = toCsv(f, ctx);
      expect(csv.startsWith("﻿")).toBe(true);
      const [head, ...rows] = parseCsv(csv);
      expect(head).toEqual([...f.columns.map((c) => c.label), ...COMMON_CSV_COLUMNS]);
      const json = JSON.parse(toJson(f, ctx));
      expect(json).toMatchObject({ sample: true, asOf: refDate, license: { terms: ctx.termsUrl } });
      expect(json.name).toContain("架空");
      expect(rows).toHaveLength(json.rows.length);
      const listed = new Set(json.sources.map((s: Source) => s.id));
      rows.forEach((r, i) => {
        const o = json.rows[i];
        expect(r.slice(0, f.columns.length)).toEqual(
          f.columns.map((c) => (o[c.key] === null ? "" : String(o[c.key]))),
        );
        const [asOf, , urls, dates, terms] = r.slice(f.columns.length);
        expect(asOf).toBe(refDate);
        expect(terms).toBe(ctx.termsUrl);
        expect(urls?.split(" ")).toEqual(o.sourceIds.map((id: string) => source(id).url));
        expect(dates?.split(" ")).toEqual(o.sourceIds.map((id: string) => source(id).retrievedAt));
        for (const id of o.sourceIds) expect(listed.has(id)).toBe(true);
      });
    }
  });

  it("カンマ・引用符・改行を含む値を、そのまま読み戻せる", () => {
    const f = {
      slug: "x",
      name: "x",
      description: "",
      notes: [],
      columns: [
        { key: "a", label: "あ", description: "" },
        { key: "b", label: "い", description: "" },
        { key: "c", label: "う", description: "" },
      ],
      rows: [{ cells: ['1,"2"\n3', null, false], sourceIds: [ds.sources[0]?.id ?? ""] }],
    };
    expect(parseCsv(toCsv(f, ctx))[1]?.slice(0, 3)).toEqual(['1,"2"\n3', "", "false"]);
  });

  it("更新日は、使っている出典のいちばん新しい取得日", () => {
    const f = file("members");
    const ids = sourceIdsOfFile(f);
    const dated = (id: string) => ({
      ...source(id),
      retrievedAt: id === ids[0] ? "2030-02-02" : "2030-01-01",
    });
    expect(updatedAtOf(f, dated)).toBe("2030-02-02");
  });
});

describe("利用条件", () => {
  it("配ってよいと確かめていない出典は、止める", () => {
    expect(licenseTerms("pdl-1.0").name).toContain("公共データ利用規約");
    for (const id of ["member-site", "party-site", "other"] as const)
      expect(() => licenseTerms(id)).toThrow("確かめていない利用条件");
  });
});
