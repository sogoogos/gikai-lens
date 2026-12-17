import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import {
  buildFundReports,
  type FundsContext,
  type FundsOffice,
  type LocatedReport,
} from "../src/build/funds.ts";
import {
  recheckFundReports,
  recheckNotes,
  recheckTargets,
  recheckTurn,
} from "../src/build/funds-recheck.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import type { SummaryRead } from "../src/funds/extract.ts";
import { generateSampleDataset } from "../src/sample/generate.ts";
import { publicationInUrl } from "../src/sources/soumu-funds.ts";

// PDF を画像にして読む道具（poppler・tesseract）の代わり。2ページ目が その2、3ページ目が その13 の、3ページの報告書
vi.mock("../src/funds/ocr.ts", async (original) => ({
  ...(await original<typeof import("../src/funds/ocr.ts")>()),
  pageCount: async () => 3,
  renderPage: async (_pdf: string, page: number, _dpi: number, out: string) => {
    await writeFile(`${out}.png`, `page ${page}`);
    return `${out}.png`;
  },
  ocr: async (png: string) => {
    const page = Number(/(\d+)\.png$/.exec(png)?.[1]);
    const text = ["", "表紙", "収支の総括表", "支出の総括表"][page] ?? "";
    return {
      width: 1754,
      height: 310,
      lines: [{ top: 10, bottom: 30, left: 10, right: 300, text }],
    };
  },
}));

const READ: SummaryRead = {
  summary: {
    incomeTotal: 1_000_000,
    carriedFromLastYear: 500_000,
    incomeThisYear: 500_000,
    expenditureTotal: 600_000,
    carriedToNextYear: 400_000,
  },
  membershipFees: { amount: 100_000, members: 10 },
  donations: {
    individual: 300_000,
    specifiedOfIndividual: 0,
    corporate: 0,
    politicalOrg: 100_000,
    subtotal: 400_000,
    viaMediation: 0,
    partyAnonymous: 0,
    total: 400_000,
  },
  ordinary: {
    personnel: 0,
    utilities: 10_000,
    supplies: 20_000,
    office: 70_000,
    subtotal: 100_000,
  },
  political: {
    organization: 200_000,
    election: 0,
    business: {
      total: 300_000,
      publication: 0,
      advertising: 0,
      fundraisingParty: 300_000,
      other: 0,
    },
    research: 0,
    donationsGrants: 0,
    other: 0,
    subtotal: 500_000,
  },
  expenditureTotal: 600_000,
  corrections: [],
  unreadable: [],
};

const PDF_URL = "https://a.example/1.pdf";
const BODY = new TextEncoder().encode("架空の報告書");
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const ds = generateSampleDataset();
const org = ds.politicalOrganizations[0];
if (!org) throw new Error("サンプルに資金管理団体がない");
const source = {
  id: "src-pref-fund-report-2025-x",
  url: "https://a.example/",
  title: "x",
  publisher: "x",
  retrievedAt: "2026-12-17",
  licenseId: "prefecture" as const,
};
const office = (hit: LocatedReport, year = 2025): FundsOffice => ({
  year,
  title: "x",
  what: "x",
  covers: () => true,
  locate: async () => hit,
});
const fetcher = (respond: () => Response) =>
  new PoliteFetcher({
    retries: 0,
    minIntervalMs: 0,
    fetchImpl: (async () => respond()) as unknown as typeof fetch,
  });
const client = {
  messages: {
    create: async () =>
      ({
        content: [{ type: "text", text: JSON.stringify(READ) }],
        stop_reason: "end_turn",
        usage: { input_tokens: 10, output_tokens: 5 },
      }) as unknown as Anthropic.Message,
  },
};
const context = (over: Partial<FundsContext> & Pick<FundsContext, "office">): FundsContext => ({
  fetcher: fetcher(() => new Response(BODY)),
  today: "2026-12-17",
  client,
  only: new Set([org.personId]),
  redo: true,
  ...over,
});

describe("報告書を読んで記録する", () => {
  it("照合が合えば数値を載せ、PDF にリンクしない届出先の印を残す", async () => {
    const hit = { kind: "found" as const, pdfUrl: PDF_URL, source, notLinked: true as const };
    const r = await buildFundReports(ds, context({ office: office(hit) }));
    expect(r.logs.map((l) => [l.status, l.detail])).toEqual([
      ["ok", "ページ 3、その2 2・その13 3・その3〜6 なし"],
    ]);
    expect(r.reports[0]).toMatchObject({
      status: "ok",
      sourceId: source.id,
      pdf: { sha256: sha256(BODY), pages: 3, notLinked: true },
      values: { summary: { incomeThisYear: 500_000 } },
    });
    const linked = await buildFundReports(
      ds,
      context({ office: office({ kind: "found", pdfUrl: PDF_URL, source }) }),
    );
    expect(linked.reports[0]?.pdf).not.toHaveProperty("notLinked");
  });

  it("取得に失敗したら記録せず、PDF にリンクしない届出先では理由に URL を出さない", async () => {
    const hit = { kind: "found" as const, pdfUrl: PDF_URL, source, notLinked: true as const };
    const r = await buildFundReports(
      ds,
      context({
        office: office(hit),
        fetcher: fetcher(() => new Response("", { status: 404 })),
      }),
    );
    expect(r.reports).toEqual([]);
    expect(r.logs).toMatchObject([{ status: "error", detail: "HTTP 404: （報告書の PDF）" }]);
  });

  it("同じ年分の読み直しでは、同じ PDF でも止めない。前の年分と同じ PDF なら止める", async () => {
    const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
    const prev = ds.fundReports.find((x) => x.orgId === org.id);
    if (!prev) throw new Error("サンプルに読み取り結果がない");
    const pdf = {
      sha256: sha256(BODY),
      pages: 3,
      read: { summary: 2, expenditure: 3, income: [] },
    };
    const data = { ...ds, fundReports: [{ ...prev, year: 2025, pdf }] };
    const again = await buildFundReports(data, context({ office: office(hit, 2025) }));
    expect(again.logs.map((l) => l.status)).toEqual(["ok"]);
    const next = await buildFundReports(data, context({ office: office(hit, 2026) }));
    expect(next.logs).toMatchObject([
      { status: "error", detail: expect.stringContaining("2025年分の報告書と同じ PDF") },
    ]);
  });
});

