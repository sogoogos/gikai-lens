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
  readSinglePage,
  readSummary,
  type SummaryRead,
} from "../src/funds/extract.ts";
import { ocrPlain, pageIn, parseTesseractTsv, tesseractTsv, totalPages } from "../src/funds/ocr.ts";
import { incomeHeading, pageMarker } from "../src/funds/pages.ts";
import { publicationIngested } from "../src/funds/publications.ts";
import { type IncomeBandRead, reconcile, sectionTotal } from "../src/funds/reconcile.ts";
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

  it("1行の読みで tesseract が落ちたら、ひとまとまりの文としてもう1回だけ読む。ほかは読み直さない", async () => {
    /** 分け方ごとの答え。Error なら、その分け方で失敗する */
    const tool = (answers: Partial<Record<string, string | Error>>) => {
      const calls: string[] = [];
      let retries = 0;
      const options = {
        onRetry: () => {
          retries++;
        },
        read: async (_png: string, psm: string) => {
          calls.push(psm);
          const a = answers[psm];
          if (a instanceof Error) throw a;
          return a ?? "";
        },
      };
      return { calls, options, retries: () => retries };
    };
    const crash = (signal: string | null, code: number | null = null) =>
      Object.assign(new Error("Command failed: tesseract"), { code, signal });
    const one = tool({ "7": crash("SIGFPE"), "6": "読めた" });
    expect(await tesseractTsv("a.png", "7", one.options)).toBe("読めた");
    expect([one.calls, one.retries()]).toEqual([["7", "6"], 1]);
    // 2回とも落ちれば、両方のようすを書いて失敗にする
    const twice = tool({ "7": crash("SIGFPE"), "6": crash(null, 134) });
    await expect(tesseractTsv("a.png", "7", twice.options)).rejects.toThrow(
      "--psm 7・シグナル SIGFPE、読み直した --psm 6 でも 終了コード 134",
    );
    expect(twice.calls).toEqual(["7", "6"]);
    // 1行でない読みは、読み直さない
    const head = tool({ "6": crash("SIGSEGV"), "7": "読めた" });
    await expect(tesseractTsv("a.png", "6", head.options)).rejects.toThrow(
      "--psm 6・シグナル SIGSEGV",
    );
    expect([head.calls, head.retries()]).toEqual([["6"], 0]);
    // 起動できなければ、そのまま失敗にする
    const missing = tool({
      "7": Object.assign(new Error("spawn tesseract ENOENT"), { code: "ENOENT" }),
    });
    await expect(tesseractTsv("a.png", "7", missing.options)).rejects.toThrow(/ENOENT$/);
    expect(missing.calls).toEqual(["7"]);
    // ocr・ocrPlain も、この読み方を通る
    const row = [
      "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
      "5\t1\t1\t1\t1\t1\t10\t5\t40\t20\t90\t合計",
    ].join("\n");
    const plain = tool({ "7": crash("SIGFPE"), "6": row });
    expect(await ocrPlain("a.png", "7", plain.options)).toBe("合計");
    expect(plain.retries()).toBe(1);
  });
});

