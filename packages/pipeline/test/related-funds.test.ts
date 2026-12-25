import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkIntegrity, relatedFundTargets } from "@gikai-lens/core";
import { loadDataset, writeDataset } from "@gikai-lens/core/node";
import type { Dataset, RelatedOrganization, Source } from "@gikai-lens/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prefectureOffice } from "../src/build/fund-offices.ts";
import type { FundsOffice, LocatedReport } from "../src/build/funds.ts";
import { recheckTargets } from "../src/build/funds-recheck.ts";
import {
  buildRelatedFundReports,
  type CoverReader,
  checkCover,
  coverNames,
  isRelatedOrgId,
  keepRelatedFundReports,
  mergeRelatedFundReports,
  nameIdentifies,
  relatedAsFunds,
} from "../src/build/related-funds.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import type { GridResult } from "../src/funds/grid.ts";
import { generateSampleDataset } from "../src/sample/generate.ts";
import { similarOrgNames } from "../src/sources/pref-funds.ts";

vi.mock("../src/funds/ocr.ts", async (original) => ({
  ...(await original<typeof import("../src/funds/ocr.ts")>()),
  openReport: async (files: readonly string[]) => files.map((file) => ({ file, pages: 3 })),
}));
// 総括表が2つある報告書：Claude に送らずに「合わない」で終わる
vi.mock("../src/funds/grid.ts", async (original) => ({
  ...(await original<typeof import("../src/funds/grid.ts")>()),
  prepareByGrid: async (): Promise<GridResult> => ({
    summary: 2,
    expenditure: 3,
    duplicates: [4],
    crossed: [],
    income: [],
    bands: [],
    refused: [],
    conflicts: [],
  }),
}));

const base = generateSampleDataset();
const current = base.memberships
  .filter((m) => m.chamberId === "kokkai-shugiin" && m.to === null)
  .map((m) => m.personId);
const [a = "", b = ""] = current;
const nameOf = (id: string) => base.people.find((p) => p.id === id)?.name.value ?? "";
const SOURCE_ID = base.politicalOrganizations[0]?.sourceId ?? "";
const TOKYO = { kind: "prefecture" as const, prefCode: "13" };
const row = (
  personId: string,
  name: string,
  hash: string,
  over: Partial<RelatedOrganization> = {},
): RelatedOrganization => ({
  id: `related-org-${personId}-${hash}`,
  personId,
  name,
  filedWith: TOKYO,
  categories: ["2"],
  sourceId: SOURCE_ID,
  ...over,
});
const group = { categories: ["3" as const], role: "member" as const };
const withOrgs = (relatedOrganizations: RelatedOrganization[]): Dataset => ({
  ...base,
  relatedOrganizations,
});

describe("読む団体のまとめ方", () => {
  it("政策研究団体は1つにまとめ、同じ名前のほかの団体はまとめない", () => {
    const t = relatedFundTargets(
      withOrgs([
        row(a, "架空政策研究会", "aaaa", group),
        row(b, "架空政策研究会", "aaaa", group),
        row(a, "架空会", "bbbb"),
        row(b, "架空会", "bbbb"),
      ]),
    );
    expect(t.map((x) => [x.id, x.group, x.personIds])).toEqual([
      ["related-group-aaaa", true, [a, b]],
      [`related-org-${a}-bbbb`, false, [a]],
      [`related-org-${b}-bbbb`, false, [b]],
    ]);
  });

  it("資金管理団体は除く。長音の書き方の違いは同じ団体とみる", () => {
    const own = {
      id: `fund-org-${a}`,
      personId: a,
      kind: "fund-management" as const,
      name: "架空ネットワ－ク",
      filedWith: TOKYO,
      sourceId: SOURCE_ID,
    };
    const ds = {
      ...withOrgs([
        row(a, "架空ネットワーク", "aaaa"),
        row(b, "架空ネットワーク", "aaaa"),
        row(a, "架空ネットワーク", "cccc", { filedWith: { kind: "minister" } }),
      ]),
      politicalOrganizations: [own],
    };
    expect(relatedFundTargets(ds).map((x) => x.id)).toEqual([
      `related-org-${b}-aaaa`,
      `related-org-${a}-cccc`,
    ]);
  });
});

describe("名簿どうしで名前が違う団体", () => {
  it("登録した議員の、その名前の団体だけを、資金管理団体と同じとみる", () => {
    const own = (personId: string) => ({
      id: `fund-org-${personId}`,
      personId,
      kind: "fund-management" as const,
      name: "別の書き方の会",
      filedWith: TOKYO,
      sourceId: SOURCE_ID,
    });
    const ids = relatedFundTargets({
      relatedOrganizations: [
        row("m5", "周平懇和会", "aaaa"),
        row("m5", "架空会", "bbbb"),
        row("m6", "周平懇和会", "aaaa"),
      ],
      politicalOrganizations: [own("m5"), own("m6")],
    }).map((t) => t.id);
    expect(ids).toEqual(["related-org-m5-bbbb", "related-org-m6-aaaa"]);
  });
});

