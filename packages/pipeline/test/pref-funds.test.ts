import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Dataset, FundReport, Source } from "@gikai-lens/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ministerOffice, prefectureOffice } from "../src/build/fund-offices.ts";
import { buildFundReports, errorDetail, mergeFundReports, pdfInfoOf } from "../src/build/funds.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import { generateSampleDataset } from "../src/sample/generate.ts";
import { SOURCE_HOSTS } from "../src/sources/hosts.ts";
import {
  findPrefFundsRow,
  latestPrefFundsYear,
  orgNamesInLabel,
  PREF_FUNDS_BLOCKED,
  PREF_FUNDS_SITES,
  type PrefFundsBlocked,
  type PrefFundsSite,
  parsePrefFundsPage,
} from "../src/sources/pref-funds.ts";

// 団体名・URL はどれも架空（都道府県のサイトの書き方をまねたもの）
const names = (label: string) => orgNamesInLabel(label).names;

describe("リンクの文字から団体名を取り出す", () => {
  it("うしろの大きさ・番号・区分・案内の文字を除く", () => {
    for (const label of [
      "架空会（PDF：548KB）",
      "架空会 [PDFファイル／468KB]",
      "架空会 PDFファイル [338KB]",
      "架空会(資) [PDFファイル/468KB]",
      "架空会（010019）（PDF：700KB）",
      "架空会 （PDF 1.3MB） 新しいウィンドウで開きます",
      "架空会（PDF形式：369KB）",
      "架空会",
    ])
      expect(names(label).at(-1), label).toBe("架空会");
  });

  it("前の番号を除く。数字で始まる団体名のために、除かない名前も返す", () => {
    expect(names("2008_架空会 (PDF 376KB)")).toContain("架空会");
    expect(names("306架空会 （PDF 1.3MB）")).toContain("架空会");
    expect(names("２１世紀架空の会 [PDFファイル/291KB]")).toContain("21世紀架空の会");
  });

  it("かっこ書きの訂正の日を返す", () => {
    expect(orgNamesInLabel("架空会（令和8年12月1日訂正）（PDF形式 478キロバイト）")).toEqual({
      names: ["架空会"],
      unsure: [],
      correction: "令和8年12月1日訂正",
    });
    expect(orgNamesInLabel("架空会（PDF：1KB）").correction).toBeUndefined();
  });

  it("決まった形でないかっこ書き（議員の名前など）は、団体名から除いてよいか分からないので分けて返す", () => {
    expect(orgNamesInLabel("3架空会（架空 一郎）（PDF：1KB）")).toEqual({
      names: ["3架空会(架空 一郎)", "架空会(架空 一郎)"],
      unsure: ["3架空会", "架空会"],
    });
  });

  it("文字がかっこ書きだけでも、空にしない", () => {
    expect(names("（架空会）")).toEqual(["(架空会)"]);
  });
});

