import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Change, ChangeSource } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { absoluteLinks, atomXml, xmlText } from "../src/lib/atom.ts";
import {
  type ChangeLinks,
  changeDays,
  monthLabel,
  monthsOf,
  personChanges,
} from "../src/lib/changes.ts";
import { CorrectionFrontmatter, shownCorrections } from "../src/lib/corrections.ts";

const links: ChangeLinks = {
  personName: (id) => `議員${id.slice(1)}`,
  personHref: (id) => `/members/${id}/`,
  chamberName: (id) => (id === "kokkai-shugiin" ? "衆議院" : "参議院"),
  committeeHref: (id) => (id === "gone" ? null : `/committees/${id}/`),
  factionHref: (id) => `/factions/${id}/`,
  partyHref: (id) => (id === "gone" ? null : `/parties/${id}/`),
};
const src = (title: string, retrievedAt = "2026-12-16"): ChangeSource => ({
  url: "https://example.com/meibo",
  title,
  publisher: "参議院ホームページ",
  retrievedAt,
  licenseId: "sangiin",
});
const role = (
  date: string,
  personId: string,
  from: string | null,
  to: string | null,
  committee = { id: "somu", name: "総務委員会" },
): Change => ({
  kind: "role",
  date,
  source: src(`委員名簿（${committee.name}）`, date),
  chamberId: "kokkai-sangiin",
  personId,
  roleKind: "committee",
  committee,
  from,
  to,
});

