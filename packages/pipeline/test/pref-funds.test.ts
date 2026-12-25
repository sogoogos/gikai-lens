import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Dataset, type FundReport, Source } from "@gikai-lens/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ministerOffice, prefectureOffice } from "../src/build/fund-offices.ts";
import { errorDetail, mergeFundReports, pdfInfoOf } from "../src/build/funds.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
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

  it("「解散」の見出しの下に、次の同じ段の見出しまで印を付ける", () => {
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
    expect(l.rows.map((r) => [r.pdfUrl.split("/").at(-1), r.dissolved ?? false])).toEqual([
      ["1.pdf", false],
      ["2.pdf", true],
      ["3.pdf", true],
      ["4.pdf", false],
    ]);
    // 団体名で探すときは使わない
    expect(findPrefFundsRow(l.rows, "架空会")).toMatchObject({ row: { label: "架空会" } });
    expect(findPrefFundsRow(l.rows, "見本の会").kind).toBe("none");
  });

  it("上の段の見出しが変われば、下の段の「解散」の印は終わる", () => {
    const l = parsePrefFundsPage(
      html(
        "国会議員関係政治団体",
        `<h2>期限のあとの提出</h2><h3>解散団体</h3><a href="1.pdf">架空会</a>
         <h2>定期公表</h2><a href="2.pdf">見本の会</a>`,
      ),
      { url },
      2025,
    );
    expect(l.rows.map((r) => r.dissolved ?? false)).toEqual([true, false]);
  });

  it("「解散」の見出しの下にしか報告書がなければ止める", () => {
    const only = html("団体", '<h2>解散団体</h2><a href="1.pdf">架空会</a>');
    expect(() => parsePrefFundsPage(only, { url }, 2025)).toThrow("PDF へのリンクがありません");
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
    {
      prefCode: "23",
      url: "https://b.example/",
      reason: "断られている",
      checkedOn: "2026-12-10",
      manualWhere: { 2025: "見本県のサイトの「収支報告書の公表」のページ" },
    },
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
  const open = (
    sites: PrefFundsSite[],
    only?: string[],
    manualDir?: string,
    blockedList: PrefFundsBlocked[] = blocked,
    related = false,
  ) => {
    const fetched: string[] = [];
    const office = prefectureOffice({
      fetcher: new PoliteFetcher({
        minIntervalMs: 0,
        retries: 0,
        fetchImpl: (async (u: string) => {
          fetched.push(u);
          if (u === "https://a.example/other.html")
            return new Response(
              '<meta charset="utf-8"><h1>追加の一覧</h1><a href="/9.pdf">追加の会</a>',
            );
          return u === PAGE
            ? new Response(
                '<meta charset="utf-8"><h1>団体の一覧</h1><a href="/1.pdf">架空会（令和8年12月1日訂正）</a><a href="/2.pdf">見本の会</a><h2>解散分など</h2><a href="/3.pdf">遅れた会</a>',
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
      blocked: blockedList,
      ...(only ? { only: new Set(only) } : {}),
      ...(manualDir ? { manualDir } : {}),
      ...(related ? { related } : {}),
    });
    return { office, fetched };
  };

  it("政党の支部などを探すときだけ、relatedPages も読む。資金管理団体のときは取得もしない", async () => {
    const OTHER = "https://a.example/other.html";
    const sites = [
      site({
        cite: { to: "page" },
        years: {
          2025: {
            pages: [{ url: PAGE }],
            relatedPages: [{ url: OTHER, published: "令和8年11月30日の定期公表" }],
          },
        },
      }),
    ];
    const fund = open(sites);
    expect((await fund.office.locate(org("追加の会"), "架空 一郎")).kind).toBe("unresolved");
    expect(fund.fetched).toEqual([PAGE]);
    const related = open(sites, undefined, undefined, undefined, true);
    expect(await related.office.locate(org("追加の会"), "架空 一郎")).toMatchObject({
      kind: "found",
      pdfUrl: "https://a.example/9.pdf",
      source: {
        url: OTHER,
        pageUrl: OTHER,
        title: expect.stringContaining("令和8年11月30日の定期公表"),
      },
    });
    // 資金管理団体のページに載っている団体も、これまでどおり見つかる
    expect((await related.office.locate(org("架空会"), "架空 一郎")).kind).toBe("found");
    expect(related.fetched).toEqual([PAGE, OTHER]);
  });

  it("別の人の団体と確かめた報告書（rejects）は、その団体の報告書とみない。ほかの団体には影響しない", async () => {
    const reject = (orgName: string) =>
      open([
        site({
          years: {
            2025: {
              pages: [{ url: PAGE }],
              rejects: [{ org: orgName, pdf: "https://a.example/1.pdf", reason: "別の人の団体" }],
            },
          },
        }),
      ]).office.locate(org("架空会"), "架空 一郎");
    expect((await reject("架空会")).kind).toBe("unresolved");
    expect((await reject("見本の会")).kind).toBe("found");
  });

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

  it("公表の回を登録した都道府県は、題名に公表年月日を書き、公表のページへのリンクも付ける（東京都の回答）", async () => {
    const published = "令和8年11月18日の定期公表";
    // 一覧のページが2つあり、公表の回が違う（東京都の形）。団体が載っているページの回を書く
    const pages = [
      { url: "https://a.example/other.html", published: "令和8年11月19日の追加公表" },
      { url: PAGE, published },
    ];
    const r = await open([site({ years: { 2025: { pages } } })]).office.locate(org("架空会"), "");
    if (r.kind !== "found") throw new Error("見つからない");
    expect(r.source).toMatchObject({
      url: "https://a.example/1.pdf",
      pageUrl: PAGE,
      title: `架空会 収支報告書（令和7年分。${published}。令和8年12月1日訂正）`,
    });
    expect(JSON.stringify(Source.parse(r.source))).toBe(JSON.stringify(r.source));
    const usual = await open([site()]).office.locate(org("架空会"), "");
    expect((usual as { source: object }).source).not.toHaveProperty("pageUrl");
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
    // 「解散」の見出しの下の報告書も、確かめて登録すれば使える
    expect(await pick("https://a.example/3.pdf")).toMatchObject({ kind: "found" });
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

  it("PDF が分かれている報告書は、順に読むように返し、表紙の確かめは飛ばさない。どれかが一覧になければ記録しない", async () => {
    const split = (rest: string, related = true) =>
      open(
        [
          site({
            years: {
              2025: {
                pages: [{ url: PAGE }],
                picks: [
                  { org: "改名した会", pdf: "https://a.example/2.pdf", rest: [rest], reason: "x" },
                ],
              },
            },
          }),
        ],
        undefined,
        undefined,
        undefined,
        related,
      ).office.locate(org("改名した会"), "");
    const hit = await split("https://a.example/3.pdf");
    expect(hit).toMatchObject({
      kind: "found",
      pdfUrl: "https://a.example/2.pdf",
      restUrls: ["https://a.example/3.pdf"],
      source: { title: "改名した会 収支報告書（令和7年分。2つに分かれた PDF の1つめ）" },
    });
    expect(hit).not.toHaveProperty("picked");
    expect(await split("https://a.example/9.pdf")).toMatchObject({ kind: "unresolved" });
    // 資金管理団体の欄は、ほかのページにもリンクするので使えない
    expect(await split("https://a.example/3.pdf", false)).toMatchObject({ kind: "unresolved" });
  });

  it("確かめた印（表紙の確かめを飛ばす）は、登録した団体だけに付く。同じ都道府県のほかの団体には当てない", async () => {
    const picks = [{ org: "改名した会", pdf: "https://a.example/2.pdf", reason: "確かめた" }];
    const { office } = open([site({ years: { 2025: { pages: [{ url: PAGE }], picks } } })]);
    expect(await office.locate(org("改名した会"), "")).toMatchObject({ picked: true });
    const other = await office.locate(org("架空会"), "");
    expect(other).toMatchObject({ kind: "found", pdfUrl: "https://a.example/1.pdf" });
    expect(other).not.toHaveProperty("picked");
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

  it("出典の項目の並びはスキーマと同じ（違うと、次にデータを書き出す PR に、中身は同じでも並びだけの差分が出る）", async () => {
    const saved = await mkdtemp(join(dir, "saved-"));
    const file = join(saved, "m1.pdf");
    await writeFile(file, "%PDF-1.4");
    await utimes(file, new Date("2026-12-15T16:00:00Z"), new Date("2026-12-15T16:00:00Z"));
    const notListed = site({
      years: { 2025: { pages: [{ url: PAGE }], notListed: [{ org: "ない会", page: PAGE }] } },
    });
    const hits = [
      await open([site()]).office.locate(org("架空会"), ""),
      await open([notListed]).office.locate(org("ない会"), ""),
      await open([site()]).office.locate(org("架空会", "23"), ""),
      await open([site()], undefined, saved).office.locate(org("架空会", "23"), ""),
    ];
    expect(hits.map((h) => h.kind)).toEqual(["found", "absent", "absent", "found"]);
    for (const h of hits) {
      const source = (h as { source: Source }).source;
      expect(JSON.stringify(source)).toBe(JSON.stringify(Source.parse(source)));
    }
  });

  it("保存した報告書の団体名が名簿と違う書き方なら、出典の題名は報告書の書き方にし、名簿での書き方を添える", async () => {
    const saved = await mkdtemp(join(dir, "saved-"));
    const file = join(saved, "m1.pdf");
    await writeFile(file, "%PDF-1.4");
    await utimes(file, new Date("2026-12-15T16:00:00Z"), new Date("2026-12-15T16:00:00Z"));
    const named = (manualNames?: PrefFundsBlocked["manualNames"]) =>
      open([site()], undefined, saved, [
        { ...(blocked[0] as PrefFundsBlocked), ...{ manualNames } },
      ])
        .office.locate(org("架空会", "23"), "")
        .then((h) => (h as { source: Source }).source.title);
    expect(await named({ 2025: { 架空会: "架空の会" } })).toBe(
      "架空の会 収支報告書（令和7年分。総務省の名簿では「架空会」。見本県のサイトの「収支報告書の公表」のページに掲載。自動の取得を受け付けないので、運営者がブラウザで開いて保存したものを読んだ）",
    );
    // 別の年分や別の団体の登録は使わない
    for (const other of [
      { 2024: { 架空会: "架空の会" } },
      { 2025: { 見本の会: "見本会" } },
    ] as PrefFundsBlocked["manualNames"][])
      expect(await named(other)).toMatch(/^架空会 収支報告書（令和7年分。見本県/);
  });

  it("自動の取得を断っている都道府県でも、運営者が保存した PDF があれば、つながずにそれを読む", async () => {
    const saved = await mkdtemp(join(dir, "saved-"));
    const file = join(saved, "m1.pdf");
    await writeFile(file, "%PDF-1.4");
    // 保存した日（日本時間）を取得日にする
    const at = (iso: string) => utimes(file, new Date(iso), new Date(iso));
    await at("2026-12-15T16:00:00Z");
    const { office, fetched } = open([site()], undefined, saved);
    expect(await office.locate(org("架空会", "23"), "")).toMatchObject({
      kind: "found",
      localPath: file,
      notLinked: true,
      source: {
        id: "src-pref-fund-report-2025-m1",
        url: "https://b.example/",
        retrievedAt: "2026-12-16",
        title:
          "架空会 収支報告書（令和7年分。見本県のサイトの「収支報告書の公表」のページに掲載。自動の取得を受け付けないので、運営者がブラウザで開いて保存したものを読んだ）",
      },
    });
    // 保存した日が、公表のある翌年より前や今日より後なら、読まない（取り違えたファイル・日付の狂い）。境目の日は読む
    for (const iso of ["2025-12-31T00:00:00Z", "2026-12-17T15:00:00Z"]) {
      await at(iso);
      expect(await office.locate(org("架空会", "23"), "")).toMatchObject({ kind: "unresolved" });
    }
    for (const [iso, day] of [
      ["2025-12-31T15:00:00Z", "2026-01-01"],
      ["2026-12-17T14:59:00Z", "2026-12-17"],
    ] as const) {
      await at(iso);
      expect(await office.locate(org("架空会", "23"), "")).toMatchObject({
        kind: "found",
        source: { retrievedAt: day },
      });
    }
    await at("2026-12-15T16:00:00Z");
    // 報告書が載っているページの名前を、その年分に登録していなければ、読まない（出典の題名に書けない）
    for (const manualWhere of [undefined, { 2024: "見本県のサイトの「前の年分」のページ" }]) {
      const { office: unnamed } = open([site()], undefined, saved, [
        {
          prefCode: "23",
          url: "https://b.example/",
          reason: "断られている",
          checkedOn: "2026-12-10",
          ...(manualWhere ? { manualWhere } : {}),
        },
      ]);
      expect(await unnamed.locate(org("架空会", "23"), "")).toMatchObject({
        kind: "unresolved",
        detail: expect.stringContaining("manualWhere"),
      });
    }
    expect(fetched).toEqual([]);
    // 保存した PDF のない人は、これまでどおり取り込まない。自動で取得できる都道府県は、保存した PDF を使わない
    const other = { ...org("架空会", "23"), id: "fund-org-m2", personId: "m2" };
    expect(await office.locate(other, "")).toMatchObject({
      kind: "absent",
      status: "not-collected",
    });
    await writeFile(join(saved, "m1.pdf"), "%PDF-1.4");
    const normal = await office.locate(org("架空会", "13"), "");
    expect(normal).toMatchObject({ kind: "found" });
    expect(normal).not.toHaveProperty("localPath");
  });

  it("登録のない都道府県・年分は記録しない。一覧を取得できなければ例外にする（次に読み直す）", async () => {
    expect(await open([]).office.locate(org("架空会"), "")).toMatchObject({ kind: "unresolved" });
    const gone = site({ years: { 2025: { pages: [{ url: "https://a.example/gone.html" }] } } });
    await expect(open([gone]).office.locate(org("架空会"), "")).rejects.toThrow(
      "HTTP 404: https://a.example/gone.html",
    );
    // トップページにだけリンクする届出先では、一覧のページの URL を理由に出さない
    const top = { ...gone, cite: { to: "top" as const, url: "https://a.example/" } };
    await expect(open([top]).office.locate(org("架空会"), "")).rejects.toThrow(
      "HTTP 404: （架空都選挙管理委員会の一覧のページ）",
    );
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
    expect(pdfInfoOf({}, "a".repeat(64), read)).not.toHaveProperty("manual");
  });

  it("運営者が保存した PDF を読んだときは、その印を残す（自動では確かめ直さない）", () => {
    expect(
      pdfInfoOf({ notLinked: true, localPath: "/x/m1.pdf" }, "a".repeat(64), read),
    ).toMatchObject({
      notLinked: true,
      manual: true,
    });
  });

  it("PDF にリンクしない届出先では、失敗の理由に PDF の URL を出さない", () => {
    const pdfUrl = "https://a.example/1.pdf";
    const e = new Error(`HTTP 404: ${pdfUrl}`);
    expect(errorDetail(e, { pdfUrl, notLinked: true })).toBe("HTTP 404: （報告書の PDF）");
    expect(errorDetail(e, { pdfUrl })).toContain(pdfUrl);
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
      const own = s.years[year]?.pages ?? [];
      const pages = [...own, ...(s.years[year]?.relatedPages ?? [])];
      expect(pages.length, s.prefCode).toBeGreaterThan(0);
      // 同じページを2回登録していない
      expect(new Set(pages.map((p) => p.url)).size, s.prefCode).toBe(pages.length);
      for (const p of pages) {
        expect(p.url).toMatch(/^https:/);
        expect(SOURCE_HOSTS).toContain(new URL(p.url).host);
      }
      for (const n of s.years[year]?.notListed ?? [])
        expect(own.map((p) => p.url)).toContain(n.page);
    }
  });
});
