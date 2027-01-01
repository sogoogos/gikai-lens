import {
  fundsContext,
  fundsOverview,
  fundValuesProblems,
  memberFunds,
  pageDataEntries,
} from "@gikai-lens/core";
import type { Chamber, FundReport } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  generateSampleDataset,
  SAMPLE_DATE,
} from "../../../packages/pipeline/src/sample/generate.ts";
import {
  aboutYen,
  balanceBars,
  correctionLabels,
  excludedRows,
  expenditureGroups,
  expenditureItems,
  fitStack,
  formatYen,
  fundsPendingText,
  fundsYearLabel,
  incomeItems,
  incomeRows,
  mismatchText,
  noOrgText,
  noRelatedOrgText,
  notFoundText,
  overviewExpenditure,
  overviewIncome,
  pdfPageHref,
  relatedCorrectionLabels,
  relatedNoDataText,
  rosterAsOf,
  shareText,
  spreadDots,
  spreadRows,
} from "../src/lib/funds.ts";

const ds = generateSampleDataset();
const okReports = ds.fundReports.filter(
  (r): r is FundReport & { values: NonNullable<FundReport["values"]> } =>
    r.status === "ok" && r.values !== undefined,
);

describe("金額と年分の書き方", () => {
  it("四捨五入せず、万・億で区切る", () => {
    expect(formatYen(0)).toBe("0円");
    expect(formatYen(3_222)).toBe("3,222円");
    expect(formatYen(7_000_000)).toBe("700万円");
    expect(formatYen(39_543_371)).toBe("3,954万3,371円");
    expect(formatYen(123_456_789)).toBe("1億2,345万6,789円");
    expect(formatYen(100_000_000)).toBe("1億円");
    expect(() => formatYen(-1)).toThrow();
  });

  it("年分は元号で書く", () => {
    expect(fundsYearLabel(2025)).toBe("令和7年分");
    expect(fundsYearLabel(2019)).toBe("令和元年分");
    expect(fundsYearLabel(2018)).toBe("平成30年分");
  });
});

describe("内訳の表（サンプルデータ）", () => {
  it("サンプルに、数値・合わない・報告書がない・取り込めない・名簿にない、の5つの形がある", () => {
    const ctx = fundsContext(ds, SAMPLE_DATE);
    expect(ctx.pending).toBeNull();
    const kinds = new Set(
      ds.memberships
        .filter((m) => m.chamberId === "kokkai-shugiin" && m.to === null)
        .map((m) => {
          const f = memberFunds(ctx, m.personId, m.chamberId);
          return f.kind === "report" ? f.report.status : f.kind;
        }),
    );
    expect([...kinds].sort()).toEqual(["mismatch", "no-org", "not-collected", "not-found", "ok"]);
  });

  it("収入の内訳の主な6行の和は本年の収入、支出の2つのまとまりの和は支出の合計（図の合計が報告書の合計と合う）", () => {
    expect(okReports.length).toBeGreaterThan(0);
    for (const r of okReports) {
      expect(fundValuesProblems(r.values)).toEqual([]);
      const main = incomeRows(r.values).filter((x) => !x.sub);
      expect(main).toHaveLength(6);
      expect(main.reduce((s, x) => s + x.amount, 0)).toBe(r.values.summary.incomeThisYear);
      const groups = expenditureGroups(r.values);
      expect(groups.reduce((s, g) => s + g.amount, 0)).toBe(r.values.summary.expenditureTotal);
      for (const g of groups)
        expect(g.rows.filter((x) => !x.sub).reduce((s, x) => s + x.amount, 0)).toBe(g.amount);
    }
  });

  it("「うち」の行は 0 円なら出さない。主な行は 0 円でも出す（全議員に同じ項目を出す）", () => {
    for (const r of okReports) {
      const rows = incomeRows(r.values);
      expect(rows.filter((x) => x.sub).every((x) => x.amount > 0)).toBe(true);
      const items = expenditureGroups(r.values).flatMap((g) => g.rows);
      expect(items.filter((x) => !x.sub)).toHaveLength(10);
    }
  });
});

describe("訂正のあった欄", () => {
  it("画面の言葉にする。載せていない欄は書かず、知らない書き方は「ほかの欄」にまとめて最後に置く", () => {
    expect(
      correctionLabels([
        "summary.incomeTotal",
        "membershipFees.members",
        "something.new",
        "political.business.fundraisingParty",
        "membershipFees.amount",
      ]),
    ).toEqual(["収入総額", "政治資金パーティー開催事業費", "党費・会費", "ほかの欄"]);
  });

  it("政党の支部・後援会などの欄では、画面に出している収入総額と支出総額の訂正だけを書く", () => {
    expect(
      relatedCorrectionLabels([
        "summary.expenditureTotal",
        "expenditureTotal",
        "summary.incomeTotal",
        "summary.carriedToNextYear",
        "donations.total",
      ]),
    ).toEqual(["収入総額", "支出総額"]);
    expect(relatedCorrectionLabels(["expenditureTotal"])).toEqual(["支出総額"]);
    expect(relatedCorrectionLabels(["summary.carriedFromLastYear", "donations.total"])).toEqual([]);
    expect(relatedCorrectionLabels([])).toEqual([]);
  });
});

