import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { findIndexRow, indexOrgName } from "../src/build/fund-offices.ts";
import {
  createFundsClient,
  federationFromEnv,
  githubIdentityToken,
  isAuthError,
} from "../src/funds/client.ts";
import {
  type FundsClient,
  readIncomeBands,
  readSummary,
  type SummaryRead,
} from "../src/funds/extract.ts";
import { type OcrLine, type OcrPage, parseTesseractTsv } from "../src/funds/ocr.ts";
import {
  type BandRow,
  bandIsClean,
  bandRows,
  chooseBandRead,
  classifyPage,
  findTotalBand,
  incomeHeading,
  pageMarker,
  rowsOf,
} from "../src/funds/pages.ts";
import { publicationIngested } from "../src/funds/publications.ts";
import { reconcile } from "../src/funds/reconcile.ts";
import { parseFundsIndex, parseFundsPublications } from "../src/sources/soumu-funds.ts";

// 総務省の定期公表の一覧と同じ作りの架空のページ（人名・団体名は架空）
const INDEX = `<html><body>
<table id="main"><tr><td id="title" style="text-align:center;">令和８年１１月２７日公表（令和７年分 定期公表） <hr width="95%" /> 総務大臣届出の国会議員関係政治団体の収支報告書（再掲）</td></tr></table>
<table border="1" cellspacing="0" id="list">
<tr><td>氏名</td> <td>公職の種類</td> <td>国会議員関係政治団体名</td> <td>国会議員関係<br />政治団体の区分</td></tr>
<tr> <td>【か】</td> <td colspan="3"></td> </tr>
<tr> <td rowspan="2">架空 一郎</td> <td rowspan="2">衆議院議員</td> <td><a href="/c/001_0010.pdf">架空会(架空 一郎)<img alt="PDF" /></a><br /></td> <td>２</td> </tr>
<tr> <td><a href="/c/002_0020.pdf">架空党第一支部<img alt="PDF" /></a><br /></td> <td>１</td> </tr>
<tr> <td rowspan="1">見本 花子</td> <td rowspan="1">衆議院議員</td> <td><a href="/c/003_0030.pdf">花の会<img alt="PDF" /></a><br /></td> <td>１・２</td> </tr>
<tr> <td rowspan="1">参院 太郎</td> <td rowspan="1">参議院議員</td> <td><a href="/c/004_0040.pdf">架空会(参院 太郎)<img alt="PDF" /></a><br /></td> <td>２</td> </tr>
</table></body></html>`;

describe("総務省の定期公表の一覧", () => {
  const idx = parseFundsIndex(INDEX, "https://www.soumu.go.jp/x/SG/index.html");

  it("年分・公表日と、議員ごとの団体の行（rowspan の2行目からも）を読む", () => {
    expect([idx.year, idx.publishedOn]).toEqual([2025, "2026-11-27"]);
    expect(idx.rows.map((r) => [r.name, r.office, r.orgName, r.category])).toEqual([
      ["架空 一郎", "衆議院議員", "架空会(架空 一郎)", "２"],
      ["架空 一郎", "衆議院議員", "架空党第一支部", "１"],
      ["見本 花子", "衆議院議員", "花の会", "１・２"],
      ["参院 太郎", "参議院議員", "架空会(参院 太郎)", "２"],
    ]);
    expect(idx.rows[0]?.pdfUrl).toBe("https://www.soumu.go.jp/c/001_0010.pdf");
  });

  it("同じ名前の団体に付く「(議員の名前)」を除き、氏名と団体名で照合する。氏名の書き方が違えば団体名だけで", () => {
    expect(indexOrgName(idx.rows[0] as never)).toBe("架空会");
    expect(findIndexRow(idx.rows, "架空 一郎", "架空会")).toMatchObject({
      row: { pdfUrl: "https://www.soumu.go.jp/c/001_0010.pdf" },
      nameDiffers: false,
    });
    // 衆議院の議員一覧の通称（かな書き）で、一覧の氏名と違う
    expect(findIndexRow(idx.rows, "みほん 花子", "花の会")).toMatchObject({ nameDiffers: true });
    // 公職の種類では絞らない（一覧はその年分の公職で載せる。前の年に参議院議員だった人）
    expect(findIndexRow(idx.rows, "参院 太郎", "架空会")).toMatchObject({
      row: { office: "参議院議員", pdfUrl: "https://www.soumu.go.jp/c/004_0040.pdf" },
      nameDiffers: false,
    });
    // 同じ名前の団体（「(議員の名前)」の印つき）は、氏名が合わなければ使わない。団体名が一覧にない
    expect(findIndexRow(idx.rows, "別人 次郎", "架空会")).toBeNull();
    expect(findIndexRow(idx.rows, "架空 一郎", "ない会")).toBeNull();
  });

  it("作りが違うページでは止まる", () => {
    expect(() => parseFundsIndex("<html></html>", "https://example.com/")).toThrow(/題名/);
  });
});

