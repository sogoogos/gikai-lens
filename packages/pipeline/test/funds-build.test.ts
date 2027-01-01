import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { FundReport } from "@gikai-lens/schema";
import { describe, expect, it, vi } from "vitest";
import {
  buildFundReports,
  type FundsContext,
  type FundsOffice,
  type LocatedReport,
} from "../src/build/funds.ts";
import {
  type RecheckChange,
  recheckFundReports,
  recheckNotes,
  recheckTargets,
  recheckTurn,
  rereadRequests,
} from "../src/build/funds-recheck.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import { FUNDS_MODELS, fundsCost, type SummaryRead, withModel } from "../src/funds/extract.ts";
import type { GridResult } from "../src/funds/grid.ts";
import { generateSampleDataset } from "../src/sample/generate.ts";
import { publicationInUrl } from "../src/sources/soumu-funds.ts";

// PDF を画像にして読む道具（poppler・tesseract）の代わり。3ページの報告書
const renders: string[] = [];
/** 開いた PDF の中身（順番どおり） */
const opened: string[][] = [];
vi.mock("../src/funds/ocr.ts", async (original) => ({
  ...(await original<typeof import("../src/funds/ocr.ts")>()),
  openReport: async (files: readonly string[]) => {
    opened.push(await Promise.all(files.map((f) => readFile(f, "utf8"))));
    return files.map((file) => ({ file, pages: 3 }));
  },
  renderPage: async (_pdf: unknown, page: number, dpi: number, out: string) => {
    renders.push(`${page}@${dpi}`);
    await writeFile(`${out}.png`, `page ${page}`);
    return `${out}.png`;
  },
}));
/** 2ページ目が その2、3ページ目が その13 */
const GRID: GridResult = {
  summary: 2,
  expenditure: 3,
  duplicates: [],
  crossed: [],
  income: [],
  bands: [],
  refused: [],
  conflicts: [],
};
let grid = GRID;
/** 解像度ごとの答え（なければ grid）。Error なら、OCR の道具が落ちたことにする */
let byDpi: Record<number, GridResult | Error> = {};
/** 見分けた解像度 */
const surveyed: number[] = [];
vi.mock("../src/funds/grid.ts", async (original) => ({
  ...(await original<typeof import("../src/funds/grid.ts")>()),
  prepareByGrid: async (_pdf: unknown, _pages: number, _dir: string, dpi: number) => {
    surveyed.push(dpi);
    const g = byDpi[dpi] ?? grid;
    if (g instanceof Error) throw g;
    return g;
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
/** 呼ぶたびに、次の答えを返す（なくなれば最後の答え） */
const answering = (...answers: unknown[]) => {
  const left = [...answers];
  return {
    messages: {
      create: async () =>
        ({
          content: [
            { type: "text", text: JSON.stringify(left.length > 1 ? left.shift() : left[0]) },
          ],
          stop_reason: "end_turn",
          usage: { input_tokens: 10, output_tokens: 5 },
        }) as unknown as Anthropic.Message,
    },
  };
};
const client = answering(READ);
const context = (over: Partial<FundsContext> & Pick<FundsContext, "office">): FundsContext => ({
  fetcher: fetcher(() => new Response(BODY)),
  today: "2026-12-17",
  client,
  only: new Set([org.personId]),
  redo: true,
  ...over,
});

describe("報告書を読んで記録する", () => {
  it("運営者が保存した PDF は、取得せずに手元のファイルを読み、その印を残す", async () => {
    const saved = await mkdtemp(join(tmpdir(), "gikai-saved-"));
    try {
      const localPath = join(saved, `${org.personId}.pdf`);
      await writeFile(localPath, BODY);
      const hit = {
        kind: "found" as const,
        pdfUrl: "https://blocked.example/",
        source,
        notLinked: true as const,
        localPath,
      };
      const refuse = fetcher(() => {
        throw new Error("取得してはいけない");
      });
      const r = await buildFundReports(ds, context({ office: office(hit), fetcher: refuse }));
      expect(r.logs.map((l) => l.status)).toEqual(["ok"]);
      expect(r.reports[0]).toMatchObject({
        pdf: { sha256: sha256(BODY), notLinked: true, manual: true },
      });
    } finally {
      await rm(saved, { recursive: true, force: true });
    }
  });

  it("PDF が分かれている報告書は、順に続けて読み、続けたもののハッシュを残す", async () => {
    const hit = {
      kind: "found" as const,
      pdfUrl: PDF_URL,
      restUrls: ["https://a.example/2.pdf"],
      source,
    };
    let n = 0;
    const inOrder = fetcher(() => new Response(`その${++n}`));
    opened.length = 0;
    const r = await buildFundReports(ds, context({ office: office(hit), fetcher: inOrder }));
    expect(r.logs.map((l) => l.status)).toEqual(["ok"]);
    expect(opened).toEqual([["その1", "その2"]]);
    expect(r.reports[0]).toMatchObject({
      pdf: { sha256: sha256(new TextEncoder().encode("その1その2")), pages: 6 },
    });
    // 総括表が2つめにあれば、ページへのリンクが合わないので記録しない
    grid = { ...GRID, summary: 5, expenditure: 6 };
    try {
      const late = await buildFundReports(ds, context({ office: office(hit) }));
      expect(late.logs).toMatchObject([{ status: "error" }]);
      expect(late.reports).toEqual([]);
    } finally {
      grid = GRID;
    }
  });

  it("「取り込まない」の結果がある団体は、retryNotCollected のときだけ読み直す", async () => {
    const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
    const before = {
      ...ds,
      fundReports: [
        ...ds.fundReports.filter((x) => x.orgId !== org.id || x.year !== 2025),
        {
          id: `fund-report-2025-${org.id}`,
          orgId: org.id,
          personId: org.personId,
          year: 2025,
          status: "not-collected" as const,
          sourceId: source.id,
          note: "断られている",
          checkedOn: "2026-12-10",
        },
      ],
    };
    const skip = await buildFundReports(before, context({ office: office(hit), redo: false }));
    expect(skip.logs.map((l) => l.status)).toEqual(["skipped"]);
    const again = await buildFundReports(
      before,
      context({ office: office(hit), redo: false, retryNotCollected: true }),
    );
    expect(again.logs.map((l) => l.status)).toEqual(["ok"]);
  });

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

  describe("読めないとき・読み直すとき", () => {
    const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
    const run = async (over: Partial<GridResult>, answers: unknown[] = [READ]) => {
      grid = { ...GRID, ...over };
      renders.length = 0;
      try {
        return await buildFundReports(
          ds,
          context({ office: office(hit), client: answering(...answers) }),
        );
      } finally {
        grid = GRID;
      }
    };
    const wrong = { ...READ, expenditureTotal: 1 };

    it("合計が合わなければ、細かい画像でもう1回だけ読む。合えばその数値を使う", async () => {
      const r = await run({}, [wrong, READ]);
      expect(r.reports[0]).toMatchObject({
        status: "ok",
        values: { expenditure: { total: 600_000 } },
      });
      expect(renders).toEqual(["2@150", "3@150", "2@220", "3@220"]);
      expect(r.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
      // 2回とも合わなければ、はじめの読みを記録する
      const other = { ...READ, ordinary: { ...READ.ordinary, subtotal: 1 } };
      const never = await run({}, [wrong, other]);
      expect(renders).toHaveLength(4);
      expect(never.reports[0]).toMatchObject({
        status: "mismatch",
        note: "合わない式：支出の合計 = 経常経費 + 政治活動費、その2 の支出総額 = その13 の合計",
      });
      expect(never.reports[0]).not.toHaveProperty("values");
      // はじめの読みで合えば、読み直さない
      await run({});
      expect(renders).toHaveLength(2);
    });

    it("総括表が2つ以上あれば、何も送らない", async () => {
      const r = await run({ duplicates: [4] });
      expect(renders).toEqual([]);
      expect(r.usage.inputTokens).toBe(0);
      expect(r.reports[0]).toMatchObject({
        status: "mismatch",
        note: "総括表（その2・その13）のページがほかにもある（4）",
      });
      const none = await run({ summary: 0 });
      expect(none.reports[0]?.status).toBe("mismatch");
      expect(renders).toEqual([]);
    });

    it("運営者が使うページを決めた報告書は、登録のとおりに見分けられたときだけ読む", async () => {
      const read = async (body: Uint8Array, over: Partial<GridResult> = {}) => {
        grid = { ...GRID, summary: 1, duplicates: [2], ...over };
        const confirmedPages = [
          {
            pdfUrl: PDF_URL,
            pages: 3,
            sha256: sha256(body),
            summary: 1,
            expenditure: 3,
            unused: [2],
          },
        ];
        const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
        try {
          return await buildFundReports(ds, context({ office: office(hit), confirmedPages }));
        } finally {
          grid = GRID;
        }
      };
      const ok = await read(BODY);
      expect(ok.reports[0]).toMatchObject({
        status: "ok",
        pdf: { read: { summary: 1, expenditure: 3 } },
      });
      // 総括表が2組あったことを、原本と見比べる人に知らせる
      expect(ok.logs[0]?.detail).toContain("運営者が決めたページ（使わない総括表 2）");
      // 訂正した総括表を見分けられず、訂正前のもの（2ページ目）だけが見つかった：何も送らずに止まる
      renders.length = 0;
      const lost = await read(BODY, { summary: 2, duplicates: [] });
      expect(renders).toEqual([]);
      expect(lost.reports[0]).toMatchObject({
        status: "mismatch",
        note: "総括表（その2・その13）のページがほかにもある（1）",
      });
      expect(lost.reports[0]).not.toHaveProperty("values");
      // 中身の違う PDF（差し替え）は、これまでどおり止まる
      expect((await read(new TextEncoder().encode("差し替え前"))).reports[0]).toMatchObject({
        status: "mismatch",
        note: "総括表（その2・その13）のページがほかにもある（2）",
      });
    });

    it("訂正した書類にない収入の項目は、運営者が原本で読んだ合計で照合する。金額が違えば載せない", async () => {
      // 本年の収入 500,000円のうち、党費は 90,000円。残りの 10,000円の「その他の収入」は、うしろの書類にしかない
      const short = { ...READ, membershipFees: { amount: 90_000, members: 10 } };
      const read = async (total?: number) => {
        grid = { ...GRID, summary: 1, expenditure: 2, duplicates: [] };
        const income =
          total === undefined ? {} : { income: [{ page: 3, section: 6 as const, total }] };
        const confirmedPages = [
          {
            pdfUrl: PDF_URL,
            pages: 3,
            sha256: sha256(BODY),
            summary: 1,
            expenditure: 2,
            unused: [],
            ...income,
          },
        ];
        const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
        try {
          return await buildFundReports(
            ds,
            context({ office: office(hit), client: answering(short), confirmedPages }),
          );
        } finally {
          grid = GRID;
        }
      };
      const ok = await read(10_000);
      expect(ok.reports[0]).toMatchObject({
        status: "ok",
        values: { income: { membershipFees: 90_000, other: 10_000, grants: 0 } },
        // 画面の原本へのリンクに、そのページが入る
        pdf: { read: { summary: 1, expenditure: 2, income: [3], incomeBands: [3] } },
      });
      expect(ok.logs[0]?.detail).toContain("原本で読んだ収入の合計 3ページ");
      // データの Pull Request に、項目・ページ・金額を出す
      expect(ok.logs[0]?.confirmed?.income).toEqual([{ page: 3, section: 6, total: 10_000 }]);
      for (const wrong of [await read(9_999), await read()]) {
        expect(wrong.reports[0]).toMatchObject({
          status: "mismatch",
          note: "合わない式：本年の収入 = 党費 + 寄附 + (3)〜(6)",
        });
        expect(wrong.reports[0]).not.toHaveProperty("values");
      }
    });

    it("収入の合計を登録した報告書で、訂正した書類にも収入の項目のページが見つかったら、何も送らずに止まる", async () => {
      // うしろの書類の総括表は見つからず、重なりでは気づけない
      grid = { ...GRID, summary: 1, expenditure: 3, income: [2], duplicates: [] };
      const confirmedPages = [
        {
          pdfUrl: PDF_URL,
          pages: 3,
          sha256: sha256(BODY),
          summary: 1,
          expenditure: 3,
          unused: [],
          income: [{ page: 3, section: 6 as const, total: 10_000 }],
        },
      ];
      let sent = 0;
      const client = answering(READ);
      const create = client.messages.create;
      client.messages.create = async () => {
        sent++;
        return create();
      };
      const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
      try {
        const r = await buildFundReports(
          ds,
          context({ office: office(hit), client, confirmedPages }),
        );
        expect(r.reports[0]).toMatchObject({
          status: "mismatch",
          note: "収入の合計を登録した報告書で、訂正した書類にも収入の項目のページがある（2）",
        });
        expect(r.reports[0]).not.toHaveProperty("values");
        expect(sent).toBe(0);
      } finally {
        grid = GRID;
      }
    });

    describe("支出の総括表のページがない報告書", () => {
      const single = {
        ...READ,
        detailed: false,
        otherIncome: { business: 0, loans: 0, grants: 0, other: 0 },
      };

      it("支出が 0 円なら載せ、そのページを書かない。支出があれば載せない", async () => {
        const summary = {
          ...READ.summary,
          expenditureTotal: 0,
          carriedToNextYear: READ.summary.incomeTotal,
        };
        const r = await run({ expenditure: 0 }, [{ ...single, summary }]);
        expect(r.reports[0]).toMatchObject({
          status: "ok",
          values: { expenditure: { total: 0 } },
          pdf: { read: { summary: 2 } },
        });
        expect(r.reports[0]?.pdf?.read).not.toHaveProperty("expenditure");
        const spent = await run({ expenditure: 0 }, [single]);
        expect(renders).toEqual(["2@150"]);
        expect(spent.reports[0]).toMatchObject({
          status: "mismatch",
          note: "その13（支出の総括表）のページを見分けられない",
        });
      });

      it("内訳がすべて その2 に載っている様式では、帯を送らず、どの内訳も その2 のページとして書く", async () => {
        const bands = [{ page: 3, section: 3 as const, total: Buffer.from("x") }];
        const r = await run({ expenditure: 0, income: [3], bands }, [
          { ...single, detailed: true },
        ]);
        expect(r.usage.inputTokens).toBe(10);
        expect(r.reports[0]).toMatchObject({
          status: "ok",
          values: { expenditure: { total: 600_000 } },
          pdf: { read: { summary: 2, expenditure: 2, incomeBands: [2] } },
        });
      });
    });

    describe("解像度を変えて見分け直す", () => {
      const look = async (
        dpis: Record<number, GridResult | Error>,
        answers: unknown[] = [READ],
      ) => {
        byDpi = dpis;
        surveyed.length = 0;
        try {
          return await run({}, answers);
        } finally {
          byDpi = {};
        }
      };
      const band = (page: number) => ({ page, section: 3 as const, total: Buffer.from("x") });
      const business = { ...READ.summary, incomeThisYear: 600_000, incomeTotal: 1_100_000 };
      const withBusiness = {
        ...READ,
        summary: { ...business, carriedToNextYear: 500_000 },
      };
      const bandRead = { pages: [{ pageSubtotal: 100_000, under100k: -1, total: 100_000 }] };

      it("見分けられれば、ほかの解像度では見分けない", async () => {
        await look({});
        expect(surveyed).toEqual([200]);
      });

      it("支出の総括表が見つからなければ、ほかの解像度でも見分け、2回以上でそろえば使う", async () => {
        const r = await look({ 200: { ...GRID, expenditure: 0 } });
        expect(surveyed).toEqual([200, 205, 210]);
        expect(r.reports[0]).toMatchObject({ status: "ok", pdf: { read: { expenditure: 3 } } });
        expect(r.logs[0]?.detail).toContain("（解像度を変えて 3 回見分けた）");
        // 1回だけなら使わない
        const single = {
          ...READ,
          detailed: false,
          otherIncome: { business: 0, loans: 0, grants: 0, other: 0 },
        };
        const once = await look(
          { 200: { ...GRID, expenditure: 0 }, 210: { ...GRID, expenditure: 0 } },
          [single],
        );
        expect(once.reports[0]).toMatchObject({
          status: "mismatch",
          note: "その13（支出の総括表）のページを見分けられない",
        });
      });

      it("OCR の道具が落ちたら、次の解像度で見分け、落ちたことを記録に出す。どれでも落ちれば記録しない", async () => {
        const r = await look({ 200: new Error("落ちた") });
        expect(surveyed).toEqual([200, 205]);
        expect(r.reports[0]?.status).toBe("ok");
        expect(r.logs[0]?.detail).toContain("（OCR の道具が落ちた解像度 200dpi）");
        const retried = await look({ 200: { ...GRID, ocrRetries: 2 } });
        expect(retried.logs[0]?.detail).toContain(
          "（OCR の道具が落ち、分け方を変えて読み直した画像 2）",
        );
        const fail = new Error("落ちた");
        const never = await look({ 200: fail, 205: fail, 210: fail });
        expect(never.reports).toEqual([]);
        expect(never.logs).toMatchObject([{ status: "error", detail: "落ちた" }]);
      });

      it("見分け直して食い違えば、どちらも使わずに止める", async () => {
        const r = await look({ 200: { ...GRID, expenditure: 0, crossed: [3] } });
        expect(r.usage.inputTokens).toBe(0);
        expect(r.reports[0]).toMatchObject({
          status: "mismatch",
          note: "解像度を変えて見分け直すと、ページの判断が食い違う（3）",
        });
      });

      it("照合が合わなければ見分け直し、送る帯が変わったときだけ、もう一度送る", async () => {
        // 200dpi では (3) の合計の行が分からず、205dpi で見つかる。210dpi では見分け直さない
        const r = await look(
          {
            200: { ...GRID, expenditure: 4 },
            205: { ...GRID, expenditure: 4, income: [3], bands: [band(3)] },
          },
          [withBusiness, withBusiness, withBusiness, bandRead],
        );
        expect(surveyed).toEqual([200, 205]);
        expect(r.reports[0]).toMatchObject({
          status: "ok",
          values: { income: { business: 100_000 } },
          pdf: { read: { income: [3], incomeBands: [3] } },
        });
        expect(r.usage.inputTokens).toBe(40);
        // 見分け直しても同じなら、送らない
        const same = await look({}, [wrong]);
        expect(surveyed).toEqual([200, 205, 210]);
        expect(same.usage.inputTokens).toBe(20);
        // 一度送った組み合わせは、もう一度は送らない（205dpi で変わり、210dpi では 205dpi と同じ）
        const once = await look(
          {
            200: { ...GRID, expenditure: 4 },
            205: { ...GRID, expenditure: 4, income: [3], bands: [band(3)] },
            210: { ...GRID, expenditure: 4 },
          },
          [wrong, wrong, wrong, bandRead, wrong, bandRead],
        );
        expect(surveyed).toEqual([200, 205, 210]);
        expect(once.usage.inputTokens).toBe(60);
        // どれも合わなければ、はじめの読みと、そのときのページを記録する
        expect(once.reports[0]).toMatchObject({
          status: "mismatch",
          note: "合わない式：支出の合計 = 経常経費 + 政治活動費、その2 の支出総額 = その13 の合計",
          pdf: { read: { income: [], incomeBands: [] } },
        });
      });

      it("Claude に送らずに確かめるときは、収入のページすべてに送れる帯があるかを記録する", async () => {
        const dry = async (over: Partial<GridResult>) => {
          grid = { ...GRID, expenditure: 4, ...over };
          try {
            const r = await buildFundReports(ds, context({ office: office(hit), client: null }));
            return r.logs[0]?.sendable;
          } finally {
            grid = GRID;
          }
        };
        expect(await dry({ income: [3], bands: [band(3)] })).toBe(true);
        expect(await dry({ income: [3] })).toBe(false);
        expect(await dry({ income: [3], refused: [3] })).toBe(false);
      });

      it("見分け直して、総括表がほかにも見つかれば、そこで止める", async () => {
        const r = await look({ 205: { ...GRID, duplicates: [5] } }, [wrong]);
        expect(surveyed).toEqual([200, 205]);
        expect(r.usage.inputTokens).toBe(20);
        expect(r.reports[0]).toMatchObject({
          status: "mismatch",
          note: "総括表（その2・その13）のページがほかにもある（5）",
        });
        expect(r.reports[0]).not.toHaveProperty("values");
      });
    });

    it("合計の行が分からないページは送らず、そのページの番号を残す。×で消されたページは説明に書く", async () => {
      const r = await run({ expenditure: 4, income: [3], crossed: [1] }, [wrong]);
      expect(r.reports[0]?.note).toContain("合計の行が分からず送らなかったページ：3");
      expect(r.logs[0]?.detail).toContain("×で消されたページ 1");
      const refused = await run({ expenditure: 4, income: [3], refused: [3] }, [wrong]);
      expect(refused.reports[0]?.note).toContain(
        "名前のおそれか項目の食い違いで送らなかったページ：3",
      );
      expect(refused.reports[0]?.note).not.toContain("合計の行が分からず");
    });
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

  it("ほかの団体の報告書と同じ PDF なら、取り違えとみて止める（記録しない）", async () => {
    const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
    const otherOrg = ds.politicalOrganizations.find((o) => o.id !== org.id);
    const prev = ds.fundReports.find((x) => x.orgId === otherOrg?.id);
    if (!otherOrg || !prev) throw new Error("サンプルにほかの団体の読み取り結果がない");
    const pdf = {
      sha256: sha256(BODY),
      pages: 3,
      read: { summary: 2, expenditure: 3, income: [] },
    };
    const data = { ...ds, fundReports: [{ ...prev, year: 2025, pdf }] };
    const r = await buildFundReports(data, context({ office: office(hit, 2025) }));
    expect(r.reports).toEqual([]);
    expect(r.logs).toMatchObject([
      {
        status: "error",
        detail: `ほかの団体（${otherOrg.personId}）の報告書と同じ PDF です（取り違えていないかを確かめてください）`,
      },
    ]);
  });

  it("同じ実行の中で2つの団体が同じ PDF なら、どちらが取り違えか分からないので、先のほうも取り下げる", async () => {
    // 3つ目からも止まる（取り下げたあとも、同じ PDF を見たことを覚えておく）
    const same = ds.politicalOrganizations.slice(0, 3);
    const ids = new Set(same.map((o) => o.personId));
    const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
    const fresh = { ...ds, fundReports: ds.fundReports.filter((x) => !ids.has(x.personId)) };
    const r = await buildFundReports(fresh, context({ office: office(hit), only: ids }));
    expect(r.reports).toEqual([]);
    expect(r.sources).toEqual([]);
    expect(r.logs.map((l) => l.status)).toEqual(["error", "error", "error"]);
    const [a, b] = same.map((o) => o.personId);
    const by = (personId: string | undefined) =>
      `ほかの団体（${personId}）の報告書と同じ PDF です（取り違えていないかを確かめてください）`;
    // 1つ目は2つ目と、2つ目と3つ目は1つ目と同じ
    expect(r.logs.map((l) => l.detail)).toEqual([by(b), by(a), by(a)]);
    expect(r.logs.every((l) => l.values === undefined)).toBe(true);
  });

  it("先の団体がページを見分けられずに「合わない」で止まっていても、同じ PDF なら取り下げる", async () => {
    const same = ds.politicalOrganizations.slice(0, 2);
    const ids = new Set(same.map((o) => o.personId));
    const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
    const fresh = { ...ds, fundReports: ds.fundReports.filter((x) => !ids.has(x.personId)) };
    grid = { ...GRID, duplicates: [4] };
    try {
      const r = await buildFundReports(fresh, context({ office: office(hit), only: ids }));
      expect(r.reports).toEqual([]);
      expect(r.sources).toEqual([]);
      expect(r.logs.map((l) => l.status)).toEqual(["error", "error"]);
    } finally {
      grid = GRID;
    }
  });

  it("同じ実行の中で「別・同じ・別・同じ」なら、同じ PDF の2つだけを取り下げ、別の2つは記録する", async () => {
    const four = ds.politicalOrganizations.slice(0, 4);
    const ids = new Set(four.map((o) => o.personId));
    const twins = new Set([four[1]?.id, four[3]?.id]);
    const urlOf = (orgId: string) =>
      twins.has(orgId) ? "https://a.example/same.pdf" : `https://a.example/${orgId}.pdf`;
    const each: FundsOffice = {
      ...office({ kind: "found", pdfUrl: PDF_URL, source }),
      locate: async (o) => ({
        kind: "found",
        pdfUrl: urlOf(o.id),
        source: { ...source, id: `src-pref-fund-report-2025-${o.personId}` },
      }),
    };
    // PDF の中身は URL ごとに違う
    const byUrl = new PoliteFetcher({
      retries: 0,
      minIntervalMs: 0,
      fetchImpl: (async (u: string) =>
        new Response(new TextEncoder().encode(String(u)))) as unknown as typeof fetch,
    });
    const fresh = { ...ds, fundReports: ds.fundReports.filter((x) => !ids.has(x.personId)) };
    const r = await buildFundReports(fresh, context({ office: each, fetcher: byUrl, only: ids }));
    const [a, b, c, d] = four.map((o) => o.personId);
    expect(r.logs.map((l) => [l.personId, l.status])).toEqual([
      [a, "ok"],
      [b, "error"],
      [c, "ok"],
      [d, "error"],
    ]);
    expect(r.reports.map((x) => x.personId)).toEqual([a, c]);
    expect(r.sources.map((s) => s.id)).toEqual([a, c].map((p) => `src-pref-fund-report-2025-${p}`));
  });

  it("記録の項目の並びはスキーマと同じ（違うと、次にデータを書き出す PR に、中身は同じでも並びだけの差分が出る）", async () => {
    const found = { kind: "found" as const, pdfUrl: PDF_URL, source };
    const wrong = { ...READ, expenditureTotal: 1, corrections: ["summary.incomeTotal"] };
    const runs = [
      await buildFundReports(ds, context({ office: office(found) })),
      await buildFundReports(ds, context({ office: office(found), client: answering(wrong) })),
      await buildFundReports(
        ds,
        context({ office: office({ kind: "absent", status: "not-collected", source, note: "x" }) }),
      ),
    ];
    const reports = runs.flatMap((r) => r.reports);
    expect(reports.map((r) => r.status)).toEqual(["ok", "mismatch", "not-collected"]);
    expect(reports[1]).toHaveProperty("corrections");
    for (const r of reports) expect(JSON.stringify(r)).toBe(JSON.stringify(FundReport.parse(r)));
  });

  it("団体ごとの使用量を記録に残す", async () => {
    const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
    const r = await buildFundReports(ds, context({ office: office(hit) }));
    expect(r.logs[0]?.usage).toEqual(r.usage);
    expect(r.usage.inputTokens).toBeGreaterThan(0);
  });

  it("読み取りが途中で失敗しても、使った分は使用量に入れる", async () => {
    const hit = { kind: "found" as const, pdfUrl: PDF_URL, source };
    const unfinished = {
      messages: {
        create: async () =>
          ({
            content: [{ type: "text", text: "{" }],
            stop_reason: "max_tokens",
            usage: { input_tokens: 70, output_tokens: 16000 },
          }) as unknown as Anthropic.Message,
      },
    };
    const r = await buildFundReports(ds, context({ office: office(hit), client: unfinished }));
    expect(r.logs.map((l) => l.status)).toEqual(["error"]);
    expect(r.reports).toEqual([]);
    expect(r.usage).toEqual({ inputTokens: 70, outputTokens: 16000 });
  });
});

describe("報告書が差し替わっていないかの確かめ", () => {
  const pdfOf = (sha: string) => ({
    sha256: sha,
    pages: 3,
    read: { summary: 2, expenditure: 3, income: [] },
  });
  const report = (
    personId: string,
    year: number,
    sha: string | null,
    status: FundReport["status"] = "ok",
  ): FundReport => ({
    id: `fund-report-${year}-fund-org-${personId}`,
    orgId: `fund-org-${personId}`,
    personId,
    year,
    status,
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
  const ids = (t: ReturnType<typeof recheckTargets>) =>
    t.map((x) => `${x.org.personId}/${x.report.year}`);

  it("PDF を読んだ報告書と「見つからない」団体を、届出先ごとにまとめて並べる", () => {
    const data = {
      politicalOrganizations: [
        orgOf("m1", "13"),
        orgOf("m2", null),
        orgOf("m3", "01"),
        orgOf("m4", "13"),
        orgOf("m5", "23"),
        orgOf("m10", null),
      ],
      fundReports: [
        report("m1", 2025, "a"),
        report("m1", 2024, "b"),
        report("m2", 2025, "c"),
        // 総括表のページを見分けられなかった団体は、比べるハッシュがない
        report("m3", 2025, null, "mismatch"),
        report("m4", 2025, null, "not-found"),
        report("m5", 2025, null, "not-collected"),
        report("m10", 2025, "d"),
      ],
    };
    expect(ids(recheckTargets(data, null, null))).toEqual([
      "m2/2025",
      "m10/2025",
      "m1/2025",
      "m4/2025",
    ]);
    // 運営者がブラウザで保存した PDF を読んだ報告書（自動の取得を受け付けない届出先）は、自動では確かめない
    const saved = report("m5", 2025, "e");
    const manual = {
      ...saved,
      pdf: { ...(saved.pdf as NonNullable<FundReport["pdf"]>), manual: true as const },
    };
    expect(
      ids(
        recheckTargets(
          { ...data, fundReports: [...data.fundReports.slice(0, 5), manual] },
          null,
          null,
        ),
      ),
    ).not.toContain("m5/2025");
  });

  it("次の年分を読み始めても、画面に出している年分を確かめ続ける", () => {
    const data = {
      politicalOrganizations: [orgOf("m1", null), orgOf("m2", null)],
      fundReports: [
        report("m1", 2024, "x"),
        report("m1", 2025, "a"),
        report("m2", 2025, "b"),
        report("m1", 2026, "c"),
      ],
    };
    expect(ids(recheckTargets(data, 2025, null))).toEqual(["m1/2025", "m2/2025", "m1/2026"]);
  });

  it("30日で、全部を1回ずつ確かめる。1日の数はほぼ同じで、届出先はまとまっている", () => {
    const people = Array.from({ length: 365 }, (_, i) => `m${i + 1}`);
    const pref = (i: number) => String((i % 40) + 1).padStart(2, "0");
    const data = {
      politicalOrganizations: people.map((id, i) => orgOf(id, pref(i))),
      fundReports: people.map((id) => report(id, 2025, "a")),
    };
    const days = Array.from({ length: 30 }, (_, i) =>
      new Date(Date.UTC(2026, 11, 20 + i)).toISOString().slice(0, 10),
    );
    const perDay = days.map((d) => recheckTargets(data, null, recheckTurn(d)));
    expect(
      perDay
        .flat()
        .map((t) => t.org.personId)
        .sort(),
    ).toEqual([...people].sort());
    for (const day of perDay) {
      expect([12, 13]).toContain(day.length);
      // 1つの都道府県に9〜10団体あるので、1晩に読む一覧は3都道府県まで
      const prefs = new Set(day.map((t) => JSON.stringify(t.org.filedWith)));
      expect(prefs.size).toBeLessThanOrEqual(3);
    }
  });

  const check = (
    was: FundReport,
    hit: LocatedReport,
    respond = () => new Response(BODY),
    org = orgOf("m1", "13"),
    url: string = source.url,
  ) =>
    recheckFundReports([{ org, report: was }], {
      sourceUrl: () => url,
      fetcher: fetcher(respond),
      officeOf: async () => office(hit),
      personName: () => "架空 一郎",
    });
  const found = { kind: "found" as const, pdfUrl: PDF_URL, source, notLinked: true as const };
  const orgs = { politicalOrganizations: [orgOf("m1", "13"), orgOf("m2", null)] };

  it("同じ PDF なら何も知らせない。違えば、PDF の URL を出さずに知らせる", async () => {
    const same = await check(report("m1", 2025, sha256(BODY)), found);
    expect(same).toEqual([{ orgId: "fund-org-m1", personId: "m1", year: 2025, kind: "same" }]);
    expect(recheckNotes(same, orgs, () => "架空 一郎")).toEqual([]);
    expect(rereadRequests(same, orgs, () => null)).toEqual([]);
    const changed = await check(report("m1", 2025, "0".repeat(64)), {
      ...found,
      note: "一覧に「令和8年12月1日訂正」とある。",
    });
    expect(changed).toMatchObject([{ change: "replaced" }]);
    const [note] = recheckNotes(changed, orgs, () => "架空 一郎");
    expect(note).toContain(
      "m1の会（2025年分）：PDF が、2026-12-10 に読んだものと違う（一覧に「令和8年12月1日訂正」とある）",
    );
    expect(note).not.toContain(PDF_URL);
  });

  it("分かれている PDF は、どれが差し替わっても知らせる", async () => {
    const split = { ...found, restUrls: ["https://a.example/2.pdf"] };
    const was = report("m1", 2025, sha256(new TextEncoder().encode("その1その2")));
    const run = (second: string) => {
      let n = 0;
      return check(was, split, () => new Response(++n === 1 ? "その1" : second));
    };
    expect(await run("その2")).toMatchObject([{ kind: "same" }]);
    expect(await run("その2の訂正")).toMatchObject([{ kind: "changed", change: "replaced" }]);
  });

  it("PDF が同じでも、出典の URL が変わっていれば知らせる。PDF も違えば、差し替わったと知らせる", async () => {
    const old = "https://a.example/old.pdf";
    const run = (sha: string) =>
      check(report("m1", 2025, sha), found, undefined, orgOf("m1", "13"), old);
    expect(await run(sha256(BODY))).toMatchObject([{ kind: "changed", change: "moved" }]);
    expect(await run("0".repeat(64))).toMatchObject([{ kind: "changed", change: "replaced" }]);
  });

  it("時間が来たら残りは確かめず、それまでに確かめた分は返す", async () => {
    const t = { org: orgOf("m1", "13"), report: report("m1", 2025, "0".repeat(64)) };
    let n = 0;
    const results = await recheckFundReports([t, t], {
      sourceUrl: () => source.url,
      fetcher: fetcher(() => new Response(BODY)),
      officeOf: async () => office(found),
      personName: () => "架空 一郎",
      timeUp: () => n++ > 0,
    });
    expect(results).toMatchObject([
      { kind: "changed" },
      { kind: "failed", detail: "時間が足りず、確かめていない" },
    ]);
  });

  it("読み直しの頼みは、届出先と公表の回ごとにまとめる", () => {
    const changed = (
      personId: string,
      year: number,
      change: RecheckChange = "replaced",
      orgId = `fund-org-${personId}`,
    ) => ({
      orgId,
      personId,
      year,
      kind: "changed" as const,
      change,
      detail: "x",
    });
    expect(
      rereadRequests(
        [
          changed("m1", 2025),
          changed("m2", 2025, "unresolved"),
          changed("m1", 2026, "listed"),
          changed("m1", 2025, "moved", "related-org-m1-a"),
        ],
        {
          politicalOrganizations: [
            ...orgs.politicalOrganizations,
            { ...orgOf("m1", "13"), id: "related-org-m1-a" },
          ],
        },
        (y) => `SS${y + 1}1127`,
      ),
    ).toEqual([
      {
        office: "prefecture",
        edition: "2025",
        related: false,
        items: [{ personId: "m1", change: "replaced" }],
      },
      {
        office: "minister",
        edition: "SS20261127",
        related: false,
        items: [{ personId: "m2", change: "unresolved" }],
      },
      {
        office: "prefecture",
        edition: "2026",
        related: false,
        items: [{ personId: "m1", change: "listed" }],
      },
      {
        office: "prefecture",
        edition: "2025",
        related: true,
        items: [{ personId: "m1", change: "moved" }],
      },
    ]);
  });

  it("1人の議員に届出先の違う団体があっても、変わった団体の名前と届出先で知らせる", () => {
    const two = {
      politicalOrganizations: [
        orgOf("m1", "13"),
        { ...orgOf("m1", null), id: "related-org-m1-a", name: "架空党第一支部" },
        { ...orgOf("m1", "01"), id: "related-org-m1-b", name: "架空後援会" },
      ],
    };
    const changed = ["fund-org-m1", "related-org-m1-a"].map((orgId) => ({
      orgId,
      personId: "m1",
      year: 2025,
      kind: "changed" as const,
      change: "replaced" as const,
      detail: "x",
    }));
    expect(
      rereadRequests(changed, two, () => "SS20261127").map((r) => [r.office, r.edition, r.related]),
    ).toEqual([
      ["prefecture", "2025", false],
      ["minister", "SS20261127", true],
    ]);
    const [note] = recheckNotes(changed, two, () => "架空 一郎");
    expect(note).toContain("m1の会（2025年分）");
    expect(note).toContain("架空党第一支部（2025年分）");
    expect(note).not.toContain("架空後援会");
  });

  it("「見つからない」団体の報告書が載ったら知らせる。まだなければ知らせない", async () => {
    const was = report("m1", 2025, null, "not-found");
    expect(await check(was, found)).toMatchObject([
      { kind: "changed", change: "listed", detail: "一覧になかった報告書が載った" },
    ]);
    const absent = { kind: "absent" as const, status: "not-found" as const, source, note: "x" };
    expect(await check(was, absent)).toMatchObject([{ kind: "same" }]);
  });

  it("一覧からなくなったら知らせる。取得できなければ、変わったとは言わない", async () => {
    const was = report("m1", 2025, "a");
    const gone = await check(was, { kind: "unresolved", detail: "見つからない" });
    expect(gone).toMatchObject([
      { kind: "changed", change: "unresolved", detail: expect.stringContaining("見つからない") },
    ]);
    const failed = await check(was, found, () => new Response("", { status: 503 }));
    expect(failed).toMatchObject([{ kind: "failed" }]);
    expect(rereadRequests(failed, orgs, () => null)).toEqual([]);
    const [note] = recheckNotes(failed, orgs, () => "x");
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

describe("読み取りのモデル", () => {
  it("Sonnet を選ぶと、ほかの設定は同じまま、モデルだけを替えて送る。Haiku はそのまま", async () => {
    const sent: Anthropic.MessageCreateParamsNonStreaming[] = [];
    const base = {
      messages: {
        create: async (params: Anthropic.MessageCreateParamsNonStreaming) => {
          sent.push(params);
          return {} as Anthropic.Message;
        },
      },
    };
    const params = { model: FUNDS_MODELS.haiku.id, max_tokens: 16000, messages: [] };
    await withModel(base, "sonnet").messages.create(params);
    expect(sent[0]).toEqual({ ...params, model: "claude-sonnet-5-5" });
    expect(withModel(base, "haiku")).toBe(base);
  });

  it("費用の見積もりは、モデルの価格で計算する", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 100_000 };
    expect(fundsCost("haiku", usage)).toBeCloseTo(0.15);
    expect(fundsCost("sonnet", usage)).toBeCloseTo(3);
  });
});