describe("議員のページの内訳（決定事項79。サンプルデータ）", () => {
  it("寄附を出どころごとに分けても、項目の和が本年の収入と同じ", () => {
    expect(okReports.length).toBeGreaterThan(0);
    for (const r of okReports) {
      const sum = incomeItems(r.values).reduce((n, i) => n + i.amount, 0);
      expect(sum, r.id).toBe(r.values.summary.incomeThisYear);
    }
  });

  it("支出の項目の和が、経常経費・政治活動費の合計と支出の総額に合う", () => {
    for (const r of okReports) {
      const groups = expenditureItems(r.values);
      for (const g of groups)
        expect(
          g.items.reduce((n, i) => n + i.amount, 0),
          `${r.id} ${g.label}`,
        ).toBe(g.amount);
      expect(
        groups.reduce((n, g) => n + g.amount, 0),
        r.id,
      ).toBe(r.values.expenditure.total);
    }
  });

  it("項目の並びは、金額によらず様式の順", () => {
    const orders = new Set(
      okReports.map((r) =>
        incomeItems(r.values)
          .map((i) => i.label)
          .join(),
      ),
    );
    expect(orders.size).toBe(1);
  });
});

describe("準備中の理由", () => {
  const shugiin = { name: "衆議院" } as Chamber;
  const sangiin = { name: "参議院" } as Chamber;
  it("決まっていないのがすべて都道府県届出の団体なら、そう書く", () => {
    const text = fundsPendingText("incomplete", shugiin, {
      undetermined: 3,
      undeterminedPrefecture: 3,
    });
    expect(text).toContain("全員「準備中」");
    expect(text).toContain("都道府県の選挙管理委員会");
    expect(
      fundsPendingText("incomplete", shugiin, { undetermined: 3, undeterminedPrefecture: 2 }),
    ).not.toContain("都道府県の選挙管理委員会");
  });
  it("参議院議員は、まず衆議院議員の分から取り込んでいると書く", () => {
    expect(
      fundsPendingText("chamber", sangiin, { undetermined: 0, undeterminedPrefecture: 0 }),
    ).toContain("参議院議員の分は、まだ取り込んでいません");
  });
});

describe("数値を載せない理由（合わない）", () => {
  it("議員の報告書に誤りがあるように読める書き方をしない。ページを見分けられなかった団体は分けて書く", () => {
    const pdf = { sha256: "a", pages: 9, read: { summary: 2, expenditure: 6, income: [] } };
    expect(mismatchText({ pdf })).toContain("まだ確かめられていない");
    expect(mismatchText({})).toContain("見分けられていない");
    for (const text of [mismatchText({ pdf }), mismatchText({})]) {
      expect(text).toContain("報告書に誤りがあるという意味ではありません");
      expect(text).not.toContain("合わな");
    }
  });
});

describe("原本の PDF へのリンク", () => {
  it("出典の URL が PDF そのものでないときは、リンクしない", () => {
    expect(pdfPageHref("https://a.example/1.pdf", {}, 2)).toBe("https://a.example/1.pdf#page=2");
    expect(pdfPageHref("https://a.example/", { notLinked: true }, 2)).toBeUndefined();
  });
});

describe("報告書が見つからない理由", () => {
  it("公表したところの名前と年分を書く（届出先が都道府県なら、総務省とは書かない）", () => {
    const text = notFoundText("架空県選挙管理委員会", "令和7年分");
    expect(text).toContain("架空県選挙管理委員会の定期公表（令和7年分）");
    expect(text).not.toContain("総務省");
    expect(text).toContain("提出されていないとは限りません");
  });
});