const line = (top: number, text: string, left = 0, h = 20): OcrLine => ({
  top,
  bottom: top + h,
  left,
  right: left + 100,
  text,
});
const page = (lines: OcrLine[], height = 1000): OcrPage => ({ width: 1400, height, lines });

describe("定期公表の回", () => {
  const page = (links: string) => `<html><body><ul>${links}</ul></body></html>`;
  const link = (href: string, title: string) => `<li><a href="${href}">${title}</a></li>`;

  it("定期公表（SS）の回だけを新しい順に読み、追加分・解散分・政党交付金は使わない", () => {
    const html = page(
      [
        link(
          "/senkyo/seiji_s/seijishikin/reports/SD20271126.html",
          "令和9年11月26日公表（令和9年分 解散分）",
        ),
        link(
          "/senkyo/seiji_s/seijishikin/reports/SS20261127/",
          "令和8年11月27日公表（令和7年分 定期公表）",
        ),
        link(
          "/senkyo/seiji_s/seijishikin/reports/SS20271126/",
          "令和9年11月26日公表（令和8年分 定期公表）",
        ),
        link(
          "/senkyo/seiji_s/seijishikin/reports/SA20271126.html",
          "令和9年11月26日公表（令和7年分 追加分）",
        ),
        link(
          "/senkyo/seiji_s/seijishikin/reports/SK20270924/TK/",
          "令和9年 9月24日公表（令和8年分 定期公表）",
        ),
      ].join(""),
    );
    expect(parseFundsPublications(html)).toEqual([
      {
        publication: "SS20271126",
        title: "令和9年11月26日公表(令和8年分 定期公表)",
        year: 2026,
        publishedOn: "2027-11-26",
      },
      {
        publication: "SS20261127",
        title: "令和8年11月27日公表(令和7年分 定期公表)",
        year: 2025,
        publishedOn: "2026-11-27",
      },
    ]);
  });

  it("令和元年分も読む", () => {
    const html = page(link("reports/SS20201127/", "令和2年11月27日公表（令和元年分 定期公表）"));
    expect(parseFundsPublications(html)[0]?.year).toBe(2019);
  });

  it("ページの作りが変わって読めなければ止める", () => {
    expect(() => parseFundsPublications(page(""))).toThrow(/定期公表の回がありません/);
    expect(() =>
      parseFundsPublications(
        page(link("reports/SS20271126/", "令和9年11月27日公表（令和8年分 定期公表）")),
      ),
    ).toThrow(/公表日が違います/);
  });

  it("リンクの形が違う新しい回があれば、黙って古い回を選ばずに止める", () => {
    const old = link(
      "/senkyo/seiji_s/seijishikin/reports/SS20261127/",
      "令和8年11月27日公表（令和7年分 定期公表）",
    );
    expect(
      parseFundsPublications(
        page(
          old +
            link(
              "/senkyo/seiji_s/seijishikin/reports/SS20271126/index.html",
              "令和9年11月26日公表（令和8年分 定期公表）",
            ),
        ),
      )[0]?.publication,
    ).toBe("SS20271126");
    expect(() =>
      parseFundsPublications(
        page(
          old +
            link(
              "/senkyo/seiji_s/seijishikin/reports/SS20271126/SG/",
              "令和9年11月26日公表（令和8年分 定期公表）",
            ),
        ),
      ),
    ).toThrow(/読めない定期公表のリンク.*SS20271126/);
  });

  it("総務大臣届出の団体の、その年分の結果が1件でもあれば、読み取り済みとみなす（報告書が見つからない議員がいなくても）", () => {
    const orgs = [
      { id: "fund-org-m1", filedWith: { kind: "minister" as const } },
      { id: "fund-org-m2", filedWith: { kind: "prefecture" as const, prefCode: "13" } },
    ];
    const minister = [{ year: 2025, orgId: "fund-org-m1" }];
    expect(publicationIngested(minister, orgs, { year: 2025 })).toBe(true);
    expect(publicationIngested(minister, orgs, { year: 2026 })).toBe(false);
    expect(publicationIngested([], orgs, { year: 2025 })).toBe(false);
    // 都道府県届出の団体を先に読んでも、総務省の回を読んだことにはしない（新しい回の知らせが出なくなるため）
    expect(publicationIngested([{ year: 2026, orgId: "fund-org-m2" }], orgs, { year: 2026 })).toBe(
      false,
    );
  });
});