describe("取り違えの確かめ", () => {
  it("政党の支部と、氏名の全部が入った団体だけを、名前で決める", () => {
    const by = (org: string, person = "見本 太郎") => nameIdentifies(org, person);
    expect(by("架空党東京都第一選挙区支部")).toBe("full");
    expect(by("見本太郎後援会")).toBe("full");
    expect(by("見本会")).toBe("part");
    expect(by("太郎と歩む会")).toBe("part");
    expect(by("青空会")).toBe("none");
    // 姓と名のつなぎ目の2字・姓や名の一部・1字の姓は数えない
    expect(by("本太会")).toBe("none");
    expect(by("見晴らし会")).toBe("none");
    expect(by("林間会", "林 一郎")).toBe("none");
  });

  it("表紙の氏名：1字違い（4字以上）は near。姓と名が離れていてよいのは、どちらも2字以上のとき", () => {
    expect(coverNames("代表者の氏名見本太郎", "見本 太郎")).toBe("exact");
    expect(coverNames("姓見本ふりがな名太郎", "見本 太郎")).toBe("exact");
    expect(coverNames("代表者の氏名見木太郎", "見本 太郎")).toBe("near");
    expect(coverNames("代表者の氏名見木大郎", "見本 太郎")).toBe("none");
    expect(coverNames("氏名林一都", "林 一郎")).toBe("none");
    expect(coverNames("見本次郎代表者の誠", "見本 誠")).toBe("none");
    expect(coverNames("", "見本 太郎")).toBe("none");
  });

  it("一般的な名前の都道府県の団体だけ、表紙を読む。見つかるまで読み方を変え、道具が落ちても続ける", async () => {
    let looks = 0;
    const run = (
      over: Partial<Parameters<typeof checkCover>[0]["target"]>,
      read: CoverReader,
      picked?: true,
    ) => {
      looks = 0;
      return checkCover(
        {
          target: { group: false, name: "青空会", filedWith: TOKYO, ...over },
          personName: "見本 太郎",
          hit: picked ? { picked } : {},
          pdf: [],
          dir: "",
        },
        async (...args) => {
          looks++;
          return read(...args);
        },
      );
    };
    const none: CoverReader = async () => "別の人";
    expect(await run({}, none)).toEqual({
      stop: expect.stringContaining("表紙に議員の氏名を確かめられない"),
    });
    expect(looks).toBe(4);
    // 1字違いと、姓か名だけの団体名は、読むが人が確かめる
    expect(await run({}, async () => "見木太郎")).toEqual({
      caution: expect.stringContaining("1字違って"),
    });
    expect(await run({ name: "見本会" }, none)).toEqual({
      caution: expect.stringContaining("姓か名だけ"),
    });
    const second: CoverReader = async (_p, _d, dpi) => {
      if (dpi === 200) throw new Error("落ちた");
      return "見本太郎";
    };
    expect(await run({}, second)).toBeNull();
    expect(looks).toBe(2);
    for (const [over, picked] of [
      [{ name: "架空党第一支部" }],
      [{ group: true }],
      [{ filedWith: { kind: "minister" as const } }],
      [{}, true],
    ] as const) {
      expect(await run(over, none, picked)).toBeNull();
      expect(looks).toBe(0);
    }
  });
});