describe("議員ページの更新日（決定事項31）", () => {
  const target = okReports[0];
  if (!target) throw new Error("サンプルに数値のある報告書がない");
  const pageOf = (d: typeof ds) =>
    JSON.stringify(pageDataEntries(d, SAMPLE_DATE).get(`member:${target.personId}`));
  /** target の数値を変えたデータ */
  const withChangedValues = (d: typeof ds) => ({
    ...d,
    fundReports: d.fundReports.map((r) =>
      r.id === target.id && r.values
        ? {
            ...r,
            values: {
              ...r.values,
              income: { ...r.values.income, other: r.values.income.other + 1 },
            },
          }
        : r,
    ),
  });

  it("準備中のあいだは、読み取り結果が変わっても議員ページの中身は変わらない", () => {
    // まだ公開していない年分で、ほかの議員の報告書を1件除くと、決まっていない人ができて全員準備中になる
    const other = ds.fundReports.find((r) => r.personId !== target.personId);
    const pending = {
      ...ds,
      manifest: { ...ds.manifest, fundsPublishedYears: [] },
      fundReports: ds.fundReports.filter((r) => r !== other),
    };
    expect(fundsContext(pending, SAMPLE_DATE).pending).toBe("incomplete");
    expect(pageOf(withChangedValues(pending))).toBe(pageOf(pending));
  });

  it("準備中の欄は、ページの中身に入れない（欄が加わっただけでは更新日を進めない）", () => {
    const none = { ...ds, politicalOrganizations: [], fundReports: [] };
    const entry = pageDataEntries(none, SAMPLE_DATE).get(`member:${target.personId}`);
    expect(entry).not.toHaveProperty("funds");
    // 参議院議員も同じ
    const sangiin = ds.memberships.find((m) => m.chamberId === "kokkai-sangiin");
    expect(pageDataEntries(ds, SAMPLE_DATE).get(`member:${sangiin?.personId}`)).not.toHaveProperty(
      "funds",
    );
  });

  it("数値を出しているときは、数値が変われば中身も変わる。読み取った日だけが変わっても変わらない", () => {
    expect(pageOf(withChangedValues(ds))).not.toBe(pageOf(ds));
    const rechecked = {
      ...ds,
      fundReports: ds.fundReports.map((r) => ({ ...r, checkedOn: "2026-12-31" })),
    };
    expect(pageOf(rechecked)).toBe(pageOf(ds));
  });
});

describe("名簿にない議員の文", () => {
  it("名簿の時点を出典の題名から読んで入れる", () => {
    const title = "政治団体名簿「令和8年3月31日時点における現職国会議員に係る資金管理団体」";
    expect(rosterAsOf(title)).toBe("令和8年3月31日");
    expect(noOrgText(title)).toContain("総務省の政治団体名簿（令和8年3月31日時点）");
    expect(noOrgText(title)).toContain(
      "名簿の時点より前に議員でなくなった人、あとに議員になった人や、あとに資金管理団体を指定した人は",
    );
  });
  it("題名から時点を読めなければ、時点を書かない", () => {
    expect(rosterAsOf("政治団体名簿")).toBeNull();
    expect(noOrgText("政治団体名簿")).toContain(
      "総務省の政治団体名簿の「現職国会議員に係る資金管理団体」の一覧に",
    );
  });
});

describe("本年の収入が 0 円の団体（サンプルデータ）", () => {
  it("サンプルにあり、内訳は 0 円", () => {
    const zero = okReports.find((r) => r.values.summary.incomeThisYear === 0);
    if (!zero) throw new Error("サンプルに本年の収入が 0 円の団体がない");
    const main = incomeRows(zero.values).filter((x) => !x.sub);
    expect(main.every((x) => x.amount === 0)).toBe(true);
    expect(fundValuesProblems(zero.values)).toEqual([]);
  });
});

describe("1年の収支の図", () => {
  it("2本の帯は同じ長さで、どちらも収入総額になる（サンプルデータ）", () => {
    for (const r of okReports) {
      const s = r.values.summary;
      for (const b of balanceBars(s)) {
        expect(b.parts[0].amount + b.parts[1].amount).toBe(s.incomeTotal);
        expect(b.parts[1].x).toBeCloseTo(b.parts[0].width);
        if (s.incomeTotal > 0) expect(b.parts[0].width + b.parts[1].width).toBeCloseTo(100);
      }
    }
  });

  it("収入総額が0円なら、帯の長さは0（割り算で壊れない）", () => {
    const zero = {
      incomeTotal: 0,
      carriedFromLastYear: 0,
      incomeThisYear: 0,
      expenditureTotal: 0,
      carriedToNextYear: 0,
    };
    for (const b of balanceBars(zero)) expect(b.parts.map((p) => p.width)).toEqual([0, 0]);
  });
});

describe("割合の書き方", () => {
  it("0円でないのに0.0%になるものは「0.1%未満」、0円は0.0%", () => {
    expect(shareText(1, 1_000_000)).toBe("0.1%未満");
    expect(shareText(0, 1_000_000)).toBe("0.0%");
    expect(shareText(500, 1_000)).toBe("50.0%");
    expect(shareText(0, 0)).toBe("—");
  });
});