describe("報告書が差し替わっていないかの確かめ", () => {
  const pdfOf = (sha: string) => ({
    sha256: sha,
    pages: 3,
    read: { summary: 2, expenditure: 3, income: [] },
  });
  const report = (personId: string, year: number, sha: string | null) => ({
    id: `fund-report-${year}-fund-org-${personId}`,
    orgId: `fund-org-${personId}`,
    personId,
    year,
    status: "ok" as const,
    sourceId: "src-x",
    checkedOn: "2026-12-10",
    ...(sha ? { pdf: pdfOf(sha) } : {}),
  });
  const orgOf = (personId: string, prefCode: string | null) => ({
    id: `fund-org-${personId}`,
    personId,
    kind: "fund-management" as const,
    name: `${personId}の会`,
    filedWith: prefCode ? { kind: "prefecture" as const, prefCode } : { kind: "minister" as const },
    sourceId: "src-x",
  });

  it("いちばん新しい年分の、PDF を読んだ報告書だけを、届出先ごとにまとめて並べる", () => {
    const data = {
      politicalOrganizations: [
        orgOf("m1", "13"),
        orgOf("m2", null),
        orgOf("m3", "01"),
        orgOf("m10", null),
      ],
      fundReports: [
        report("m1", 2025, "a"),
        report("m1", 2024, "b"),
        report("m2", 2025, "c"),
        report("m3", 2025, null),
        report("m10", 2025, "d"),
      ],
    };
    expect(recheckTargets(data, null).map((t) => t.org.personId)).toEqual(["m2", "m10", "m1"]);
  });

  it("30日で、全部を1回ずつ確かめる。1日の数はほぼ同じ", () => {
    const ids = Array.from({ length: 365 }, (_, i) => `m${i + 1}`);
    const data = {
      politicalOrganizations: ids.map((id) => orgOf(id, null)),
      fundReports: ids.map((id) => report(id, 2025, "a")),
    };
    const days = Array.from({ length: 30 }, (_, i) =>
      new Date(Date.UTC(2026, 11, 20 + i)).toISOString().slice(0, 10),
    );
    const perDay = days.map((d) => recheckTargets(data, recheckTurn(d)).map((t) => t.org.personId));
    expect(perDay.flat().sort()).toEqual([...ids].sort());
    expect(Math.max(...perDay.map((x) => x.length))).toBeLessThanOrEqual(13);
    expect(Math.min(...perDay.map((x) => x.length))).toBeGreaterThanOrEqual(12);
  });

  const check = (sha: string, hit: LocatedReport, respond = () => new Response(BODY)) =>
    recheckFundReports([{ org: orgOf("m1", "13"), report: report("m1", 2025, sha) }], {
      fetcher: fetcher(respond),
      officeOf: async () => office(hit),
      personName: () => "架空 一郎",
    });
  const found = { kind: "found" as const, pdfUrl: PDF_URL, source, notLinked: true as const };

  it("同じ PDF なら何も知らせない。違えば、読み直し方を知らせる", async () => {
    const data = { politicalOrganizations: [orgOf("m1", "13")] };
    const same = await check(sha256(BODY), found);
    expect(same).toEqual([{ personId: "m1", kind: "same" }]);
    expect(recheckNotes(same, data, () => "架空 一郎")).toEqual([]);
    const changed = await check("0".repeat(64), {
      ...found,
      note: "一覧に「令和8年12月1日訂正」とある。",
    });
    const [note] = recheckNotes(changed, data, () => "架空 一郎");
    expect(note).toContain(
      "PDF が、2026-12-10 に読んだものと違う（一覧に「令和8年12月1日訂正」とある）",
    );
    expect(note).toContain("office を prefecture、only を m1、redo をオン");
    expect(note).not.toContain(PDF_URL);
  });

  it("一覧からなくなったら知らせる。取得できなければ、変わったとは言わない", async () => {
    const gone = await check("a", { kind: "unresolved", detail: "見つからない" });
    expect(gone).toMatchObject([
      { kind: "changed", detail: expect.stringContaining("見つからない") },
    ]);
    const failed = await check("a", found, () => new Response("", { status: 503 }));
    expect(failed).toMatchObject([{ kind: "failed" }]);
    const [note] = recheckNotes(failed, { politicalOrganizations: [orgOf("m1", "13")] }, () => "x");
    expect(note).toContain("確かめられなかった");
    expect(note).not.toContain(PDF_URL);
  });

  it("総務省の定期公表の回を、報告書の URL から読む", () => {
    const base = "https://www.soumu.go.jp/senkyo/seiji_s/seijishikin";
    expect(publicationInUrl(`${base}/contents/SS20261127/1.pdf`)).toBe("SS20261127");
    expect(publicationInUrl(`${base}/reports/SS20261127/SG/index.html`)).toBe("SS20261127");
    expect(publicationInUrl("https://a.example/1.pdf")).toBeNull();
  });
});