describe("一覧のページ", () => {
  const url = "https://pref.example/list/index.html";
  const html = (h1: string, links: string) =>
    `<html><head><title>${h1} - 架空県</title></head><body><h1></h1><h1>${h1}</h1>${links}</body></html>`;

  it("PDF へのリンクだけを読み、相対の URL を直す。見出しをページの名前にする", () => {
    const l = parsePrefFundsPage(
      html(
        "国会議員関係政治団体（令和７年分）",
        `<a href="/top.html">トップ</a><a class="x" href="../doc/a.pdf#page=1">架空会（PDF：1KB）</a>
         <a href="/documents/d/01">見本の会（PDF形式：1KB）</a><a href='b.PDF'><span>ためしの会</span></a>`,
      ),
      { url },
      2025,
    );
    expect(l.pageName).toBe("国会議員関係政治団体（令和７年分）");
    expect(l.rows.map((r) => [r.label, r.pdfUrl])).toEqual([
      ["架空会（PDF：1KB）", "https://pref.example/doc/a.pdf"],
      ["見本の会（PDF形式：1KB）", "https://pref.example/documents/d/01"],
      ["ためしの会", "https://pref.example/list/b.PDF"],
    ]);
  });

  it("登録にページの名前があれば、それを使う", () => {
    const l = parsePrefFundsPage(
      html("資金管理団体", '<a href="a.pdf">架空会</a>'),
      { url, name: "公表のページ ＞ 資金管理団体" },
      2025,
    );
    expect(l.pageName).toBe("公表のページ ＞ 資金管理団体");
  });

  it("「解散」の見出しの下は、次の同じ段の見出しまで読まない", () => {
    const l = parsePrefFundsPage(
      html(
        "国会議員関係政治団体",
        `<h2>定期公表</h2><a href="1.pdf">架空会</a>
         <h2>解散団体</h2><a href="2.pdf">架空会</a><h3>あ行</h3><a href="3.pdf">見本の会</a>
         <h2>そのほか</h2><a href="4.pdf">ためしの会</a>`,
      ),
      { url },
      2025,
    );
    expect(l.rows.map((r) => r.pdfUrl.split("/").at(-1))).toEqual(["1.pdf", "4.pdf"]);
  });

  it("見出しに別の年分が書かれていれば止める。年分がなければ止めない", () => {
    const a = '<a href="a.pdf">架空会</a>';
    expect(() => parsePrefFundsPage(html("令和6年分 資金管理団体", a), { url }, 2025)).toThrow(
      "2025年分ではありません",
    );
    expect(parsePrefFundsPage(html("資金管理団体", a), { url }, 2025).rows).toHaveLength(1);
  });

  it("いくつかの年分が並ぶページは、URL の形でその年分だけを読む", () => {
    const l = parsePrefFundsPage(
      html(
        "追加公表（令和6年分・令和7年分）",
        '<a href="/d/06tsuika01">架空会（PDF）</a><a href="/d/07tsuika01">架空会（PDF）</a>',
      ),
      { url, only: /\/07tsuika\d+$/ },
      2025,
    );
    expect(l.rows.map((r) => r.pdfUrl)).toEqual(["https://pref.example/d/07tsuika01"]);
  });

  it("PDF へのリンクがなければ止める", () => {
    expect(() => parsePrefFundsPage(html("x", '<a href="/">x</a>'), { url }, 2025)).toThrow(
      "PDF へのリンクがありません",
    );
  });
});

describe("団体を探す", () => {
  const row = (
    label: string,
    pdfUrl = `https://pref.example/${encodeURIComponent(label)}.pdf`,
  ) => ({
    label,
    pdfUrl,
  });
  const found = (labels: string[], org: string) => {
    const r = findPrefFundsRow(
      labels.map((l) => row(l)),
      org,
    );
    return r.kind === "found" ? r.row.label : r.kind;
  };

  it("全角と半角、長音とハイフン、中黒の違いは同じ名前とみる", () => {
    expect(found(["KAKU-CLUB（PDF）"], "ＫＡＫＵ－ＣＬＵＢ")).toBe("KAKU-CLUB（PDF）");
    expect(found(["架空政策ネットワーク"], "架空政策ネットワ－ク")).toBe("架空政策ネットワーク");
    expect(found(["1架空の会21"], "架空の会２１")).toBe("1架空の会21");
    expect(found(["２１世紀架空の会"], "21世紀架空の会")).toBe("２１世紀架空の会");
  });

  it("字体まで同じ名前を先に使い、なければ字体の違いを除いて探す", () => {
    expect(found(["竜の架空会", "龍の架空会"], "龍の架空会")).toBe("龍の架空会");
    expect(found(["竜の架空会"], "龍の架空会")).toBe("竜の架空会");
  });

  it("名前の一部が同じだけの団体は使わない", () => {
    expect(found(["架空会連合会", "新架空会"], "架空会")).toBe("none");
  });

  it("同じ PDF への行は1つとみる。違う PDF が2つあれば決めない", () => {
    const same = [row("架空会（PDF：1KB）", "https://a/1.pdf"), row("架空会", "https://a/1.pdf")];
    expect(findPrefFundsRow(same, "架空会").kind).toBe("found");
    const two = [row("架空会", "https://a/1.pdf"), row("架空会", "https://a/2.pdf")];
    expect(findPrefFundsRow(two, "架空会").kind).toBe("ambiguous");
  });

  it("決まった形でないかっこ書きを除かないと合わない団体と、同じ名前でかっこ書きのある団体がほかにあるときは、決めない", () => {
    expect(found(["架空会（架空 一郎）"], "架空会")).toBe("ambiguous");
    expect(found(["架空会", "架空会（架空 一郎）"], "架空会")).toBe("ambiguous");
    // かっこ書きまで団体名のとき
    expect(found(["架空会（東京）（PDF：1KB）"], "架空会（東京）")).toBe(
      "架空会（東京）（PDF：1KB）",
    );
  });
});