describe("政治資金の全体のまとめの表（決定事項48。サンプルデータ）", () => {
  const chamber = ds.chambers.find((c) => c.id === "kokkai-shugiin") as Chamber;
  const o = fundsOverview(ds, fundsContext(ds, SAMPLE_DATE), chamber, SAMPLE_DATE);
  if (!o) throw new Error("サンプルデータでまとめが出ない");
  const main = (groups: ReturnType<typeof overviewIncome>) =>
    groups.flatMap((g) => g.rows).filter((r) => !r.sub);

  it("内訳の和が、本年の収入・支出の合計になる", () => {
    const sum = (rows: { amount: number }[]) => rows.reduce((s, r) => s + r.amount, 0);
    expect(sum(main(overviewIncome(o)))).toBe(o.totals.summary.incomeThisYear);
    expect(sum(main(overviewExpenditure(o)))).toBe(o.totals.summary.expenditureTotal);
  });

  it("どの行も、金額があれば団体の数もあり、入れた団体の数を超えない", () => {
    for (const r of [...overviewIncome(o), ...overviewExpenditure(o)].flatMap((g) => g.rows)) {
      expect(r.count > 0).toBe(r.amount > 0);
      expect(r.count).toBeLessThanOrEqual(o.included);
    }
  });

  it("入れていない理由は、0人のものを出さない", () => {
    const rows = excludedRows({ ...o.excluded, mismatch: 0 });
    expect(rows.map((r) => r.key)).not.toContain("mismatch");
    expect(rows.every((r) => r.count > 0)).toBe(true);
  });
});

describe("団体ごとの金額の広がりの図（決定事項84）", () => {
  const spread = (zero: number, bands: number[], over: number) => ({
    count: zero + over + bands.reduce((n, x) => n + x, 0),
    zero,
    bands,
    over,
    median: 0,
    mean: 0,
  });
  const own = spread(7, [184, 69, 36, 33, 16, 10, 3, 4, 3, 0], 8);
  const related = spread(45, [263, 120, 87, 45, 23, 13, 13, 2, 6, 1], 1);

  it("金額の大きい段が上で、0円がいちばん下。どの団体も1回だけ数える", () => {
    const rows = spreadRows(own, related);
    expect(rows.map((r) => r.label)).toEqual([
      "1億円以上",
      ...[9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => `${n},000万円台`),
      "1,000万円未満",
      "0円",
    ]);
    expect(rows.reduce((n, r) => n + r.own, 0)).toBe(own.count);
    expect(rows.reduce((n, r) => n + r.related, 0)).toBe(related.count);
  });

  it("いちばん多い段も、数字と一緒に図の幅に収まる", () => {
    for (const s of [
      { w: 324, pitch: 3.9, label: 84, font: 11.5 },
      { w: 900, pitch: 7.8, label: 124, font: 14 },
    ])
      for (const most of [1, 45, 278, 619, 999]) {
        const size = { ...s, stack: fitStack(most, s, 9) };
        const dots = spreadDots(most, "right", size);
        expect(dots).toHaveLength(most);
        // 数字3けたの幅（1字は文字の大きさの6割あまり）
        expect(Math.max(...dots.map((d) => d.x)) + s.pitch / 2 + 5 + s.font * 1.9).toBeLessThan(
          s.w,
        );
        expect(Math.max(...dots.map((d) => d.y))).toBeLessThan(size.stack * s.pitch);
        // 左は、まん中をはさんで右と同じ形
        const left = spreadDots(most, "left", size);
        expect(left.map((d) => s.w - d.x)).toEqual(dots.map((d) => expect.closeTo(d.x, 6)));
      }
  });

  it("金額は、10万円の位までのおよその値で書く", () => {
    expect(aboutYen(9_498_000)).toBe("約950万円");
    expect(aboutYen(18_690_115)).toBe("約1,870万円");
    expect(aboutYen(123_456_789)).toBe("約1億2,350万円");
    expect(aboutYen(0)).toBe("0円");
    expect(aboutYen(30_000)).toBe("10万円未満");
  });
});

describe("ほかの国会議員関係政治団体の「データなし」の理由（決定事項50）", () => {
  const text = (r: Parameters<typeof relatedNoDataText>[0]) =>
    relatedNoDataText(r, "架空県選挙管理委員会", "令和7年分");
  it("見つからない・確かめられない団体を、出していない・誤りがあると読める書き方をしない", () => {
    expect(text(null)).toContain("まだ読み取っていません");
    expect(text({ status: "not-found" })).toContain("提出されていないという意味ではありません");
    expect(text({ status: "mismatch" })).toContain("報告書に誤りがあるという意味ではありません");
    expect(noRelatedOrgText("名簿（令和8年3月31日時点）")).toContain("（令和8年3月31日時点）に");
    expect(noRelatedOrgText("名簿")).toContain("あとに届け出た団体は、この名簿には載りません");
    expect(text({ status: "not-collected", note: "断られている" })).toBe("断られている");
  });
});