describe("手元の OCR の結果", () => {
  it("tesseract の tsv を行ごとにまとめ、NFKC でそろえて空白を除く", () => {
    const tsv = [
      "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
      "1\t1\t0\t0\t0\t0\t0\t0\t1754\t310\t-1\t",
      "5\t1\t1\t1\t1\t1\t100\t40\t60\t20\t90\t（その２）",
      "5\t1\t2\t1\t1\t1\t200\t90\t80\t22\t90\t収支の",
      "5\t1\t2\t1\t1\t2\t290\t91\t60\t22\t90\t総括表",
    ].join("\n");
    const p = parseTesseractTsv(tsv);
    expect([p.width, p.height]).toEqual([1754, 310]);
    expect(p.lines.map((l) => [l.top, l.text])).toEqual([
      [40, "(その2)"],
      [90, "収支の総括表"],
    ]);
  });

  it("同じ高さに並ぶ行を1つにまとめる（「の頁の」「小」「計」）", () => {
    const rows = rowsOf([
      line(800, "小", 300),
      line(802, "の頁の", 100),
      line(801, "計", 400),
      line(900, "合計"),
    ]);
    expect(rows.map((r) => r.text)).toEqual(["の頁の小計", "合計"]);
  });
});

describe("ページの見分け", () => {
  it("総括表のページ、支出の見出しが欠けた その13、収入の項目の見出し", () => {
    expect(classifyPage(page([line(40, "(その2)"), line(90, "1収支の総括表")])).kind).toBe(
      "summary",
    );
    expect(classifyPage(page([line(40, "(その13)"), line(90, "(1)支出の総括表")])).kind).toBe(
      "expenditure",
    );
    // 「支出の総括表」が読めず、「3支出項目別金額の内訳」の「支出」も欠けた
    expect(classifyPage(page([line(40, "(そ"), line(90, "項目別金額の内訳")])).kind).toBe(
      "expenditure",
    );
    expect(classifyPage(page([line(90, "(@6)その他の収入")]))).toEqual({
      kind: "income",
      section: 6,
    });
    expect(classifyPage(page([line(90, "(4)借入金")]))).toEqual({ kind: "income", section: 4 });
  });

  it("2〜3ページ目では、「収支の総括表」が欠けて読まれても「収支」と「総括」で その2 とみなす。表紙と その13 は緩めない", () => {
    const misread = page([line(40, "(その2)"), line(90, "1収支の総括衣")]);
    expect(classifyPage(misread, 2).kind).toBe("summary");
    expect(classifyPage(misread, 3).kind).toBe("summary");
    expect(classifyPage(misread, 4).kind).toBe("other");
    expect(classifyPage(misread).kind).toBe("other");
    // 表紙（1ページ目）は、「収支」と「総括」の字があっても その2 にしない（代表者などの氏名が載る）
    expect(classifyPage(page([line(60, "政治資金収支報告書"), line(90, "総括")]), 1).kind).toBe(
      "other",
    );
    expect(classifyPage(page([line(90, "政治資金収支報告書")]), 1).kind).toBe("other");
    expect(classifyPage(page([line(40, "(その13)"), line(90, "(1)支出の総括衣")]), 12).kind).toBe(
      "other",
    );
  });

  it("見出しが読み違えられても、ページの上の印（その3〜その6）で収入の項目を見分ける", () => {
    // 見出しの1字の読み違い（「収入」の「入」・「機関紙誌」の「機」・「借入金」の「金」）
    expect(
      classifyPage(
        page([line(40, "(その3)"), line(90, "(3)機関紙誌の発行その他の事業による収＊")]),
      ),
    ).toEqual({ kind: "income", section: 3 });
    expect(classifyPage(page([line(40, "(その4)"), line(90, "借入")]))).toEqual({
      kind: "income",
      section: 4,
    });
    // 見出しが読めず、印だけ（全角の数字も）
    expect(classifyPage(page([line(40, "（その６）")]))).toEqual({ kind: "income", section: 6 });
    // 印が その3〜その6 でなければ、見出しがなくても収入の項目にしない
    for (const m of ["(その2)", "(その7)", "(その10)", "(その13)", "(その1)"])
      expect(classifyPage(page([line(40, m)])).kind).not.toBe("income");
    expect(pageMarker("(その13)")).toBe(13);
    expect(pageMarker("その他の収入")).toBeNull();
  });

  it("見出しが読めても、印が その3〜その6 でない番号なら使わない（その2 の続きのページの「(4)借入金」の行など）", () => {
    expect(classifyPage(page([line(40, "(その2)"), line(90, "(4)借入金")])).kind).toBe("other");
    expect(classifyPage(page([line(40, "(その7)"), line(90, "(6)その他の収入")])).kind).toBe(
      "other",
    );
    // 印が その3〜その6 で番号だけ違うときは、見出しを使う（印の数字の読み違い）
    expect(classifyPage(page([line(40, "(その5)"), line(90, "(6)その他の収入")]))).toEqual({
      kind: "income",
      section: 6,
    });
    // 印がなければ、これまでどおり見出しで見分ける
    expect(classifyPage(page([line(90, "(4)借入金")]))).toEqual({ kind: "income", section: 4 });
  });

  it("印だけで収入の項目とみなしたページも、ページ全体の読みにその項目の見出しがなければ、帯を作らない（何も送らない）", () => {
    // 寄附の明細のページ（その8）の印を「その3」と読み違えた：上の部分は印だけで、収入の項目になる
    const top = page([line(40, "(その3)"), line(90, "(8)寄附の内訳")]);
    expect(classifyPage(top)).toEqual({ kind: "income", section: 3 });
    // ページ全体の読みには (3) の見出しがないので、小計・合計の行があっても帯を作らない
    const full = page([
      line(40, "(その3)"),
      line(90, "(8)寄附の内訳"),
      line(200, "見本商事株式会社100,000"),
      line(820, "この頁の小計100,000"),
      line(900, "合計100,000"),
    ]);
    expect(findTotalBand(full, 3)).toBeNull();
  });

  it("その10（…収入のうち特定パーティー…）・資産等・明細のページは、収入の項目にしない", () => {
    expect(
      incomeHeading("(10)機関紙誌の発行その他の事業による収入のうち特定パーティーの対価"),
    ).toBeNull();
    expect(classifyPage(page([line(60, "1資産等の総括表"), line(120, "(9)借入金")])).kind).toBe(
      "other",
    );
    expect(classifyPage(page([line(60, "(1)経常経費(人件費以外)の内訳")])).kind).toBe("other");
  });
});