describe("都道府県の届出先", () => {
  let dir = "";
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "gikai-pref-funds-"));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const PAGE = "https://a.example/list.html";
  const site = (over: Partial<PrefFundsSite> = {}): PrefFundsSite => ({
    prefCode: "13",
    cite: { to: "pdf" },
    years: { 2025: { pages: [{ url: PAGE }] } },
    ...over,
  });
  const blocked: PrefFundsBlocked[] = [
    { prefCode: "23", url: "https://b.example/", reason: "断られている", checkedOn: "2026-12-10" },
  ];
  const org = (name: string, prefCode = "13") => ({
    id: "fund-org-m1",
    personId: "m1",
    kind: "fund-management" as const,
    name,
    filedWith: { kind: "prefecture" as const, prefCode },
    sourceId: "src-x",
  });
  let n = 0;
  const open = (sites: PrefFundsSite[], only?: string[]) => {
    const fetched: string[] = [];
    const office = prefectureOffice({
      fetcher: new PoliteFetcher({
        minIntervalMs: 0,
        retries: 0,
        fetchImpl: (async (u: string) => {
          fetched.push(u);
          return u === PAGE
            ? new Response(
                '<meta charset="utf-8"><h1>団体の一覧</h1><a href="/1.pdf">架空会（令和8年12月1日訂正）</a><a href="/2.pdf">見本の会</a>',
              )
            : new Response("", { status: 404 });
        }) as unknown as typeof fetch,
      }),
      // 取得済みの原本を使い回さないように、テストごとに別の場所にする
      repoRoot: join(dir, String(n++)),
      year: 2025,
      today: "2026-12-17",
      prefectures: [
        { code: "13", name: "架空都" },
        { code: "23", name: "見本県" },
      ],
      sites,
      blocked,
      ...(only ? { only: new Set(only) } : {}),
    });
    return { office, fetched };
  };

  it("報告書の PDF と出典を返す。一覧のページは1回だけ取得する", async () => {
    const { office, fetched } = open([site()]);
    const r = await office.locate(org("架空会"), "架空 一郎");
    expect(r).toMatchObject({
      kind: "found",
      pdfUrl: "https://a.example/1.pdf",
      source: {
        id: "src-pref-fund-report-2025-m1",
        url: "https://a.example/1.pdf",
        title: "架空会 収支報告書（令和7年分。令和8年12月1日訂正）",
        publisher: "架空都選挙管理委員会",
        licenseId: "prefecture",
        retrievedAt: "2026-12-17",
      },
    });
    expect(r).not.toHaveProperty("notLinked");
    await office.locate(org("見本の会"), "見本 花子");
    expect(fetched).toEqual([PAGE]);
  });

  it("リンクの決まりに合わせて、一覧のページかトップページを出典にし、どのページかを題名に書く", async () => {
    const page = await open([site({ cite: { to: "page" } })]).office.locate(org("見本の会"), "");
    expect(page).toMatchObject({
      pdfUrl: "https://a.example/2.pdf",
      notLinked: true,
      source: {
        url: PAGE,
        title: "見本の会 収支報告書（令和7年分。「団体の一覧」のページに掲載）",
      },
    });
    const top = await open([
      site({ cite: { to: "top", url: "https://a.example/" } }),
    ]).office.locate(org("見本の会"), "");
    expect(top).toMatchObject({
      pdfUrl: "https://a.example/2.pdf",
      notLinked: true,
      source: {
        url: "https://a.example/",
        title: "見本の会 収支報告書（令和7年分。架空都のサイトの「団体の一覧」のページに掲載）",
      },
    });
    // PDF の URL は、公開するデータ（出典）に入れない
    expect(JSON.stringify((top as { source: unknown }).source)).not.toContain(".pdf");
  });

  it("見つからない団体は、確かめたと登録したものだけ「報告書が見つからない」にし、ほかは記録しない", async () => {
    const unknown = await open([site()]).office.locate(org("ない会"), "");
    expect(unknown).toMatchObject({ kind: "unresolved" });
    const known = await open([
      site({
        years: { 2025: { pages: [{ url: PAGE }], notListed: [{ org: "ない会", page: PAGE }] } },
      }),
    ]).office.locate(org("ない会"), "");
    expect(known).toMatchObject({
      kind: "absent",
      status: "not-found",
      source: {
        id: "src-pref-fund-reports-2025-13-m1",
        url: PAGE,
        title: "団体の一覧（令和7年分）",
      },
    });
    const top = await open([
      site({
        cite: { to: "top", url: "https://a.example/" },
        years: { 2025: { pages: [{ url: PAGE }], notListed: [{ org: "ない会", page: PAGE }] } },
      }),
    ]).office.locate(org("ない会"), "");
    expect(top).toMatchObject({ status: "not-found", source: { url: "https://a.example/" } });
  });

  it("団体名だけで決められない団体は、登録した報告書を使う。一覧になければ記録しない", async () => {
    const pages = [{ url: PAGE }];
    const pick = (pdf: string) =>
      open([
        site({
          years: { 2025: { pages, picks: [{ org: "改名した会", pdf, reason: "確かめた" }] } },
        }),
      ]).office.locate(org("改名した会"), "");
    expect(await pick("https://a.example/2.pdf")).toMatchObject({
      kind: "found",
      pdfUrl: "https://a.example/2.pdf",
      source: { title: "改名した会 収支報告書（令和7年分）" },
    });
    expect(await pick("https://a.example/9.pdf")).toMatchObject({ kind: "unresolved" });
    // 登録した報告書が一覧になければ、名前の合う別の報告書も使わない
    const stale = site({
      years: {
        2025: { pages, picks: [{ org: "架空会", pdf: "https://a.example/9.pdf", reason: "x" }] },
      },
    });
    expect(await open([stale]).office.locate(org("架空会"), "")).toMatchObject({
      kind: "unresolved",
    });
  });

  it("自動の取得を断っている都道府県には、つながずに理由を返す", async () => {
    const { office, fetched } = open([site()]);
    expect(await office.locate(org("架空会", "23"), "")).toMatchObject({
      kind: "absent",
      status: "not-collected",
      note: "断られている",
      source: { url: "https://b.example/", retrievedAt: "2026-12-10" },
    });
    expect(fetched).toEqual([]);
  });

  it("登録のない都道府県・年分は記録しない。一覧を取得できなければ例外にする（次に読み直す）", async () => {
    expect(await open([]).office.locate(org("架空会"), "")).toMatchObject({ kind: "unresolved" });
    const gone = site({ years: { 2025: { pages: [{ url: "https://a.example/gone.html" }] } } });
    await expect(open([gone]).office.locate(org("架空会"), "")).rejects.toThrow("HTTP 404");
  });

  it("対象は都道府県届出の団体だけ。都道府県を選べる", () => {
    const minister = { ...org("架空会"), filedWith: { kind: "minister" as const } };
    const all = open([site()]).office;
    expect([all.covers(minister), all.covers(org("架空会"))]).toEqual([false, true]);
    const some = open([site()], ["23"]).office;
    expect([some.covers(org("架空会")), some.covers(org("架空会", "23"))]).toEqual([false, true]);
  });
});