describe("最近の変更を、日付と委員会でまとめる（決定事項36）", () => {
  it("新しい日から、委員会ごとに1つにまとめ、ふつうの委員には役を書かない", () => {
    const days = changeDays(
      [
        role("2026-12-12", "m1", null, "委員"),
        role("2026-12-16", "m2", null, "委員"),
        role("2026-12-16", "m3", null, "理事"),
        role("2026-12-16", "m4", "委員", null),
        role("2026-12-16", "m5", "理事", "委員長"),
        role("2026-12-16", "m6", null, "委員", { id: "gone", name: "なくなった委員会" }),
      ],
      links,
    );
    expect(days.map((d) => [d.date, d.count])).toEqual([
      ["2026-12-16", 5],
      ["2026-12-12", 1],
    ]);
    const [somu, gone] = days[0]?.groups ?? [];
    expect(somu).toMatchObject({ heading: "参議院 総務委員会", href: "/committees/somu/" });
    expect(
      somu?.lines.map((l) => [l.label, l.items.map((x) => `${x.name}${x.detail ?? ""}`)]),
    ).toEqual([
      ["加わった", ["議員2", "議員3理事"]],
      ["外れた", ["議員4"]],
      ["役が変わった", ["議員5理事 → 委員長"]],
    ]);
    // 同じ資料は1回だけ書く
    expect(somu?.sources).toHaveLength(1);
    // いまのデータにない委員会は、名前だけ出す
    expect(gone).toMatchObject({ heading: "参議院 なくなった委員会", href: null });
  });

  it("議員一覧・会派・院と内閣の役職・委員会の新設の書き方", () => {
    const at = { date: "2026-12-16", source: src("資料") };
    const org = (id: string, name: string) => ({ id, name });
    const groups = changeDays(
      [
        { kind: "member", ...at, chamberId: "kokkai-shugiin", personId: "m1", change: "joined" },
        { kind: "member", ...at, chamberId: "kokkai-shugiin", personId: "m2", change: "left" },
        {
          kind: "org",
          ...at,
          chamberId: "kokkai-shugiin",
          orgKind: "committee",
          org: org("x", "新しい委員会"),
          change: "added",
        },
        {
          kind: "faction",
          ...at,
          chamberId: "kokkai-shugiin",
          personId: "m3",
          from: org("a", "甲党"),
          to: org("b", "乙党"),
        },
        {
          kind: "role",
          ...at,
          chamberId: "kokkai-shugiin",
          personId: "m4",
          roleKind: "chamber",
          committee: null,
          from: null,
          to: "議長",
        },
        {
          kind: "role",
          ...at,
          chamberId: null,
          personId: "m5",
          roleKind: "cabinet",
          committee: null,
          from: "国務大臣",
          to: null,
        },
      ],
      links,
    )[0]?.groups;
    expect(
      groups?.map((g) => [
        g.heading,
        g.lines
          .map((l) => `${l.label}：${l.items.map((x) => x.name + (x.detail ?? "")).join()}`)
          .join("／"),
      ]),
    ).toEqual([
      ["衆議院の議員一覧", "新しく載った：議員1／載らなくなった：議員2"],
      ["衆議院の委員会", "新しくできた：新しい委員会"],
      ["衆議院の会派の異動", "甲党 → 乙党：議員3"],
      ["衆議院の議長・副議長", "新しく載った：議員4議長"],
      ["内閣の役職", "名簿に載らなくなった：議員5国務大臣"],
    ]);
  });

  it("議員のページには、その人の変更を新しい順に1行ずつ出す", () => {
    const rows = personChanges(
      [
        role("2026-12-12", "m1", null, "委員"),
        role("2026-12-13", "m1", "委員", "理事"),
        role("2026-12-16", "m1", "理事", null),
      ],
      links,
    );
    expect(rows.map((r) => [r.date, r.subject?.name, r.text])).toEqual([
      ["2026-12-16", "総務委員会", "理事から外れた"],
      ["2026-12-13", "総務委員会", "委員 → 理事"],
      ["2026-12-12", "総務委員会", "委員に加わった"],
    ]);
  });

  it("政党の変更は、一覧に載っているかどうかだけを書き、入党・離党・就任・退任とは書かない（決定事項45）", () => {
    const at = { date: "2026-12-21", source: src("資料") };
    const ko = { id: "ko", name: "甲党" };
    const gone = { id: "gone", name: "なくなった党" };
    const leader = {
      kind: "party-leader" as const,
      ...at,
      name: "表記のままの氏名",
      party: ko,
    };
    const changes: Change[] = [
      { kind: "party", ...at, personId: "m1", party: ko, change: "listed" },
      { kind: "party", ...at, personId: "m2", party: ko, change: "delisted" },
      { ...leader, personId: "m3", from: null, to: "代表" },
      { ...leader, personId: null, from: "代表", to: null },
      { ...leader, personId: "m4", party: gone, from: "代表", to: "共同代表" },
    ];
    const groups = changeDays(changes, links)[0]?.groups ?? [];
    expect(
      groups.map((g) => [
        g.heading,
        g.href,
        g.lines
          .map(
            (l) =>
              `${l.label}：${l.items.map((x) => `${x.name}[${x.href ?? ""}]${x.detail ?? ""}`).join()}`,
          )
          .join("／"),
      ]),
    ).toEqual([
      [
        "甲党の所属国会議員の一覧",
        "/parties/ko/",
        "新しく載った：議員1[/members/m1/]／載らなくなった：議員2[/members/m2/]",
      ],
      [
        "甲党の代表者",
        "/parties/ko/",
        "新しく載った：議員3[/members/m3/]代表／載らなくなった：表記のままの氏名[]代表",
      ],
      ["なくなった党の代表者", null, "肩書きが変わった：議員4[/members/m4/]代表 → 共同代表"],
    ]);
    const rows = personChanges(changes, links).map((r) => `${r.subject?.name}：${r.text}`);
    expect(rows).toEqual([
      "なくなった党：代表者の肩書き 代表 → 共同代表",
      "甲党：代表者（代表）として載らなくなった",
      "甲党：代表者（代表）として新しく載った",
      "甲党：所属国会議員の一覧に載らなくなった",
      "甲党：所属国会議員の一覧に新しく載った",
    ]);
    expect(JSON.stringify([groups, rows])).not.toMatch(/入党|離党|就任|退任|辞任/);
  });

  it("院の解散は、院ごとに1件だけ書き、議員のページには出さない（決定事項47⑥）", () => {
    const kaiki: ChangeSource = {
      url: "https://example.com/kaiki",
      title: "国会会期一覧",
      publisher: "衆議院",
      retrievedAt: "2026-12-17",
      licenseId: "shugiin",
    };
    const changes: Change[] = [
      {
        kind: "dissolution",
        date: "2026-12-17",
        source: kaiki,
        chamberId: "kokkai-shugiin",
        dissolvedOn: "2026-12-16",
      },
      {
        kind: "member",
        date: "2026-12-17",
        source: src("議員一覧", "2026-12-17"),
        chamberId: "kokkai-sangiin",
        personId: "m1",
        change: "joined",
      },
    ];
    const [day] = changeDays(changes, links);
    expect(day?.count).toBe(2);
    expect(day?.groups[0]).toEqual({
      heading: "衆議院が解散した",
      href: null,
      lines: [{ label: "解散の日", items: [{ name: "2026年12月16日", href: null, detail: null }] }],
      sources: [kaiki],
    });
    // 議員のページには、その人の変更だけ（解散は出さない）
    expect(personChanges(changes, links).map((r) => r.text)).toEqual([
      "参議院の議員一覧に新しく載った",
    ]);
  });

  it("総選挙のあとの切り替えは1件だけ書き、議員のページには出さない（決定事項47）", () => {
    const changes: Change[] = [
      {
        kind: "general-election",
        date: "2026-12-17",
        source: src("議員一覧", "2026-12-17"),
        chamberId: "kokkai-shugiin",
        electionId: "election-shugiin-52",
        electionName: "第52回衆議院議員総選挙",
      },
    ];
    const [day] = changeDays(changes, links);
    expect(day?.count).toBe(1);
    expect(day?.groups[0]).toMatchObject({
      heading: "衆議院の議員を、総選挙のあとの議員に切り替えた",
      lines: [
        { label: "総選挙", items: [{ name: "第52回衆議院議員総選挙", href: null, detail: null }] },
      ],
    });
    expect(personChanges(changes, links)).toEqual([]);
  });

  it("月の一覧と書き方", () => {
    expect(monthsOf(["2026-12-16", "2027-01-03", "2026-12-12"])).toEqual(["2027-01", "2026-12"]);
    expect(monthLabel("2027-01")).toBe("2027年1月");
  });
});