describe("その3〜その6 の合計の帯", () => {
  // 見出し・列の名前・明細の行（架空の人名）・小計（欄ごとに分かれて読まれた）・合計
  const income = page([
    line(100, "(その6)"),
    line(140, "(6)その他の収入"),
    line(180, "行番号摘要金額備考"),
    line(220, "1架空一郎への貸付の返済100,000"),
    line(780, "2見本花子からの返済50,000"),
    line(820, "の頁の", 100),
    line(821, "小", 300),
    line(822, "計100,000", 400),
    line(870, "1件10万円未満のもの3,000"),
    line(910, "合計103,000"),
  ]);

  it("小計の行のすぐ上から、合計の行のすぐ下まで。前の行が近ければ、そのあいだのまん中", () => {
    // 小計の行は 820〜842（高さ 22）。前の行（780〜800）とのまん中は 810、行の高さの半分なら 809。
    // 合計の行（910〜930）の下に、余白 11 を足して 941 まで
    expect(findTotalBand(income, 6)).toEqual({ y: 810, h: 131 });
    expect(bandIsClean(income, { y: 810, h: 131 })).toBe(true);
  });

  it("前の明細の行を OCR が読み落としても、帯の端は小計の行の高さの半分までしか上がらない", () => {
    const missed = page(income.lines.filter((l) => l.top !== 780 && l.top !== 220));
    expect(findTotalBand(missed, 6)).toEqual({ y: 809, h: 132 });
  });

  it("小計の行が罫線などの縦長の箱と重なって異常に高いときは、帯を作らない", () => {
    const tall = page([...income.lines, line(600, "|", 50, 245)]);
    expect(findTotalBand(tall, 6)).toBeNull();
  });

  it("合計の行より下の字は帯に入れない。合計の行が読めなければ、小計の行から決まった範囲まで", () => {
    const below = page([...income.lines, line(960, "見本花子")]);
    const b = findTotalBand(below, 6);
    expect(b).toEqual({ y: 810, h: 131 });
    if (b) expect(bandIsClean(below, b)).toBe(true);
    // 合計の行が読めなかった：小計の行の上の端（820）から、ページの高さの 12%（120）まで
    const noTotal = page(income.lines.filter((l) => l.top !== 910));
    expect(findTotalBand(noTotal, 6)).toEqual({ y: 810, h: 130 });
  });

  it("その項目の見出しか小計の行がなければ帯を作らない", () => {
    expect(findTotalBand(income, 3)).toBeNull();
    expect(findTotalBand(page(income.lines.filter((l) => l.top < 800)), 6)).toBeNull();
  });

  it("帯に明細の行がかかれば送らない（帯の端にまたがる行も見る）", () => {
    expect(bandIsClean(income, { y: 790, h: 151 })).toBe(false);
  });

  it("解像度を変えた読み：通らなかった行が、通った読みの目印の行の読み違いなら使う。明細の行が見えたら使わない", () => {
    const row = (top: number, ok: boolean, anchor: boolean) => ({
      top,
      bottom: top + 0.02,
      ok,
      anchor,
      totalByPosition: false,
      outliers: ok ? 0 : 5,
    });
    const clean = {
      top: 0.8,
      rows: [row(0.81, true, true), row(0.85, true, true), row(0.89, true, true)],
    };
    // 「合計」を字に読み違えた（同じ高さの目印の行がある）
    const misread = {
      top: 0.8,
      rows: [row(0.81, true, true), row(0.85, true, true), row(0.89, false, false)],
    };
    expect(chooseBandRead([misread, clean])).toBe(1);
    // 目印の行のない高さに、通らない行がある（明細の行が見えた）
    const extra = { top: 0.8, rows: [...clean.rows, row(0.93, false, false)] };
    expect(chooseBandRead([extra, clean])).toBeNull();
    // 帯の位置が食い違う
    expect(chooseBandRead([{ ...misread, top: 0.7 }, clean])).toBeNull();
    // どれも通らない
    expect(chooseBandRead([misread])).toBeNull();
  });

  it("小計・合計の行は、金額を字に読み違えた3字まで許す。目印のない行は1字まで", () => {
    const noisy = page([line(820, "この頁の小計1了0乙0"), line(900, "合計1了乙丁")]);
    expect(bandIsClean(noisy, { y: 800, h: 200 })).toBe(true);
    // 小計より上の行（明細の行）は1字まで
    const name = page([line(780, "田中100"), line(820, "この頁の小計")]);
    expect(bandIsClean(name, { y: 770, h: 200 })).toBe(false);
  });

  it("合計の字が読めなくても、小計（と10万円未満の行）のすぐ下の、帯のいちばん下の行は合計の行とみなして3字まで許す", () => {
    // 「合計」の字のあいだが広く、目印のない字の並びに読まれた
    const spaced = page([
      line(820, "この頁の小計100,000"),
      line(860, "1件10万円未満のもの3,000"),
      line(900, "合言十口103,000"),
    ]);
    expect(bandIsClean(spaced, { y: 810, h: 120 })).toBe(true);
    expect(bandRows(spaced, { y: 810, h: 120 }).map((r) => [r.anchor, r.totalByPosition])).toEqual([
      [true, false],
      [true, false],
      [false, true],
    ]);
    // 10万円未満の行がない様式：小計のすぐ下
    const direct = page([line(820, "この頁の小計100,000"), line(860, "合言十口100,000")]);
    expect(bandIsClean(direct, { y: 810, h: 80 })).toBe(true);
    // 合計の行のさらに下に行があれば、いちばん下ではないので1字まで
    const third = page([...spaced.lines, line(940, "見本花子")]);
    expect(bandIsClean(third, { y: 810, h: 160 })).toBe(false);
    // 4字以上はみ出せば止める
    const many = page([line(820, "この頁の小計100,000"), line(860, "架空県見本市一郎")]);
    expect(bandIsClean(many, { y: 810, h: 80 })).toBe(false);
    // 「この頁」「小計」と読めない行（「の小」だけ）は、小計の行とみなさない
    const weak = page([line(820, "あの小川"), line(860, "田中")]);
    expect(bandIsClean(weak, { y: 810, h: 80 })).toBe(false);
  });

  it("小計の下に、目印の読めない行が続いたり、離れた位置にあったりすれば、合計の行とみなさない", () => {
    // 10万円未満・合計の行が読めず、小計の下に別の表の見出しと名前の行が続いた
    const otherTable = page([
      line(820, "この頁の小計100,000"),
      line(860, "(4)借入金"),
      line(900, "田中太100,000"),
    ]);
    expect(bandIsClean(otherTable, { y: 810, h: 120 })).toBe(false);
    // 見出しが数字だけに読まれても、すぐ上が小計か目印の行でなければ当たらない
    const digitsOnly = page([
      line(820, "この頁の小計100,000"),
      line(860, "(4)"),
      line(900, "田中太100,000"),
    ]);
    expect(bandIsClean(digitsOnly, { y: 810, h: 120 })).toBe(false);
    // すぐ上の行（高さ 20）との隙間が、その2倍より広い
    const far = page([line(820, "この頁の小計100,000"), line(900, "田中太100,000")]);
    expect(bandIsClean(far, { y: 810, h: 120 })).toBe(false);
  });

  it("位置から合計の行とみなした行は、ほかの解像度で4字以上読めたら送らない", () => {
    const r = (top: number, o: Partial<BandRow> = {}): BandRow => ({
      top,
      bottom: top + 0.02,
      ok: true,
      anchor: true,
      totalByPosition: false,
      outliers: 0,
      ...o,
    });
    const clean = {
      top: 0.8,
      rows: [r(0.81), r(0.85), r(0.89, { anchor: false, totalByPosition: true, outliers: 2 })],
    };
    const noisy = (outliers: number) => ({
      top: 0.8,
      rows: [r(0.81), r(0.85), r(0.89, { ok: false, anchor: false, outliers })],
    });
    expect(chooseBandRead([noisy(2), clean])).toBe(1);
    expect(chooseBandRead([noisy(8), clean])).toBeNull();
  });

  it("「小計」「この頁」と読めた行を、ゆるい形（「の小」）で読めた行より先に使う", () => {
    const loose = page([
      line(140, "(6)その他の収入"),
      line(300, "この頁の小計100,000"),
      line(340, "合計100,000"),
      line(380, "あの小"),
    ]);
    const b = findTotalBand(loose, 6);
    expect(b?.y).toBeLessThan(300);
  });

  it("表が短く、小計の行がページの上半分にあっても、見出しより下のいちばん下の小計を使う", () => {
    const short = page([
      line(140, "(3)機関紙誌の発行その他の事業による収入"),
      line(180, "事業の種類金額備考"),
      line(220, "見本の会の小冊子100,000"),
      line(300, "この頁の小計100,000"),
      line(340, "合計100,000"),
    ]);
    const b = findTotalBand(short, 3);
    expect(b?.y).toBeGreaterThan(240);
    expect(b?.y).toBeLessThan(300);
    if (b) expect(bandIsClean(short, b)).toBe(true);
  });
});