describe("総務大臣の届出先", () => {
  it("対象は総務大臣届出の団体だけ", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gikai-minister-"));
    const index = `<table><tr><td id="title">令和８年１１月２７日公表（令和７年分 定期公表）<hr>総務大臣届出の国会議員関係政治団体の収支報告書</td></tr></table>
      <table id="list"><tr><td>氏名</td><td>公職の種類</td><td>国会議員関係政治団体名</td><td>国会議員関係政治団体の区分</td></tr>
      <tr><td>架空 一郎</td><td>衆議院議員</td><td><a href="/1.pdf">架空会</a></td><td>１</td></tr></table>`;
    try {
      const office = await ministerOffice({
        fetcher: new PoliteFetcher({
          fetchImpl: (async () =>
            new Response(`<meta charset="utf-8">${index}`)) as unknown as typeof fetch,
        }),
        repoRoot: dir,
        publication: "SS20261127",
        today: "2026-12-17",
      });
      const org = (filedWith: Dataset["politicalOrganizations"][number]["filedWith"]) => ({
        id: "fund-org-m1",
        personId: "m1",
        kind: "fund-management" as const,
        name: "架空会",
        filedWith,
        sourceId: "src-x",
      });
      expect(office.covers(org({ kind: "minister" }))).toBe(true);
      expect(office.covers(org({ kind: "prefecture", prefCode: "13" }))).toBe(false);
      expect(await office.locate(org({ kind: "minister" }), "架空 一郎")).toMatchObject({
        kind: "found",
        source: {
          id: "src-soumu-fund-report-2025-m1",
          title: "架空会 収支報告書（令和8年11月27日公表(令和7年分 定期公表)）",
        },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("読み取りの記録", () => {
  const read = { pages: 9, summary: 2, expenditure: 6, income: [3, 4], bandPages: [3] };

  it("PDF にリンクしない届出先なら、その印を残す", () => {
    expect(pdfInfoOf({ notLinked: true }, "a".repeat(64), read)).toEqual({
      sha256: "a".repeat(64),
      pages: 9,
      notLinked: true,
      read: { summary: 2, expenditure: 6, income: [3, 4], incomeBands: [3] },
    });
    expect(pdfInfoOf({}, "a".repeat(64), read)).not.toHaveProperty("notLinked");
  });

  it("PDF にリンクしない届出先では、失敗の理由に PDF の URL を出さない", () => {
    const pdfUrl = "https://a.example/1.pdf";
    const e = new Error(`HTTP 404: ${pdfUrl}`);
    expect(errorDetail(e, { pdfUrl, notLinked: true })).toBe("HTTP 404: （報告書の PDF）");
    expect(errorDetail(e, { pdfUrl })).toContain(pdfUrl);
  });

  it("前の年分と同じ PDF なら、記録せずに止める（一覧のページの登録が前の年分のまま）", async () => {
    const ds = generateSampleDataset();
    const org = ds.politicalOrganizations[0];
    if (!org) throw new Error("サンプルに資金管理団体がない");
    const body = new TextEncoder().encode("前の年分と同じ報告書");
    const prev = ds.fundReports.find((x) => x.orgId === org.id && x.pdf);
    if (!prev?.pdf) throw new Error("サンプルに報告書がない");
    const digest = createHash("sha256").update(body).digest("hex");
    const result = await buildFundReports(
      { ...ds, fundReports: [{ ...prev, pdf: { ...prev.pdf, sha256: digest } }] },
      {
        fetcher: new PoliteFetcher({
          fetchImpl: (async () => new Response(body)) as unknown as typeof fetch,
        }),
        office: {
          year: prev.year + 1,
          title: "x",
          what: "x",
          covers: () => true,
          locate: async () => ({
            kind: "found",
            pdfUrl: "https://a.example/1.pdf",
            source: { id: "src-pref-fund-report-x" } as Source,
          }),
        },
        today: "2026-12-17",
        client: null,
        only: new Set([org.personId]),
      },
    );
    expect(result.reports).toEqual([]);
    expect(result.logs).toMatchObject([
      { status: "error", detail: expect.stringContaining(`${prev.year}年分の報告書と同じ PDF`) },
    ]);
  });

  it("前の結果と合わせ、使われなくなった報告書の出典だけを除く", () => {
    const src = (id: string, url = "https://a.example/") => ({ id, url }) as Source;
    const rep = (id: string, sourceId: string) => ({ id, sourceId }) as FundReport;
    const prev = {
      fundReports: [
        rep("fund-report-2025-fund-org-m1", "src-pref-fund-reports-2025-13-m1"),
        rep("fund-report-2025-fund-org-m2", "src-soumu-fund-report-2025-m2"),
      ],
      sources: [
        src("src-other"),
        src("src-pref-fund-reports-2025-13-m1"),
        src("src-soumu-fund-report-2025-m2"),
      ],
    };
    const next = mergeFundReports(prev, {
      reports: [rep("fund-report-2025-fund-org-m1", "src-pref-fund-report-2025-m1")],
      sources: [src("src-pref-fund-report-2025-m1", "https://b.example/")],
    });
    expect(next.fundReports.map((r) => r.sourceId)).toEqual([
      "src-pref-fund-report-2025-m1",
      "src-soumu-fund-report-2025-m2",
    ]);
    expect(next.sources.map((s) => s.id)).toEqual([
      "src-other",
      "src-soumu-fund-report-2025-m2",
      "src-pref-fund-report-2025-m1",
    ]);
  });
});

describe("公表のページの登録", () => {
  it("同じ都道府県が2回出てこない。取得しない都道府県と重ならない", () => {
    const codes = [...PREF_FUNDS_SITES, ...PREF_FUNDS_BLOCKED].map((s) => s.prefCode);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("どの都道府県にも、いちばん新しい年分のページがある。どれも https で、取得してよいホストにある", () => {
    const year = latestPrefFundsYear();
    for (const s of PREF_FUNDS_SITES) {
      const pages = s.years[year]?.pages ?? [];
      expect(pages.length, s.prefCode).toBeGreaterThan(0);
      for (const p of pages) {
        expect(p.url).toMatch(/^https:/);
        expect(SOURCE_HOSTS).toContain(new URL(p.url).host);
      }
      for (const n of s.years[year]?.notListed ?? [])
        expect(pages.map((p) => p.url)).toContain(n.page);
    }
  });
});
