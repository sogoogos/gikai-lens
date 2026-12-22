import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Chamber,
  Counterparty,
  CuratedSource,
  FinanceItem,
  FinanceReport,
  Hereditary,
  Lens,
  Party,
  Person,
  SelfReportedTag,
  Source,
} from "../src/index.ts";

const ref = { sourceId: "src-sample-profile" };

const person = {
  id: "m1",
  slug: "m1-kakuu-no1",
  name: { value: "架空の議員 No.1", ...ref },
  nameKana: { value: "かくうのぎいん", ...ref },
  birthDate: { value: "1970-04-01", ...ref },
  gender: { value: null, ...ref },
  career: [
    {
      value: { start: "1993", end: null, text: "〇〇大学 卒業", category: "education" },
      ...ref,
    },
  ],
  hereditary: { value: { hasRelative: false, relatives: [] }, ...ref },
  exBureaucrat: { value: { isExBureaucrat: false, organizations: [] }, ...ref },
  photo: null,
  selfReportedTags: [],
};

describe("Source", () => {
  it("正しい出典を受け付ける", () => {
    const r = Source.safeParse({
      id: "src-sample-profile",
      url: "https://example.com/sample/profile",
      title: "サンプルデータ（架空）",
      publisher: "議会レンズ",
      retrievedAt: "2026-12-01",
      licenseId: "sample",
    });
    expect(r.success).toBe(true);
  });

  it("取得日が日付でなければ落とす", () => {
    const r = Source.safeParse({
      id: "src-x",
      url: "https://example.com/",
      title: "x",
      publisher: "x",
      retrievedAt: "2026/12/01",
      licenseId: "other",
    });
    expect(r.success).toBe(false);
  });
});

describe("URL は http・https だけ（リンクにしたときにスクリプトが動く javascript: などを通さない）", () => {
  const BAD = [
    "javascript:alert(document.domain)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "ftp://example.com/a",
  ];
  const source = {
    id: "src-x",
    title: "x",
    publisher: "x",
    retrievedAt: "2026-12-01",
    licenseId: "other",
  };
  const curated = { title: "x", publisher: "x", retrievedAt: "2026-12-01", licenseId: "other" };
  const party = {
    id: "party-a",
    slug: "a",
    name: "A党",
    shortName: "A",
    colorToken: "c1",
    leader: { value: { title: "代表", name: "架空の代表" }, ...ref },
    memberListSourceIds: ["src-a"],
  };
  const report = (url: string) => ({
    id: "fin-m1-2025",
    personId: "m1",
    year: 2025,
    organizations: [
      {
        id: "org-1",
        name: "架空の会",
        kind: "fund-management",
        pdf: { url, retrievedAt: "2026-12-01" },
        statedTotals: { income: { value: 0, ...ref }, expenditure: { value: 0, ...ref } },
      },
    ],
    income: [],
    expenditure: [],
    transfers: [],
    reconciliation: { status: "unchecked", checkedAt: null },
  });

  it("ホスト名の形は絞らない（IP アドレス・末尾にドットのある名前・国際化ドメイン）", () => {
    for (const url of ["https://192.0.2.1/a", "https://example.com./a", "https://example.東京/"]) {
      expect(Source.safeParse({ ...source, url }).success).toBe(true);
    }
  });

  it("書いてあるとおりの文字で確かめる（大文字のスキーム、前後や途中の空白は落とす）", () => {
    for (const url of [
      "HTTPS://example.com/",
      " https://example.com/",
      "https://example.com/ ",
      "https://example.com/a b",
      "https://:80",
    ]) {
      expect(Source.safeParse({ ...source, url }).success).toBe(false);
    }
    const r = Source.safeParse({ ...source, url: "HTTPS://example.com/" });
    expect(r.error?.issues[0]?.message).toContain("小文字の http:// か https://");
  });

  it("公開する JSON Schema の pattern は、zod と同じ結果になる", () => {
    const url = z.toJSONSchema(Source).properties?.url as unknown as Record<string, unknown>;
    expect(url).toMatchObject({ type: "string", format: "uri" });
    const pattern = new RegExp(String(url.pattern));
    for (const u of [
      ...BAD,
      "https://example.com/",
      "http://192.0.2.1/a",
      "https://example.東京/",
      "HTTPS://example.com/",
      " https://example.com/",
      "https://example.com/ ",
      "https://example.com/a b",
    ]) {
      expect(pattern.test(u), u).toBe(Source.safeParse({ ...source, url: u }).success);
    }
  });

  it("http・https は受け付ける", () => {
    for (const url of ["https://example.com/a?b=1#c", "http://example.com/"]) {
      expect(Source.safeParse({ ...source, url }).success).toBe(true);
      expect(CuratedSource.safeParse({ ...curated, url }).success).toBe(true);
      expect(Party.safeParse({ ...party, officialUrl: { value: url, ...ref } }).success).toBe(true);
      expect(FinanceReport.safeParse(report(url)).success).toBe(true);
    }
  });

  it.each(BAD)("%s は落とす", (url) => {
    expect(Source.safeParse({ ...source, url }).success).toBe(false);
    expect(CuratedSource.safeParse({ ...curated, url }).success).toBe(false);
    expect(Party.safeParse({ ...party, officialUrl: { value: url, ...ref } }).success).toBe(false);
    expect(FinanceReport.safeParse(report(url)).success).toBe(false);
  });
});