// その2・その13 の読み取り（架空の金額。すべての式が合う）
const READ: SummaryRead = {
  summary: {
    incomeTotal: 1_500_000,
    carriedFromLastYear: 500_000,
    incomeThisYear: 1_000_000,
    expenditureTotal: 600_000,
    carriedToNextYear: 900_000,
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

describe("照合", () => {
  const bands = [
    { section: 3 as const, pageSubtotal: 450_000, under100k: 30_000, total: 480_000 },
    { section: 6 as const, pageSubtotal: 20_000, under100k: -1, total: 20_000 },
  ];

  it("総括表・寄附・支出・(3)〜(6)・本年の収入の式がすべて合えば ok", () => {
    const r = reconcile(READ, bands);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.sections).toEqual({ 3: 480_000, 4: 0, 5: 0, 6: 20_000 });
  });

  it("合わない式・読めない欄・送らなかった項目、「うち」の数が元の数を超えるときは ok にしない", () => {
    const wrong = { ...READ, summary: { ...READ.summary, carriedToNextYear: 800_000 } };
    expect(
      reconcile(wrong, bands)
        .checks.filter((c) => !c.ok)
        .map((c) => c.label),
    ).toEqual(["翌年への繰越 = 収入総額 − 支出総額"]);
    const unreadable = { ...READ, membershipFees: { amount: -1, members: 10 } };
    expect(reconcile(unreadable, bands)).toMatchObject({
      ok: false,
      unreadable: ["membershipFees.amount"],
    });
    // その3 の帯を送らなかった（本年の収入が合わない）
    expect(reconcile(READ, bands.slice(1)).ok).toBe(false);
    const over = { ...READ, donations: { ...READ.donations, specifiedOfIndividual: 400_000 } };
    expect(
      reconcile(over, bands)
        .checks.filter((c) => !c.ok)
        .map((c) => c.label),
    ).toEqual(["個人の寄附のうち特定寄附 ≦ 個人からの寄附"]);
  });
});

describe("Claude への送り方と応答", () => {
  const fake = (text: string, stop: Anthropic.Message["stop_reason"] = "end_turn") => {
    const calls: Anthropic.MessageCreateParamsNonStreaming[] = [];
    const client: FundsClient = {
      messages: {
        create: async (params) => {
          calls.push(params);
          return {
            content: [{ type: "text", text }],
            stop_reason: stop,
            usage: { input_tokens: 100, output_tokens: 10 },
          } as unknown as Anthropic.Message;
        },
      },
    };
    return { client, calls };
  };

  it("その2・その13 の画像と指示を、構造化出力（JSON Schema）で Haiku 5.5 に送り、応答を確かめて返す", async () => {
    const { client, calls } = fake(JSON.stringify(READ));
    const r = await readSummary(client, new Uint8Array([1]), new Uint8Array([2]));
    expect(r.value).toEqual(READ);
    expect(r.usage).toEqual({ inputTokens: 100, outputTokens: 10 });
    const p = calls[0];
    expect(p?.model).toBe("claude-haiku-5-5");
    expect(p?.output_config?.format?.type).toBe("json_schema");
    const content = p?.messages[0]?.content as Anthropic.ContentBlockParam[];
    expect(content.filter((c) => c.type === "image")).toHaveLength(2);
  });

  it("合計の帯は、OCR で見分けた項目を書いて送り、返ってきた数が送った数と違えば止める", async () => {
    const one = { pages: [{ pageSubtotal: 1, under100k: -1, total: 1 }] };
    const { client, calls } = fake(JSON.stringify(one));
    const r = await readIncomeBands(client, [{ page: 4, section: 4, total: new Uint8Array([1]) }]);
    expect(r.value).toEqual([{ pageSubtotal: 1, under100k: -1, total: 1, section: 4 }]);
    const content = calls[0]?.messages[0]?.content as Anthropic.ContentBlockParam[];
    expect(content[0]).toEqual({ type: "text", text: "ページ 4・(4) 借入金・合計の帯" });
    await expect(
      readIncomeBands(fake(JSON.stringify({ pages: [] })).client, [
        { page: 4, section: 4, total: new Uint8Array([1]) },
      ]),
    ).rejects.toThrow(/1 送ったのに、0 件/);
  });

  it("訂正の欄・読めない欄は、決まった欄の名前だけを受け付ける", async () => {
    const free = { ...READ, corrections: ["収入総額の欄"] };
    await expect(
      readSummary(fake(JSON.stringify(free)).client, new Uint8Array(), new Uint8Array()),
    ).rejects.toThrow();
  });

  it("途中で終わった応答・形の違う応答は止める", async () => {
    await expect(
      readSummary(fake("{}", "max_tokens").client, new Uint8Array(), new Uint8Array()),
    ).rejects.toThrow(/max_tokens/);
    await expect(
      readSummary(fake("{}").client, new Uint8Array(), new Uint8Array()),
    ).rejects.toThrow();
  });
});

describe("Claude の API の client（ID 連携）", () => {
  const gha = {
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.example/?api-version=2.0",
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request-token",
    ANTHROPIC_FEDERATION_RULE_ID: "fdrl_x",
    ANTHROPIC_ORGANIZATION_ID: "org-1",
    ANTHROPIC_SERVICE_ACCOUNT_ID: "svac_x",
  };

  it("GitHub Actions の中で、ルールと組織の ID があるときだけ ID 連携にする", () => {
    expect(federationFromEnv(gha)).toEqual({
      federationRuleId: "fdrl_x",
      organizationId: "org-1",
      serviceAccountId: "svac_x",
    });
    expect(federationFromEnv({ ...gha, ANTHROPIC_FEDERATION_RULE_ID: "" })).toBeNull();
  });

  it("ルールの ID があるのに組織の ID か GitHub のトークンの取り口がなければ、黙って既定の認証にしない", () => {
    expect(() => federationFromEnv({ ...gha, ACTIONS_ID_TOKEN_REQUEST_URL: undefined })).toThrow(
      /id-token: write/,
    );
    expect(() => federationFromEnv({ ...gha, ANTHROPIC_ORGANIZATION_ID: "" })).toThrow(
      /ANTHROPIC_ORGANIZATION_ID/,
    );
  });

  it("作るときに1回交換してみて、断られれば読み始める前に止める", async () => {
    const calls: string[] = [];
    const fake = (exchange: Response) =>
      (async (u: URL | string) => {
        const url = String(u);
        calls.push(url.startsWith("https://token.example/") ? "github" : url);
        return url.startsWith("https://token.example/")
          ? Response.json({ value: `jwt-${calls.length}` })
          : exchange.clone();
      }) as unknown as typeof fetch;
    const denied = new Response(JSON.stringify({ error: "invalid_grant" }), { status: 401 });
    const e = await createFundsClient(gha, fake(denied)).catch((x: unknown) => x);
    expect(isAuthError(e)).toBe(true);
    expect(calls).toEqual(["github", "https://api.anthropic.com/v1/oauth/token"]);
    calls.length = 0;
    const ok = Response.json({ access_token: "at", expires_in: 600 });
    await expect(createFundsClient(gha, fake(ok))).resolves.toBeDefined();
    expect(calls).toEqual(["github", "https://api.anthropic.com/v1/oauth/token"]);
  });

  it("断られたとき（400・401・403）だけを止めるものとみなし、一時的な失敗では止めない", async () => {
    expect(isAuthError(new Error("PDF を取れません"))).toBe(false);
    const exchange = (status: number) =>
      createFundsClient(gha, (async (u: URL | string) =>
        String(u).startsWith("https://token.example/")
          ? Response.json({ value: "jwt" })
          : new Response("{}", { status })) as unknown as typeof fetch).catch((x: unknown) => x);
    for (const status of [400, 401, 403]) expect(isAuthError(await exchange(status))).toBe(true);
    for (const status of [429, 500, 503]) expect(isAuthError(await exchange(status))).toBe(false);
    const github = githubIdentityToken(
      gha,
      (async () => new Response("busy", { status: 503 })) as unknown as typeof fetch,
    );
    expect(isAuthError(await github().catch((x: unknown) => x))).toBe(false);
  });

  it("呼ぶたびに、GitHub から audience を付けて新しい OIDC トークンをもらう", async () => {
    const urls: string[] = [];
    let n = 0;
    const get = githubIdentityToken(gha, (async (u: URL, init: RequestInit) => {
      urls.push(String(u));
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer request-token");
      n++;
      return Response.json({ value: `jwt-${n}` });
    }) as unknown as typeof fetch);
    expect([await get(), await get()]).toEqual(["jwt-1", "jwt-2"]);
    expect(urls[0]).toBe(
      "https://token.example/?api-version=2.0&audience=https%3A%2F%2Fapi.anthropic.com",
    );
    const fail = githubIdentityToken(
      gha,
      (async () => new Response("no", { status: 403 })) as unknown as typeof fetch,
    );
    await expect(fail()).rejects.toThrow(/HTTP 403/);
  });
});