describe("議会レンズの訂正（docs/corrections/）", () => {
  const entry = (id: string, date: string, waitsForData = false) => ({
    id,
    data: { date, waitsForData },
  });

  it("新しい順に並べ、架空の訂正はサンプルのサイトだけに出す", () => {
    const entries = [
      entry("2026-12-09-a", "2026-12-09"),
      entry("sample-2026-11-16-x", "2026-11-16"),
      entry("2026-12-16-c", "2026-12-16"),
      entry("2026-12-16-b", "2026-12-16"),
    ];
    expect(shownCorrections(entries, false, "2026-12-16").map((e) => e.id)).toEqual([
      "2026-12-16-b",
      "2026-12-16-c",
      "2026-12-09-a",
    ]);
    expect(shownCorrections(entries, true, "2026-12-01").map((e) => e.id)).toEqual([
      "sample-2026-11-16-x",
    ]);
  });

  it("ファイル名の日付と中の日付が違えば止める", () => {
    expect(() =>
      shownCorrections([entry("2026-12-09-a", "2026-12-10")], false, "2026-12-16"),
    ).toThrow("日付");
  });

  it("データの直しの訂正は、データの基準日がその日付になるまで出さない（直る前に「直しました」と出さない）", () => {
    const entries = [
      entry("2026-12-21-a", "2026-12-21", true),
      entry("2026-12-21-b", "2026-12-21"),
    ];
    const ids = (refDate: string) => shownCorrections(entries, false, refDate).map((e) => e.id);
    expect(ids("2026-12-20")).toEqual(["2026-12-21-b"]);
    expect(ids("2026-12-21")).toEqual(["2026-12-21-a", "2026-12-21-b"]);
  });

  it("形式：サイトの外の URL や、知らない項目は書けない", () => {
    const ok = {
      date: "2026-12-09",
      title: "直しました",
      pullRequest: 1,
      waitsForData: false,
      pages: [],
    };
    expect(CorrectionFrontmatter.safeParse(ok).success).toBe(true);
    const page = (href: string) => ({ ...ok, pages: [{ label: "x", href }] });
    expect(CorrectionFrontmatter.safeParse(page("/area/")).success).toBe(true);
    for (const href of ["https://example.com/", "//example.com/", "area/", "/area"])
      expect(CorrectionFrontmatter.safeParse(page(href)).success, href).toBe(false);
    expect(CorrectionFrontmatter.safeParse({ ...ok, blame: "x" }).success).toBe(false);
  });

  it("どの訂正の文にも、ファイル名と同じ日付がある", () => {
    const dir = resolve(import.meta.dirname, "../../../docs/corrections");
    for (const f of readdirSync(dir)) {
      const date = /^date: "(\d{4}-\d{2}-\d{2})"$/m.exec(readFileSync(join(dir, f), "utf8"))?.[1];
      expect(f.replace(/^sample-/, "").startsWith(`${date}-`), f).toBe(true);
    }
  });
});

describe("Atom フィード", () => {
  const feed = (entries: Parameters<typeof atomXml>[0]["entries"]) =>
    atomXml({
      id: "tag:example.com,2026:changes",
      title: "変更",
      subtitle: "説明",
      url: "https://example.com/changes/",
      selfUrl: "https://example.com/changes/feed.xml",
      author: "架空",
      fallbackDate: "2026-12-08",
      entries,
    });
  const entry = (over = {}) => ({
    id: "tag:example.com,2026:changes:2026-12-16",
    title: "A & B <3",
    url: "https://example.com/changes/2026-12/#d-2026-12-16",
    date: "2026-12-16",
    html: '<p>「<a href="/x/">甲</a>」</p>',
    category: "公式の資料の変更",
    ...over,
  });

  it("記号を置き換え、使えない制御文字を除く", () => {
    expect(xmlText('a<b>&"c"\u0007')).toBe("a&lt;b&gt;&amp;&quot;c&quot;");
    const xml = feed([entry()]);
    expect(xml).toContain("<title>A &amp; B &lt;3</title>");
    expect(xml).toContain("&lt;p&gt;「&lt;a href=&quot;/x/&quot;&gt;甲&lt;/a&gt;」&lt;/p&gt;");
  });

  it("更新日は、いちばん新しい項目の日（日本時間）。項目がなければ決めた日", () => {
    const at = (xml: string) => /<subtitle>[\s\S]*?<updated>([^<]+)<\/updated>/.exec(xml)?.[1];
    expect(at(feed([entry({ date: "2026-12-12" }), entry()]))).toBe("2026-12-16T00:00:00+09:00");
    expect(at(feed([]))).toBe("2026-12-08T00:00:00+09:00");
    expect(feed([])).not.toContain("<entry>");
  });

  it("本文のサイトの中のパスだけを、完全な URL にする", () => {
    expect(
      absoluteLinks(
        '<a href="/x/">a</a><a href="https://y.example/">b</a><a href="//z/">c</a>',
        "https://example.com/",
      ),
    ).toBe(
      '<a href="https://example.com/x/">a</a><a href="https://y.example/">b</a><a href="//z/">c</a>',
    );
  });
});