describe("Person", () => {
  it("正しい人物を受け付ける（欠損は value=null で表す）", () => {
    expect(Person.safeParse(person).success).toBe(true);
  });

  it("slug が id で始まらなければ落とす", () => {
    expect(Person.safeParse({ ...person, slug: "m2-kakuu" }).success).toBe(false);
  });

  it("ID に先頭ゼロを付けない", () => {
    expect(Person.safeParse({ ...person, id: "m01", slug: "m01-kakuu" }).success).toBe(false);
  });

  it("未知のフィールド（タイプミス）を落とす", () => {
    expect(Person.safeParse({ ...person, nickname: "x" }).success).toBe(false);
  });

  it("出典のない値を落とす", () => {
    expect(Person.safeParse({ ...person, name: { value: "x" } }).success).toBe(false);
  });

  it("ふりがなに漢字を含めると落とす", () => {
    const bad = { ...person, nameKana: { value: "架空", ...ref } };
    expect(Person.safeParse(bad).success).toBe(false);
  });

  it("生年と元官僚は「準備中」にできる。準備中なら値は空（#162）", () => {
    const pending = { value: null, ...ref, pending: true };
    expect(Person.safeParse({ ...person, birthDate: pending, exBureaucrat: pending }).success).toBe(
      true,
    );
    // 値があるのに準備中
    const withValue = { ...person, birthDate: { value: "1960-01-01", ...ref, pending: true } };
    expect(Person.safeParse(withValue).success).toBe(false);
    // 印は true だけ（false で「準備中ではない」とは書かない）
    const no = { ...person, birthDate: { value: null, ...ref, pending: false } };
    expect(Person.safeParse(no).success).toBe(false);
    // ほかの項目には付けられない
    expect(Person.safeParse({ ...person, gender: pending }).success).toBe(false);
  });
});

describe("Hereditary", () => {
  it("親等は3親等まで", () => {
    const r = Hereditary.safeParse({
      hasRelative: true,
      relatives: [{ relation: "曾祖父", degree: 3, name: "x", offices: ["衆議院議員"] }],
    });
    expect(r.success).toBe(true);
    const r4 = Hereditary.safeParse({
      hasRelative: true,
      relatives: [{ relation: "x", degree: 4, name: "x", offices: ["衆議院議員"] }],
    });
    expect(r4.success).toBe(false);
  });

  it("hasRelative と relatives の矛盾を落とす", () => {
    expect(Hereditary.safeParse({ hasRelative: true, relatives: [] }).success).toBe(false);
  });
});

describe("SelfReportedTag", () => {
  it("# 付きで保存しない", () => {
    const tag = {
      text: "#地元出身",
      reportedAt: "2026-11-01",
      reporter: { office: "架空の議員 No.1 事務所" },
      verification: { method: "email", verifiedAt: "2026-11-02" },
    };
    expect(SelfReportedTag.safeParse(tag).success).toBe(false);
    expect(SelfReportedTag.safeParse({ ...tag, text: "地元出身" }).success).toBe(true);
  });
});

describe("Chamber", () => {
  const base = {
    id: "kokkai-shugiin",
    assemblyId: "kokkai",
    slug: "shugiin",
    name: "衆議院",
    shortName: "衆院",
    termYears: 4,
  };

  it("定数の内訳の合計が total と一致する", () => {
    const ok = Chamber.safeParse({
      ...base,
      seatCounts: [
        {
          value: {
            from: "2017-07-16",
            to: null,
            total: 465,
            breakdown: [
              { kind: "single-member", count: 289 },
              { kind: "pr-block", count: 176 },
            ],
          },
          ...ref,
        },
      ],
    });
    expect(ok.success).toBe(true);
  });

  it("内訳の合計が合わなければ落とす", () => {
    const bad = Chamber.safeParse({
      ...base,
      seatCounts: [
        {
          value: {
            from: "2017-07-16",
            to: null,
            total: 465,
            breakdown: [{ kind: "single-member", count: 289 }],
          },
          ...ref,
        },
      ],
    });
    expect(bad.success).toBe(false);
  });
});

describe("Lens", () => {
  it("未知の判定方法を落とす", () => {
    const lens = {
      id: "lens-x",
      slug: "x",
      chamberIds: ["kokkai-shugiin"],
      predicate: "good-politician",
      label: "x",
      definition: "x",
      order: 1,
    };
    expect(Lens.safeParse(lens).success).toBe(false);
  });
});

describe("政治資金：個人寄附者名を保存できない", () => {
  it("個人の相手方に name を付けると落とす", () => {
    expect(Counterparty.safeParse({ kind: "individual", name: "山田太郎" }).success).toBe(false);
    expect(Counterparty.safeParse({ kind: "individual" }).success).toBe(true);
  });

  it("明細でも同じ", () => {
    const item = {
      orgId: "org-1",
      category: "個人からの寄附",
      amount: { value: 100000, sourceId: "src-sample-finance", locator: "p.3" },
      counterparty: { kind: "individual", name: "山田太郎" },
    };
    expect(FinanceItem.safeParse(item).success).toBe(false);
  });

  it("企業・団体名は保存できる", () => {
    expect(Counterparty.safeParse({ kind: "organization", name: "A株式会社" }).success).toBe(true);
  });
});