describe("読み取り", () => {
  const sourceOf = (id: string): Source => ({
    id,
    url: "https://a.example/",
    title: "x",
    publisher: "x",
    retrievedAt: "2026-12-17",
    licenseId: "prefecture",
  });
  const run = async (
    ds: Dataset,
    opts: {
      body?: (url: string) => string;
      cover?: string;
      locate?: FundsOffice["locate"];
      retryNotFound?: boolean;
    } = {},
  ) => {
    const fetched: string[] = [];
    const result = await buildRelatedFundReports(
      ds,
      {
        fetcher: new PoliteFetcher({
          retries: 0,
          minIntervalMs: 0,
          fetchImpl: (async (u: string) => {
            fetched.push(u);
            return new Response(opts.body?.(u) ?? u);
          }) as unknown as typeof fetch,
        }),
        office: {
          year: 2025,
          title: "x",
          what: "資金管理団体",
          covers: () => true,
          locate:
            opts.locate ??
            (async (org): Promise<LocatedReport> => ({
              kind: "found",
              pdfUrl: `https://a.example/${org.id}.pdf`,
              source: sourceOf(`src-pref-fund-report-2025-${org.personId}`),
            })),
        },
        today: "2026-12-23",
        client: null,
        retryNotFound: opts.retryNotFound ?? false,
      },
      async () => opts.cover ?? "",
    );
    return { ...result, fetched };
  };

  it("団体ごとに記録し、出典の ID も団体ごと。政策研究団体は1回だけ読む", async () => {
    const ds = withOrgs([
      row(a, "架空党第一支部", "aaaa"),
      row(a, "架空党第二支部", "bbbb"),
      row(a, "架空政策研究会", "cccc", group),
      row(b, "架空政策研究会", "cccc", group),
    ]);
    const r = await run(ds);
    expect(r.fetched).toHaveLength(3);
    expect(r.reports.map((x) => x.id).sort()).toEqual([
      "related-fund-report-2025-related-group-cccc",
      `related-fund-report-2025-related-org-${a}-aaaa`,
      `related-fund-report-2025-related-org-${a}-bbbb`,
    ]);
    expect(new Set(r.reports.map((x) => x.sourceId)).size).toBe(3);
    for (const x of r.reports) expect(x).not.toHaveProperty("personId");
    // 合わせたデータは、資金管理団体の結果をそのまま残し、もう一度動かすと読まない
    const merged = { ...ds, ...mergeRelatedFundReports(ds, r) };
    expect(merged.fundReports).toEqual(ds.fundReports);
    const again = await run(merged);
    expect(again.logs.map((l) => l.status)).toEqual(["skipped", "skipped", "skipped"]);
    // 1つを読み直しても、ほかの結果と出典は残る
    const one = mergeRelatedFundReports(merged, { reports: [r.reports[0] as never], sources: [] });
    expect(one.relatedFundReports).toEqual(merged.relatedFundReports);
  });

  it("表紙に氏名がなければ、記録も出典も残さない", async () => {
    const ds = withOrgs([row(a, "青空会", "aaaa")]);
    const r = await run(ds, { cover: "別の人" });
    expect(r.reports).toEqual([]);
    expect(r.sources).toEqual([]);
    expect(r.logs).toMatchObject([
      { status: "error", detail: expect.stringContaining("表紙に議員の氏名を確かめられない") },
    ]);
    expect((await run(ds, { cover: nameOf(a) })).reports).toHaveLength(1);
  });

  it("人が確かめるものは、読んで記録し、理由を残す", async () => {
    const person = nameOf(a).split(/[\s　]+/)[0] ?? "";
    const r = await run(withOrgs([row(a, `${person}会`, "aaaa")]), { cover: "別の人" });
    expect(r.reports).toHaveLength(1);
    expect(r.logs[0]?.caution).toContain("姓か名だけ");
  });

  it("同じ議員の2つの団体が同じ PDF なら、その2つだけを取り下げる", async () => {
    const ds = withOrgs([
      row(a, "架空党第一支部", "aaaa"),
      row(a, "架空党第二支部", "bbbb"),
      row(a, "架空党第三支部", "cccc"),
    ]);
    const r = await run(ds, { body: (u) => (u.includes("aaaa") ? "別" : "同じ") });
    expect(r.reports.map((x) => x.orgId)).toEqual([`related-org-${a}-aaaa`]);
    expect(r.logs.map((l) => l.status)).toEqual(["mismatch", "error", "error"]);
  });

  it("一覧にない団体は「見つからない」と記録する。都道府県の一覧の出典は1つ", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gikai-related-"));
    try {
      const office = prefectureOffice({
        fetcher: new PoliteFetcher({
          retries: 0,
          minIntervalMs: 0,
          fetchImpl: (async () =>
            new Response(
              '<meta charset="utf-8"><h1>一覧</h1><a href="/1.pdf">架空党代一支部</a>',
            )) as unknown as typeof fetch,
        }),
        repoRoot: dir,
        year: 2025,
        today: "2026-12-23",
        prefectures: [{ code: "13", name: "架空都" }],
        related: true,
        sites: [
          {
            prefCode: "13",
            cite: { to: "pdf" },
            years: { 2025: { pages: [], relatedPages: [{ url: "https://a.example/list.html" }] } },
          },
        ],
        blocked: [],
      });
      const ds = withOrgs([row(a, "架空党第一支部", "aaaa"), row(b, "架空党第二支部", "bbbb")]);
      const r = await run(ds, { locate: office.locate });
      expect(r.reports.map((x) => [x.status, x.sourceId])).toEqual([
        ["not-found", "src-related-pref-fund-reports-2025-13"],
        ["not-found", "src-related-pref-fund-reports-2025-13"],
      ]);
      expect(r.reports[0]?.note).toContain("登録した1ページ");
      expect(r.reports[0]?.note).not.toContain("架空党代一支部");
      expect(r.logs[0]?.detail).toContain("似た名前：「架空党代一支部」");
      const merged = { ...ds, ...mergeRelatedFundReports(ds, r) };
      expect(merged.sources.filter((s) => s.id.startsWith("src-related-"))).toHaveLength(1);
      // 記録があれば飛ばし、retryNotFound のときだけ探し直す
      expect((await run(merged)).logs.map((l) => l.status)).toEqual(["skipped", "skipped"]);
      const again = await run(merged, { retryNotFound: true });
      expect(again.logs.map((l) => l.status)).toEqual(["mismatch", "mismatch"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("差し替えの確かめ", () => {
  it("資金管理団体と一緒に並べ、1人の複数の団体も、政策研究団体（1回だけ）も確かめる", () => {
    const orgs = [
      row(a, "架空党第一支部", "aaaa"),
      row(a, "架空党第二支部", "bbbb"),
      row(a, "架空政策研究会", "cccc", group),
      row(b, "架空政策研究会", "cccc", group),
    ];
    const ds = withOrgs(orgs);
    const reports = relatedFundTargets(ds).map((t) => ({
      id: `related-fund-report-2025-${t.id}`,
      orgId: t.id,
      year: 2025,
      status: "not-found" as const,
      sourceId: SOURCE_ID,
      note: "x",
      checkedOn: "2026-12-23",
    }));
    const related = relatedAsFunds({ ...ds, relatedFundReports: reports });
    // 何人もに関係する団体には、--only の議員がいれば、その人をあてる
    const groupPerson = (only?: ReadonlySet<string>) =>
      relatedAsFunds(ds, only).orgs.find((o) => o.id === "related-group-cccc")?.personId;
    expect(groupPerson(new Set([a]))).toBe(a);
    expect(groupPerson(new Set([b]))).toBe(b);
    const own = recheckTargets(ds, 2025, null);
    const all = recheckTargets(
      {
        politicalOrganizations: [...ds.politicalOrganizations, ...related.orgs],
        fundReports: [...ds.fundReports, ...related.reports],
      },
      2025,
      null,
    );
    expect(own.length).toBeGreaterThan(0);
    expect(own.some((t) => isRelatedOrgId(t.org.id))).toBe(false);
    expect(all).toHaveLength(own.length + 3);
    expect(
      all
        .filter((t) => isRelatedOrgId(t.org.id))
        .map((t) => t.org.id)
        .sort(),
    ).toEqual(["related-group-cccc", `related-org-${a}-aaaa`, `related-org-${a}-bbbb`]);
  });
});

describe("似た名前", () => {
  it("2字までの違いと、含む名前を出す。番号だけ違う支部と、離れた名前は出さない", () => {
    const of = (org: string, ...labels: string[]) =>
      similarOrgNames(
        labels.map((label) => ({ label })),
        org,
      );
    expect(of("見本太郎後援会", "見本太朗後援会", "見本太郎後援会連合会", "青空会")).toEqual([
      "見本太朗後援会",
      "見本太郎後援会連合会",
    ]);
    expect(of("架空党第一支部", "架空党第二支部", "架空党第十支部")).toEqual([]);
    expect(of("青空会", "青雲会", "赤道会")).toEqual(["青雲会"]);
  });
});

describe("保存と引き継ぎ", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });
  const org = row(a, "架空党第一支部", "aaaa");
  const report = {
    id: `related-fund-report-2025-${org.id}`,
    orgId: org.id,
    year: 2025,
    status: "not-found" as const,
    sourceId: SOURCE_ID,
    note: "見つからない",
    checkedOn: "2026-12-23",
  };
  const ds: Dataset = { ...withOrgs([org]), relatedFundReports: [report] };

  it("書き出して読み直すと同じ。結果がなくなればファイルも消える", async () => {
    dir = await mkdtemp(join(tmpdir(), "gikai-related-"));
    await writeDataset(dir, ds);
    expect((await loadDataset(dir)).relatedFundReports).toEqual([report]);
    await writeDataset(dir, { ...ds, relatedFundReports: [] });
    expect((await loadDataset(dir)).relatedFundReports).toEqual([]);
  });

  it("名簿から消えた団体の結果は引き継がず、整合性の検証でも見つける", () => {
    expect(keepRelatedFundReports(ds, ds)).toMatchObject({ reports: [report], dropped: 0 });
    const gone = { ...ds, relatedOrganizations: [] };
    expect(keepRelatedFundReports(ds, gone)).toMatchObject({ reports: [], dropped: 1 });
    const problems = (x: Dataset) =>
      checkIntegrity(x, base.manifest.generatedAt).filter((p) => p.includes(report.id));
    expect(problems(ds)).toEqual([]);
    expect(problems(gone)).toHaveLength(1);
    expect(problems({ ...ds, relatedFundReports: [{ ...report, status: "ok" }] })).toHaveLength(1);
  });
});