describe("見出しと番号の印", () => {
  it("様式の番号の印（2けたも）と、収入の項目の見出しを読む", () => {
    expect([pageMarker("(その6)"), pageMarker("（その１３）"), pageMarker("その他")]).toEqual([
      6,
      13,
      null,
    ]);
    expect(incomeHeading("(3)機関紙誌の発行その他の事業による収入")).toBe(3);
    expect(incomeHeading("(@6)その他の収入")).toBe(6);
    expect(incomeHeading("(6)その他の収入、|")).toBe(6);
    // 閉じ括弧が欠けて読まれても、行の終わりなら番号とみる。「(その154」のように数字が続くものは違う
    expect([pageMarker("(その6"), pageMarker("(その154")]).toEqual([6, null]);
    // その10 の見出しのように、続きのあるものは当たらない
    expect(incomeHeading("その他の事業による収入のうち特定パーティーの対価に係る収入")).toBeNull();
  });
});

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
  });

  it("党費・会費の員数だけが読めないときは、止めない（員数は載せない）", () => {
    const fees = { ...READ.membershipFees, members: -1 };
    const noCount: SummaryRead = {
      ...READ,
      membershipFees: fees,
      unreadable: ["membershipFees.members"],
    };
    expect(reconcile(noCount, bands)).toMatchObject({ ok: true, unreadable: [] });
    // ほかの欄も読めなければ、これまでどおり止める
    const other: SummaryRead = {
      ...noCount,
      unreadable: [...noCount.unreadable, "donations.individual"],
    };
    expect(reconcile(other, bands)).toMatchObject({
      ok: false,
      unreadable: ["donations.individual"],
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

  const page = (pageSubtotal: number, total: number, under100k = -1): IncomeBandRead => ({
    section: 3,
    pageSubtotal,
    under100k,
    total,
  });

  it("「この頁の小計」の行がない様式では、合計だけを使い、本年の収入の式で確かめる", () => {
    const r = reconcile(READ, [page(-1, 480_000), { ...page(-1, 20_000, 15_000), section: 6 }]);
    expect(r.ok).toBe(true);
    expect(r.sections).toEqual({ 3: 480_000, 4: 0, 5: 0, 6: 20_000 });
    expect(r.checks.some((c) => c.label.startsWith("(3)"))).toBe(false);
    // 合計を読み違えれば、本年の収入が合わない
    expect(reconcile(READ, [page(-1, 489_000), { ...page(-1, 20_000), section: 6 }]).ok).toBe(
      false,
    );
  });

  it("「この頁の小計」の行があれば、合計との式も確かめる（本年の収入だけが合っていても ok にしない）", () => {
    const r = reconcile(READ, [page(48_000, 480_000), { ...page(20_000, 20_000), section: 6 }]);
    expect(r.ok).toBe(false);
    expect(r.checks.filter((c) => !c.ok).map((c) => c.label)).toEqual([
      "(3) の合計 = この頁の小計 + 1件10万円未満のもの",
    ]);
  });

  it("何ページかにまたがる項目の合計は、最後のページの通しの合計か、ページごとの合計の和", () => {
    // 合計は最後のページだけ。途中のページの欄は空欄か 0
    expect(sectionTotal([page(300, -1), page(180, 480)])).toBe(480);
    expect(sectionTotal([page(300, 0), page(180, 480)])).toBe(480);
    // 途中のページにも合計を書き、最後のページは通し
    expect(sectionTotal([page(300, 300), page(180, 480)])).toBe(480);
    // どのページの合計も、そのページの分だけ
    expect(sectionTotal([page(300, 300), page(180, 180)])).toBe(480);
    expect(sectionTotal([page(0, 0)])).toBe(0);
  });

  it("合計が読めないか、ページの合計どうしの関係が分からなければ決めない（ok にしない）", () => {
    expect(sectionTotal([page(300, -2)])).toBeNull();
    expect(sectionTotal([page(300, -1)])).toBeNull();
    expect(sectionTotal([page(300, 300), page(180, 999)])).toBeNull();
    // 訂正前と訂正後の同じページを二重に読んだ：足した額になり、本年の収入が合わない
    expect(sectionTotal([page(480, 480), page(480, 480)])).toBe(960);
    for (const bad of [[page(480_000, -2)], [page(480_000, 480_000), page(480_000, 480_000)]]) {
      const r = reconcile(READ, [...bad, { ...page(20_000, 20_000), section: 6 }]);
      expect(r.ok).toBe(false);
      expect(r.checks.some((c) => !c.ok)).toBe(true);
    }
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

  describe("支出の総括表のページがない報告書（その2 だけを送る）", () => {
    const none = { business: 0, loans: 0, grants: 0, other: 0 };
    const zeros = {
      ordinary: { personnel: 0, utilities: 0, supplies: 0, office: 0, subtotal: 0 },
      political: {
        ...READ.political,
        organization: 0,
        business: { ...READ.political.business, total: 0, fundraisingParty: 0 },
        subtotal: 0,
      },
      expenditureTotal: 0,
    };
    const read = (answer: unknown) => {
      const f = fake(JSON.stringify(answer));
      return { ...f, result: readSinglePage(f.client, new Uint8Array([1])) };
    };

    it("収入と支出の内訳がすべて載っている様式なら、それを使う", async () => {
      const otherIncome = { business: 480_000, loans: 0, grants: 0, other: 20_000 };
      const { calls, result } = read({ ...READ, detailed: true, otherIncome });
      const r = await result;
      expect(r.value).toEqual(READ);
      expect(r.sections).toEqual({ 3: 480_000, 4: 0, 5: 0, 6: 20_000 });
      expect(reconcile(READ, [], r.sections).ok).toBe(true);
      const content = calls[0]?.messages[0]?.content as Anthropic.ContentBlockParam[];
      expect(content.filter((c) => c.type === "image")).toHaveLength(1);
      // 1つでも合わない・読めない
      expect(reconcile(READ, [], { 3: 480_000, 4: 0, 5: 0, 6: 2_000 }).ok).toBe(false);
      expect(reconcile(READ, [], { 3: 480_000, 4: 0, 5: -1, 6: 20_000 }).ok).toBe(false);
    });

    it("支出の内訳が載っていない様式なら、支出総額が 0 円のときだけ、内訳を 0 円とする", async () => {
      const sono2 = { ...READ, ...zeros, detailed: false, otherIncome: none };
      const total = (expenditureTotal: number) => ({ ...READ.summary, expenditureTotal });
      const zero = await read({ ...sono2, summary: total(0) }).result;
      expect(zero.value).toEqual({ ...READ, ...zeros, summary: total(0) });
      expect(zero.sections).toBeNull();
      // 支出があるのに内訳がなければ、読まない。支出総額が読めない（-1）ときも
      for (const n of [600_000, -1]) {
        const r = await read({ ...sono2, summary: total(n) }).result;
        expect(r.value).toBeNull();
        expect(r.usage.inputTokens).toBe(100);
      }
    });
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

describe("いくつかの PDF に分かれている報告書", () => {
  const report = [
    { file: "1.pdf", pages: 3 },
    { file: "2.pdf", pages: 2 },
  ];
  it("通し番号のページが、どの PDF の何ページ目かを出す", () => {
    expect(totalPages(report)).toBe(5);
    expect([1, 3, 4, 5].map((n) => pageIn(report, n))).toEqual([
      { file: "1.pdf", page: 1 },
      { file: "1.pdf", page: 3 },
      { file: "2.pdf", page: 1 },
      { file: "2.pdf", page: 2 },
    ]);
    expect(() => pageIn(report, 6)).toThrow("6 ページはありません");
    expect(() => pageIn(report, 0)).toThrow();
  });
});
