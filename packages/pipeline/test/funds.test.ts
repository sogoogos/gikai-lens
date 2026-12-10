import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { findIndexRow, indexOrgName } from "../src/build/funds.ts";
import { type FundsClient, readSummary, type SummaryRead } from "../src/funds/extract.ts";
import { type OcrLine, type OcrPage, parseTesseractTsv } from "../src/funds/ocr.ts";
import { bandIsClean, classifyPage, findBands, incomeHeading, rowsOf } from "../src/funds/pages.ts";
import { reconcile } from "../src/funds/reconcile.ts";
import { parseFundsIndex } from "../src/sources/soumu-funds.ts";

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
    // 参議院議員の行は使わない。団体名が一覧にない
    expect(findIndexRow(idx.rows, "参院 太郎", "架空会")).toBeNull();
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

describe("その3〜その6 の帯", () => {
  // 見出し・列の名前・明細の行（架空の人名）・小計（欄ごとに分かれて読まれた）・合計
  const income = page([
    line(100, "(その6)"),
    line(140, "(6)その他の収入"),
    line(180, "行番号摘要金額備考"),
    line(220, "1架空一郎への貸付の返済100,000"),
    line(820, "の頁の", 100),
    line(821, "小", 300),
    line(822, "計100,000", 400),
    line(870, "1件10万円未満のもの3,000"),
    line(910, "合計103,000"),
  ]);

  it("見出しの行と次の行のあいだまで、「この頁の小計」の行と前の行のあいだから下まで", () => {
    const b = findBands(income, 6);
    expect(b).toEqual({ head: { y: 0, h: 170 }, total: { y: 530, h: 470 } });
    if (!b) return;
    expect(bandIsClean(income, b.head, "head")).toBe(true);
    expect(bandIsClean(income, b.total, "total")).toBe(true);
  });

  it("見出しか小計の行がなければ帯を作らない", () => {
    expect(findBands(income, 3)).toBeNull();
    expect(findBands(page(income.lines.filter((l) => l.top < 800)), 6)).toBeNull();
  });

  it("帯に明細の行がかかれば送らない（帯の端にまたがる行も見る）", () => {
    // 合計の帯の始まりを明細の行の高さまで上げた場合
    expect(bandIsClean(income, { y: 225, h: 775 }, "total")).toBe(false);
    // 見出しの帯を列の名前と明細の行まで広げた場合
    expect(bandIsClean(income, { y: 0, h: 230 }, "head")).toBe(false);
  });

  it("小計・合計の行は、金額を字に読み違えた3字まで許す。目印のない行は1字まで", () => {
    const noisy = page([line(820, "この頁の小計1了0乙0"), line(900, "合計1了乙丁")]);
    expect(bandIsClean(noisy, { y: 800, h: 200 }, "total")).toBe(true);
    const name = page([line(820, "この頁の小計"), line(860, "田中100")]);
    expect(bandIsClean(name, { y: 800, h: 200 }, "total")).toBe(false);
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
  const bands = {
    pages: [
      { section: "3" as const, pageSubtotal: 450_000, under100k: 30_000, total: 480_000 },
      { section: "6" as const, pageSubtotal: 20_000, under100k: -1, total: 20_000 },
    ],
  };

  it("総括表・寄附・支出・(3)〜(6)・本年の収入の式がすべて合えば ok", () => {
    const r = reconcile(READ, bands);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.sections).toEqual({ 3: 480_000, 4: 0, 5: 0, 6: 20_000 });
  });

  it("合わない式・読めない欄・送らなかった項目があれば ok にしない", () => {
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
    expect(reconcile(READ, { pages: bands.pages.slice(1) }).ok).toBe(false);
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

  it("途中で終わった応答・形の違う応答は止める", async () => {
    await expect(
      readSummary(fake("{}", "max_tokens").client, new Uint8Array(), new Uint8Array()),
    ).rejects.toThrow(/max_tokens/);
    await expect(
      readSummary(fake("{}").client, new Uint8Array(), new Uint8Array()),
    ).rejects.toThrow();
  });
});
