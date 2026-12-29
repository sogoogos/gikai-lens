import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { District, Election, Membership, Role } from "@gikai-lens/schema";
import { Membership as MembershipSchema, Person as PersonSchema } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  pendingProfileChanges,
  previousElectedTerms,
  profileDue,
  readPendingNightly,
} from "../src/build/shugiin-members.ts";
import { firstConfirmed } from "../src/normalize/former-members.ts";
import { keepUnchangedSources } from "../src/normalize/kokkai-dataset.ts";
import {
  allTerms,
  buildShugiinMembers,
  type Fetched,
  factionMatches,
  matchPerson,
  profileDigest,
  type ShugiinMembersInput,
  switchElectionOf,
} from "../src/normalize/shugiin-members.ts";
import {
  birthFromCareer,
  disallowedByRobots,
  type FactionCountsPage,
  kanjiNumber,
  type ListedDistrict,
  type MemberListPage,
  memberListUrl,
  ministriesFromCareer,
  type ProfileFacts,
  parseDistrictCell,
  parseElectedTerms,
  parseFactionCounts,
  parseMemberList,
  parseProfile,
  parseTimesCell,
  warekiDate,
  westernYear,
} from "../src/sources/shugiin.ts";
import { tempDir } from "./temp-dir.ts";

// 衆議院の議員一覧と同じ作りの架空のページ（人名・会派名は架空）
const row = (
  n: string,
  name: string,
  kana: string,
  faction: string,
  district: string,
  times: string,
) => `
<TR VALIGN = top><TD class="sh1td5"><TT class="sh1tt1"><a
href='../../../../itdb_giinprof.nsf/html/profile/${n}.html'>${name}君</a>
</TT></TD>
<TD class="sh1td6"><TT class="sh1tt1">${kana.replace(" ", "\n　")}
</TT></TD>
<TD class="sh1td7"><TT class="sh1tt1"><CENTER>${faction}
</CENTER></TT></TD>
<TD class="sh1td5"><TT class="sh1tt1">${district}
</TT></TD>
<TD class="sh1td8"><TT class="sh1tt1"><CENTER>${times}
</CENTER></TT></TD>
</TR>`;

const listPage = (rows: string) => `<HTML><BODY>
<TABLE BORDER = 0 WIDTH = "85%"><TR><TD ALIGN = "right">令和8年9月28日現在
</TD></TR></TABLE>
<TABLE BORDER=0><TR><TD NOWRAP BGCOLOR="#333333">
<TABLE BORDER=0 CELLPADDING=1 CELLSPACING=1 WIDTH="100%">
<TR  VALIGN = top>
<TD class="sh1td1"><TT class="sh1tt1"><center><B>氏名</B></center></TT></TD>
<TD class="sh1td2"><TT class="sh1tt1"><center><B>ふりがな</B></center></TT></TD>
<TD class="sh1td3"><TT class="sh1tt1"><center><B>会派</B></center></TT></TD>
<TD class="sh1td1"><TT class="sh1tt1"><center><B>選挙区</B></center></TT></TD>
<TD class="sh1td4"><TT class="sh1tt1"><center><B>当選回数</B></center></TT></TD>
</CENTER></TT></TD>
</TR>${rows}
</TABLE></TD></TR></TABLE></BODY></HTML>`;

const profilePage = (
  heading: string,
  line: string,
  body: string,
  asOf = "（令和8年4月現在）",
) => `<html><body>
<div id="wrapper"><div id="contents">
        <h2 id="TopContents">${heading}</h2>
        <br>
        ${line}<br>
        <br>
        <br>
        ${body}
        <br>
        <br>
        ${asOf}
      </div>
      <div id="photo"><img src="001.jpg" alt=""></div></div></body></html>`;

const factionPage = (
  rows: [string, string, string][],
  vacancy: string,
  total: string,
) => `<html><body>
<div>会派名をクリックすると会派別議員一覧がご覧いただけます。<br>
各会派の所属議員数の（　）内は女性議員で、内数です。</div>
<table>
<caption>令和8年9月28日現在</caption>
<tr><th class="kaiha">会派名</th><th>会派略称</th><th>所属議員数</th></tr>
${rows.map(([n, s, c]) => `<TR><TD class="kaiha"><a href =../syu/011kaiha.htm>${n}</a></TD><TD>${s}</TD><TD>${c}</TD></TR>`).join("\n")}
<TR><TD NOWRAP colspan = 2 class="kaiha">欠員</TD><TD>${vacancy}</TD></TR>
<tr><TD NOWRAP colspan = 2 class="kaiha">計</TD><TD>${total}</TD></tr>
</TABLE></body></html>`;

describe("和暦と漢数字", () => {
  it("漢数字を数にする", () => {
    expect(kanjiNumber("二十九")).toBe(29);
    expect(kanjiNumber("十四")).toBe(14);
    expect(kanjiNumber("十")).toBe(10);
    expect(kanjiNumber("元")).toBe(1);
    expect(kanjiNumber("百二")).toBe(102);
    expect(() => kanjiNumber("2")).toThrow();
  });
  it("和暦を西暦にする", () => {
    expect(westernYear("昭和", 29)).toBe(1954);
    expect(westernYear("平成", 1)).toBe(1989);
    expect(westernYear("令和", 8)).toBe(2026);
    expect(warekiDate("令和8年9月28日")).toBe("2026-09-28");
    expect(warekiDate("令和８年１０月１日")).toBe("2026-10-01");
    expect(warekiDate("平成元年1月8日")).toBe("1989-01-08");
    expect(() => warekiDate("2026年9月28日")).toThrow();
  });
});

describe("衆議院の議員一覧", () => {
  it("選挙区と当選回数の欄を読む", () => {
    expect(parseDistrictCell("甲山12\n")).toEqual({
      kind: "single-member",
      pref: "甲山",
      number: 12,
    });
    expect(parseDistrictCell("（比）北関東")).toEqual({ kind: "pr-block", block: "北関東" });
    expect(() => parseDistrictCell("比例")).toThrow();
    expect(parseTimesCell("14　　 　")).toEqual({ times: 14, councillor: null });
    expect(parseTimesCell("1（参2）")).toEqual({ times: 1, councillor: 2 });
    expect(() => parseTimesCell("一")).toThrow();
  });

  it("行を読み、氏名の「君」と空白を整え、プロフィールの URL を絶対にする", () => {
    const html = listPage(
      row("001", "架空　　一郎", "かくう いちろう", "甲", "甲山1", "3　　 　") +
        row("002", "見本　花子", "みほん はなこ", "乙", "（比）近畿", "1（参2）"),
    );
    const p = parseMemberList(html, memberListUrl(1));
    expect(p.asOf).toBe("2026-09-28");
    expect(p.members).toEqual([
      {
        name: "架空 一郎",
        nameKana: "かくう いちろう",
        factionShort: "甲",
        district: { kind: "single-member", pref: "甲山", number: 1 },
        timesElected: 3,
        councillorTimesElected: null,
        profileUrl: "https://www.shugiin.go.jp/internet/itdb_giinprof.nsf/html/profile/001.html",
      },
      expect.objectContaining({ name: "見本 花子", councillorTimesElected: 2 }),
    ]);
  });

  it("個別のページへのリンクがない行も読む（総選挙のあと）。見出しの行は読まない", () => {
    const noLink = row("003", "新人　太郎", "しんじん たろう", "甲", "（比）東北", "1").replace(
      /<a\s+href='[^']*'>([^<]*)<\/a>/,
      "$1",
    );
    const p = parseMemberList(
      listPage(row("001", "架空　一郎", "かくう いちろう", "甲", "甲山1", "3") + noLink),
      memberListUrl(1),
    );
    expect(p.members.map((m) => [m.name, m.profileUrl])).toEqual([
      ["架空 一郎", "https://www.shugiin.go.jp/internet/itdb_giinprof.nsf/html/profile/001.html"],
      ["新人 太郎", null],
    ]);
  });

  it("作りが違うページでは止まる", () => {
    expect(() => parseMemberList("<html></html>", memberListUrl(1))).toThrow("現在");
    expect(() =>
      parseMemberList(
        listPage(row("001", "架空 一郎", "かくう いちろう", "甲", "甲山1", "3")).replace(
          "君</a>",
          "</a>",
        ),
        memberListUrl(1),
      ),
    ).toThrow("君");
    expect(() => memberListUrl(11)).toThrow();
  });
});

describe("衆議院の議員プロフィール", () => {
  it("事実だけを読み、経歴の文章は返さない", () => {
    const f = parseProfile(
      profilePage(
        "架空　一郎（かくう　いちろう）",
        "小選挙区（甲山県第一区）選出、甲党・無所属の会",
        "昭和二十九年六月甲山県甲市に生まれる、架空大学卒業○甲党政務調査会長○当選三回（49 50 51）",
      ),
      "x",
    );
    expect(f).toEqual({
      name: "架空 一郎",
      nameKana: "かくう いちろう",
      headingTitle: null,
      electedFrom: "小選挙区（甲山県第一区）",
      factionName: "甲党・無所属の会",
      birth: { date: "1954-06", wording: "born" },
      ministries: [],
      electedTerms: [
        { term: 49, via: "general" },
        { term: 50, via: "general" },
        { term: 51, via: "general" },
      ],
      timesElected: 3,
      asOf: "2026-04",
    });
    expect(JSON.stringify(f)).not.toContain("架空大学");
  });

  it("書かれていない項目は null", () => {
    const f = parseProfile(
      profilePage("見本　花子（みほん　はなこ）", "比例代表（近畿）選出、乙党", "架空大学卒業", ""),
      "x",
    );
    expect(f.birth).toBeNull();
    expect(f.electedTerms).toBeNull();
    expect(f.timesElected).toBeNull();
    expect(f.asOf).toBeNull();
    // 経歴の文章はあるが、府省庁での勤務は書かれていない
    expect(f.ministries).toEqual([]);
  });

  it("経歴の文章がないページは、府省庁での勤務を null にする（記載がないのではなく、確かめられない）", () => {
    const line = "比例代表（近畿）選出、乙党";
    // 選出・会派の行と「現在」の行だけ。選出・会派の行を経歴として読まない
    const noCareer = parseProfile(profilePage("見本　花子（みほん　はなこ）", line, ""), "x");
    expect(noCareer.ministries).toBeNull();
    expect(noCareer.asOf).toBe("2026-04");
    // 選出・会派の行だけ
    expect(
      parseProfile(profilePage("見本　花子（みほん　はなこ）", line, "", ""), "x").ministries,
    ).toBeNull();
    // 経歴に府省庁の名前があれば、これまでどおり読む
    expect(
      parseProfile(
        profilePage("見本　花子（みほん　はなこ）", line, "架空大学卒業、大蔵省入省"),
        "x",
      ).ministries,
    ).toEqual(["大蔵省"]);
  });

  it("作りが違うページでは止まる", () => {
    expect(() => parseProfile("<html></html>", "x")).toThrow("本文");
    expect(() =>
      parseProfile(profilePage("架空　一郎（かくう　いちろう）", "甲党", "本文"), "x"),
    ).toThrow("選出");
  });
});

describe("衆議院の会派別の議員数", () => {
  it("会派ごとの人数と女性の人数を読み、計と突き合わせる", () => {
    const p = parseFactionCounts(
      factionPage(
        [
          ["甲党・無所属の会", "甲", "3（1）"],
          ["乙党", "乙", "1（0）"],
          ["無所属", "", "1（1）"],
        ],
        "1",
        "6（2）",
      ),
    );
    expect(p.asOf).toBe("2026-09-28");
    expect(p.factions).toEqual([
      { name: "甲党・無所属の会", shortName: "甲", members: 3, women: 1 },
      { name: "乙党", shortName: "乙", members: 1, women: 0 },
      { name: "無所属", shortName: "", members: 1, women: 1 },
    ]);
    expect(p).toMatchObject({ vacancies: 1, total: 6, totalWomen: 2 });
  });
  it("計と合わなければ止まる", () => {
    expect(() =>
      parseFactionCounts(factionPage([["甲党", "甲", "3（1）"]], "0", "4（1）")),
    ).toThrow("合いません");
  });
});

describe("robots.txt", () => {
  it("User-agent: * の Disallow だけを見る", () => {
    const robots = "User-agent: other\nDisallow: /\n\nUser-agent: *\nDisallow: /private/\n";
    expect(disallowedByRobots(robots, "/private/a.html")).toBe(true);
    expect(disallowedByRobots(robots, "/internet/a.html")).toBe(false);
    expect(disallowedByRobots("User-agent: *\nDisallow:\n", "/a")).toBe(false);
  });
});

// ---- 組み立て ----
const RAW = { path: "data/raw/x", sha256: "0".repeat(64) };
const fetched = <T>(url: string, parsed: T): Fetched<T> => ({
  url,
  parsed,
  raw: RAW,
  retrievedOn: "2026-12-07",
});
const district = (
  id: string,
  kind: District["kind"],
  name: string,
  prefCodes: string[],
  number: number | null,
): District => ({
  id,
  chamberId: "kokkai-shugiin",
  slug: id,
  kind,
  name,
  prefCodes,
  number,
  parentId: null,
  seats: { value: 1, sourceId: "src-x" },
  municipalities: { value: [], sourceId: "src-x" },
  validFrom: "2022-12-28",
  validTo: null,
});
const ELECTION: Election = {
  id: "election-shugiin-51",
  chamberId: "kokkai-shugiin",
  slug: "51",
  name: "第51回衆議院議員総選挙",
  date: "2026-02-08",
  kind: "general",
  sourceId: "src-x",
};
const profileOf = (o: Partial<ProfileFacts>): ProfileFacts => ({
  name: "架空 一郎",
  nameKana: "かくう いちろう",
  headingTitle: null,
  electedFrom: "小選挙区（青森県第一区）",
  factionName: "甲党・無所属の会",
  birth: { date: "1960-01", wording: "born" },
  ministries: [],
  electedTerms: [
    { term: 50, via: "general" },
    { term: 51, via: "general" },
  ],
  timesElected: 2,
  asOf: "2026-04",
  ...o,
});
/** 「当選した回」を入れる前（決定事項39より前）の、肩書のない議員の中身のハッシュ */
const digestBefore39 = (f: ProfileFacts) =>
  createHash("sha256")
    .update(
      JSON.stringify({
        birth: f.birth?.date ?? null,
        lastTerm: f.electedTerms?.at(-1) ?? null,
        ministries: f.ministries,
      }),
    )
    .digest("hex");
const P1 = "https://www.shugiin.go.jp/internet/itdb_giinprof.nsf/html/profile/001.html";
const P2 = "https://www.shugiin.go.jp/internet/itdb_giinprof.nsf/html/profile/002.html";

function input(over: Partial<ShugiinMembersInput> = {}): ShugiinMembersInput {
  const list: MemberListPage = {
    asOf: "2026-09-28",
    members: [
      {
        name: "架空 一郎",
        nameKana: "かくう いちろう",
        factionShort: "甲",
        district: { kind: "single-member", pref: "青森", number: 1 },
        timesElected: 2,
        councillorTimesElected: null,
        profileUrl: P1,
      },
      {
        name: "見本 花子",
        nameKana: "みほん はなこ",
        factionShort: "乙",
        district: { kind: "pr-block", block: "東北" },
        timesElected: 1,
        councillorTimesElected: 2,
        profileUrl: P2,
      },
    ],
  };
  const fc: FactionCountsPage = {
    asOf: "2026-09-28",
    factions: [
      { name: "甲党・無所属の会", shortName: "甲", members: 1, women: 0 },
      { name: "乙党", shortName: "乙", members: 1, women: 1 },
    ],
    vacancies: 1,
    total: 3,
    totalWomen: 1,
  };
  return {
    lists: [fetched(memberListUrl(1), list)],
    factionCounts: fetched("https://www.shugiin.go.jp/k.htm", fc),
    profiles: new Map([
      [P1, fetched(P1, profileOf({}))],
      [
        P2,
        fetched(
          P2,
          profileOf({
            name: "見本 花子",
            nameKana: "みほん はなこ",
            electedFrom: "比例代表（東北）",
            factionName: "乙党",
            birth: { date: "1970-05", wording: "born" },
            electedTerms: [{ term: 51, via: "general" }],
            timesElected: 1,
          }),
        ),
      ],
    ]),
    districts: [
      district("shugiin-02-1", "single-member", "青森県第1区", ["02"], 1),
      district("shugiin-block-tohoku", "pr-block", "東北ブロック", [], null),
    ],
    elections: [ELECTION],
    prev: { lastPersonNumber: 0, people: [], memberships: [], factions: [] },
    factionSlugs: { "甲党・無所属の会": "ko", 乙党: "otsu" },
    ...over,
  };
}

describe("衆議院の議員と会派を組み立てる", () => {
  it("人・在職・会派・出典を作る。載っていない項目はデータなし", () => {
    const r = buildShugiinMembers(input());
    expect(r.problems).toEqual([]);
    expect(r.people.map((p) => [p.id, p.slug, p.birthDate.value])).toEqual([
      ["m1", "m1-kaku-ichiro", "1960-01"],
      ["m2", "m2-mihon-hanako", "1970-05"],
    ]);
    const p1 = r.people[0];
    expect(p1?.gender.value).toBeNull();
    expect(p1?.hereditary.value).toBeNull();
    expect(p1?.career).toEqual([]);
    expect(p1?.name.sourceId).toBe("src-shugiin-giin-list-1");
    expect(p1?.birthDate.sourceId).toBe("src-shugiin-profile-m1");

    const [m1, m2] = r.memberships;
    expect(m1).toMatchObject({
      id: "ms-m1-shugiin",
      electionId: "election-shugiin-51",
      from: "2026-02-08",
      districtId: { value: "shugiin-02-1" },
      electedVia: { value: "district" },
      timesElected: { value: 2 },
      electedIn: {
        value: [
          { term: 50, via: "general" },
          { term: 51, via: "general" },
        ],
        sourceId: "src-shugiin-profile-m1",
      },
    });
    expect(m1?.affiliations).toEqual([
      expect.objectContaining({
        value: { factionId: "shugiin-ko", from: "2026-09-28", to: null },
      }),
    ]);
    // 政党は書かれていないので省く（無所属の null とは区別する）
    expect(m1?.affiliations[0]?.value).not.toHaveProperty("partyId");
    expect(m2?.districtId.value).toBe("shugiin-block-tohoku");
    expect(m2?.electedVia.value).toBe("pr");
    expect(m2?.timesElected.note).toBe("ほかに参議院議員として2回当選");

    expect(r.factions.map((f) => [f.id, f.colorToken, f.validFrom])).toEqual([
      ["shugiin-ko", "c1", null],
      ["shugiin-otsu", "c2", null],
    ]);
    expect(r.sources.map((s) => s.id)).toEqual([
      "src-shugiin-giin-list-1",
      "src-shugiin-kaiha",
      "src-shugiin-profile-m1",
      "src-shugiin-profile-m2",
    ]);
  });

  it("前回の人の ID・slug・色を引き継ぎ、会派が変わったら前の所属を閉じる", () => {
    const first = buildShugiinMembers(input());
    const prevFactions = first.factions.map((f) =>
      f.id === "shugiin-otsu" ? { ...f, colorToken: "c5" as const } : f,
    );
    const next = input({
      prev: {
        lastPersonNumber: first.lastPersonNumber,
        people: first.people,
        memberships: first.memberships,
        factions: prevFactions,
      },
    });
    const list = next.lists[0];
    const m = list?.parsed.members[0];
    if (!list || !m) throw new Error("fixture");
    list.parsed = {
      asOf: "2026-10-15",
      members: [{ ...m, factionShort: "乙" }, ...list.parsed.members.slice(1)],
    };
    next.factionCounts.parsed = {
      ...next.factionCounts.parsed,
      asOf: "2026-10-15",
      factions: [
        { name: "甲党・無所属の会", shortName: "甲", members: 0, women: 0 },
        { name: "乙党", shortName: "乙", members: 2, women: 1 },
      ],
    };
    const p1 = next.profiles.get(P1);
    if (p1) p1.parsed = { ...p1.parsed, factionName: "乙党" };

    const r = buildShugiinMembers(next);
    expect(r.problems).toEqual([]);
    expect(r.people.map((p) => p.id)).toEqual(["m1", "m2"]);
    expect(r.factions.find((f) => f.id === "shugiin-otsu")?.colorToken).toBe("c5");
    expect(r.memberships[0]?.affiliations.map((a) => a.value)).toEqual([
      { factionId: "shugiin-ko", from: "2026-09-28", to: "2026-10-14" },
      { factionId: "shugiin-otsu", from: "2026-10-15", to: null },
    ]);
    // 一覧の日付が前の版の取得日より前なら、今回の取得日（2026-12-07）で決める
    next.prev.sources = first.sources.map((s) => ({ ...s, retrievedAt: "2026-12-01" }));
    expect(buildShugiinMembers(next).memberships[0]?.affiliations.map((a) => a.value)).toEqual([
      { factionId: "shugiin-ko", from: "2026-09-28", to: "2026-12-06" },
      { factionId: "shugiin-otsu", from: "2026-12-07", to: null },
    ]);
  });

  it("議員プロフィールの会派の欄が前の会派のままなら、議員一覧のほうを使って知らせる（決定事項56）", () => {
    // 新しい会派「丙党」に移った晩。プロフィールの会派の欄は written のまま
    const night = (written: string) => {
      const first = buildShugiinMembers(input());
      const next = input({
        prev: {
          lastPersonNumber: first.lastPersonNumber,
          people: first.people,
          memberships: first.memberships,
          factions: first.factions,
        },
        factionSlugs: { "甲党・無所属の会": "ko", 乙党: "otsu", 丙党: "hei" },
      });
      const list = next.lists[0];
      const m = list?.parsed.members[0];
      const p1 = next.profiles.get(P1);
      if (!list || !m || !p1) throw new Error("fixture");
      list.parsed = {
        asOf: "2026-10-15",
        members: [{ ...m, factionShort: "丙" }, ...list.parsed.members.slice(1)],
      };
      next.factionCounts.parsed = {
        ...next.factionCounts.parsed,
        asOf: "2026-10-15",
        factions: [
          { name: "甲党・無所属の会", shortName: "甲", members: 0, women: 0 },
          { name: "乙党", shortName: "乙", members: 1, women: 1 },
          { name: "丙党", shortName: "丙", members: 1, women: 0 },
        ],
      };
      p1.parsed = { ...p1.parsed, factionName: written };
      return buildShugiinMembers(next);
    };

    const late = night("甲党・無所属の会");
    expect(late.problems).toEqual([]);
    expect(late.notes).toEqual([
      "衆議院の議員プロフィールの会派の欄が、前の会派のままなので、所属は議員一覧のほうを使った：架空 一郎（m1）「甲党・無所属の会」",
    ]);
    expect(late.memberships[0]?.affiliations.map((a) => a.value?.factionId)).toEqual([
      "shugiin-ko",
      "shugiin-hei",
    ]);

    const updated = night("丙党");
    expect(updated.problems).toEqual([]);
    expect(updated.notes).toEqual([]);

    // その議員が所属したことのない会派が書かれていれば、これまでどおり止める
    expect(night("乙党").problems).toEqual([
      "会派が一覧（丙党）とプロフィール（乙党）で違う：架空 一郎（m1）",
    ]);
  });

  it("新しい人の ID は、発番済みの最大の番号の次から付ける（データから消えた人の ID を使い回さない）", () => {
    const first = buildShugiinMembers(input());
    expect(first.lastPersonNumber).toBe(2);
    // m2 がデータから消えたあと（前回のデータに m1 だけ）、同じ一覧を読むと、2人目は新しい人として m3 になる
    const r = buildShugiinMembers(
      input({
        prev: {
          lastPersonNumber: first.lastPersonNumber,
          people: first.people.filter((p) => p.id === "m1"),
          memberships: first.memberships.filter((m) => m.personId === "m1"),
          factions: first.factions,
        },
      }),
    );
    expect(r.people.map((p) => p.id)).toEqual(["m1", "m3"]);
    expect(r.lastPersonNumber).toBe(3);
  });

  it("人数・会派・選挙区・選挙が合わないときは問題として返す", () => {
    const bad = input({ factionSlugs: { "甲党・無所属の会": "ko" }, elections: [] });
    const fc = bad.factionCounts.parsed;
    bad.factionCounts.parsed = { ...fc, vacancies: 0 };
    const p2 = bad.profiles.get(P2);
    if (p2) p2.parsed = { ...p2.parsed, electedFrom: "小選挙区（青森県第二区）" };
    const r = buildShugiinMembers(bad);
    expect(r.problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("会派「乙党」の URL 用の名前が決まっていない"),
        expect.stringContaining("議員一覧の人数 2 と欠員 0 の合計が定数 3 と合わない"),
        expect.stringContaining("選出が一覧の選挙区と合わない：見本 花子"),
        expect.stringContaining("最後に当選した総選挙が分からない：架空 一郎"),
      ]),
    );
  });

  it("前回の議員が一覧にいなければ、在職を終わらせて departed で返す（人数が表と合わなければ、これまでどおり止まる）", () => {
    const first = buildShugiinMembers(input());
    const next = input({
      prev: {
        lastPersonNumber: first.lastPersonNumber,
        people: first.people,
        memberships: first.memberships,
        factions: first.factions,
      },
    });
    const list = next.lists[0];
    if (list) list.parsed = { ...list.parsed, members: list.parsed.members.slice(0, 1) };
    // 一覧だけが減った（読み落としかもしれない）ときは、人数が合わないので止まる
    expect(buildShugiinMembers(next).problems).toEqual([
      expect.stringContaining("議員一覧の人数 1 と欠員 1 の合計が定数 3 と合わない"),
      expect.stringContaining("会派「乙党」の人数"),
    ]);

    const asOf = "2026-10-15";
    if (list) list.parsed = { ...list.parsed, asOf };
    next.factionCounts.parsed = {
      ...next.factionCounts.parsed,
      asOf,
      factions: [
        { name: "甲党・無所属の会", shortName: "甲", members: 1, women: 0 },
        { name: "乙党", shortName: "乙", members: 0, women: 0 },
      ],
      vacancies: 2,
    };
    const r = buildShugiinMembers(next);
    expect(r.problems).toEqual([]);
    expect(r.memberships.map((m) => m.personId)).toEqual(["m1"]);
    expect(r.departed).toMatchObject([
      {
        id: "ms-m2-shugiin",
        to: "2026-10-14",
        // 終わりの日の出典は、その人が載っていた五十音の行のページ
        end: { sourceId: "src-shugiin-giin-list-1" },
        affiliations: [{ value: { to: "2026-10-14" } }],
      },
    ]);
  });

  it("繰上当選・補欠選挙で入った議員は、在職の始まりを一覧で初めて確かめた日にして注記する（参議院と同じ。決定事項35）", () => {
    const terms = (via: "by-election" | "replacement", url: string) => {
      const x = input();
      const p = x.profiles.get(url);
      if (!p) throw new Error("fixture");
      p.parsed = {
        ...p.parsed,
        electedTerms: (p.parsed.electedTerms ?? []).map((t) => (t.term === 51 ? { ...t, via } : t)),
      };
      return x;
    };
    const pr = buildShugiinMembers(terms("replacement", P2));
    expect(pr.problems).toEqual([]);
    expect(pr.memberships[1]).toMatchObject({
      electionId: "election-shugiin-51",
      from: "2026-09-28",
      electedVia: {
        value: "pr-replacement",
        note: "繰上当選（第51回総選挙の後）。在職の始まりの日は、議員になった日ではなく、衆議院の議員一覧（2026-09-28現在）で確かめた日",
      },
    });
    const by = buildShugiinMembers(terms("by-election", P1));
    expect(by.problems).toEqual([]);
    expect(by.memberships[0]).toMatchObject({
      electionId: null,
      from: "2026-09-28",
      electedVia: {
        value: "district",
        note: expect.stringContaining("補欠選挙で当選（第51回総選挙の後）"),
      },
    });
    // 次の晩も、始まりの日と注記は変わらない（一覧の日付が進んでも、初めて確かめた日のまま）
    const next = terms("replacement", P2);
    next.prev = { ...pr, lastPersonNumber: pr.lastPersonNumber };
    for (const l of next.lists) l.parsed = { ...l.parsed, asOf: "2026-10-15" };
    next.factionCounts.parsed = { ...next.factionCounts.parsed, asOf: "2026-10-15" };
    const again = buildShugiinMembers(next);
    expect(again.problems).toEqual([]);
    expect(again.memberships[1]?.from).toBe("2026-09-28");
    expect(again.memberships[1]?.electedVia).toEqual(pr.memberships[1]?.electedVia);
    // 一覧の日付が古いまま名前が足されたら（前の版の取得日より前の「現在」）、今回の取得日を始まりの日にする。翌晩もその書き方を引き継ぐ
    const stale = terms("replacement", P2);
    stale.prev.sources = pr.sources.map((s) => ({ ...s, retrievedAt: "2026-12-01" }));
    const added = buildShugiinMembers(stale);
    const note =
      "繰上当選（第51回総選挙の後）。在職の始まりの日は、議員になった日ではなく、衆議院の議員一覧（2026-12-07取得）で確かめた日";
    expect(added.memberships[1]).toMatchObject({ from: "2026-12-07", electedVia: { note } });
    expect(added.memberships[1]?.affiliations[0]).toMatchObject({
      value: { from: "2026-12-07" },
      note: "会派に入った日ではなく、衆議院の議員一覧（2026-12-07取得）で確かめた日",
    });
    const nextNight = terms("replacement", P2);
    nextNight.prev = { ...added };
    const kept = buildShugiinMembers(nextNight);
    expect(kept.problems).toEqual([]);
    expect(kept.memberships[1]).toMatchObject({ from: "2026-12-07", electedVia: { note } });
    // 選挙区と当選の方法が合わなければ止める
    expect(buildShugiinMembers(terms("replacement", P1)).problems.join()).toContain(
      "選挙区が合わない",
    );
    expect(buildShugiinMembers(terms("by-election", P2)).problems.join()).toContain(
      "選挙区が合わない",
    );
  });
});

describe("議員プロフィールを取得し直す日", () => {
  it("議員ごとに7日に1回", () => {
    const days = [
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
    ];
    for (const id of ["m1", "m2", "m465"]) {
      expect(days.filter((d) => profileDue(id, d))).toHaveLength(1);
    }
  });

  it("マージ前の夜間のデータで取得し直してプロフィールが変わった議員、main にいない議員、議長・副議長は、毎晩取り直す", () => {
    const src = (id: string, sha: string, retrievedAt = "2026-12-08") => ({
      id: `src-shugiin-profile-${id}`,
      url: `https://www.shugiin.go.jp/profile/${id}.html`,
      title: "議員プロフィール",
      publisher: "衆議院",
      retrievedAt,
      raw: { path: `data/raw/${id}.html`, sha256: sha.repeat(64) },
      licenseId: "shugiin" as const,
    });
    const main = [
      src("m1", "a"),
      src("m2", "b"),
      src("m3", "c", "2026-12-10"),
      src("m5", "h"),
      { ...src("m9", "d"), id: "src-other" },
    ];
    const chamberRole = (personId: string, to: string | null) =>
      ({ personId, kind: "chamber", to }) as Role;
    const pending = {
      sources: [
        src("m1", "a"), // 同じ
        src("m2", "e", "2026-12-09"), // マージ前のデータの側で取得し直して、生年などが変わった
        src("m3", "x", "2026-12-09"), // main の側が新しい（別の PR をマージした）ので数えない
        src("m4", "f"), // main にいない
        src("m5", "h"), // 出典は同じだが、議長に就いている（議長・副議長は毎晩取り直す）
        { ...src("m9", "g"), id: "src-other" }, // プロフィールでない出典は見ない
      ],
      roles: [chamberRole("m5", null), chamberRole("m6", "2026-12-01")],
    };
    expect([...pendingProfileChanges(main, pending)].sort()).toEqual(["m2", "m4", "m5"]);
    expect(pendingProfileChanges(main, { sources: [], roles: [] }).size).toBe(0);
  });

  it("マージ前の夜間のデータは、出典と役職のファイルだけを読む（ほかのファイルがなくても読める）", async () => {
    const dir = tempDir("pending-");
    await writeFile(join(dir, "sources.json"), "[]");
    await writeFile(join(dir, "roles.json"), "[]");
    await expect(readPendingNightly(dir)).resolves.toEqual({ sources: [], roles: [] });
    await writeFile(join(dir, "roles.json"), '[{"kind":1}]');
    await expect(readPendingNightly(dir)).rejects.toThrow("roles.json の形が違う");
  });

  it("取得しない日も、前回のデータの「当選した回」で作り、出典の中身のハッシュが取得した日と同じになる（決定事項35・39）", () => {
    const digestOf = (via: "general" | "replacement", from: "fetched" | "previous") => {
      const value = via === "replacement" ? "pr-replacement" : "pr-revival";
      const fetchedTerms = [
        { term: 49, via: "general" as const },
        { term: 51, via },
      ];
      const electedTerms =
        from === "fetched"
          ? fetchedTerms
          : previousElectedTerms(
              {
                electedVia: { value, sourceId: "src-x" },
                electedIn: { value: fetchedTerms, sourceId: "src-x" },
              },
              ELECTION,
            );
      return profileDigest(profileOf({ electedTerms }));
    };
    expect(digestOf("replacement", "previous")).toBe(digestOf("replacement", "fetched"));
    expect(digestOf("general", "previous")).toBe(digestOf("general", "fetched"));
    expect(digestOf("replacement", "previous")).not.toBe(digestOf("general", "previous"));
  });

  it("「当選した回」を取り込む前の記録からは、最後の回だけを作り、ハッシュも在職のデータも前のままにする（決定事項39）", () => {
    const last = (value: "pr-replacement" | "pr") =>
      previousElectedTerms({ electedVia: { value, sourceId: "src-x" } }, ELECTION);
    expect(last("pr-replacement")).toEqual([{ term: 51, via: "replacement" }]);
    expect(last("pr")).toEqual([{ term: 51, via: "general" }]);
    const partial = profileOf({ electedTerms: last("pr") });
    expect(allTerms(partial)).toBeNull();
    expect(profileDigest(partial)).toBe(digestBefore39(partial));
    expect(profileDigest(profileOf({}))).not.toBe(digestBefore39(profileOf({})));
    // 途中の回だけが違っても、別の中身とみる
    expect(profileDigest(profileOf({}))).not.toBe(
      profileDigest(
        profileOf({
          electedTerms: [
            { term: 49, via: "general" },
            { term: 51, via: "general" },
          ],
        }),
      ),
    );
    const x = input();
    const p1 = x.profiles.get(P1);
    if (!p1) throw new Error("fixture");
    x.profiles.set(P1, { ...p1, parsed: partial, fromPrevious: true });
    const r = buildShugiinMembers(x);
    expect(r.memberships[0]).not.toHaveProperty("electedIn");
    expect(r.memberships[1]?.electedIn?.value).toEqual([{ term: 51, via: "general" }]);
  });

  it("前回のデータから作ったプロフィールは突き合わせを省き、出典の中身のハッシュは取得した場合と同じ", () => {
    const first = buildShugiinMembers(input());
    const next = input({
      prev: {
        lastPersonNumber: first.lastPersonNumber,
        people: first.people,
        memberships: first.memberships,
        factions: first.factions,
      },
    });
    const p1 = next.profiles.get(P1);
    if (!p1) throw new Error("fixture");
    next.profiles.set(P1, {
      ...p1,
      parsed: {
        ...p1.parsed,
        electedFrom: "",
        electedTerms: previousElectedTerms(first.memberships[0] as Membership, ELECTION),
        asOf: null,
      },
      fromPrevious: true,
    });
    const r = buildShugiinMembers(next);
    expect(r.problems).toEqual([]);
    const id = "src-shugiin-profile-m1";
    expect(r.sources.find((s) => s.id === id)?.raw?.contentSha256).toBe(
      first.sources.find((s) => s.id === id)?.raw?.contentSha256,
    );
  });
});

describe("議員プロフィールのいろいろな書き方", () => {
  it("当選した回：補欠選挙・繰上当選の印のあとに空白がなくても分ける", () => {
    expect(parseElectedTerms("49補50 51")).toEqual([
      { term: 49, via: "by-election" },
      { term: 50, via: "general" },
      { term: 51, via: "general" },
    ]);
    expect(parseElectedTerms("47 48繰49").map((t) => t.via)).toEqual([
      "general",
      "replacement",
      "general",
    ]);
    expect(parseElectedTerms("41補43")).toHaveLength(2);
    expect(() => parseElectedTerms("参21")).toThrow();
  });

  it("生年：和暦・漢数字の西暦、年だけ・年月・年月日。「生まれ」と「出身」を区別する", () => {
    const born = (date: string) => ({ date, wording: "born" });
    expect(birthFromCareer("昭和二十九年六月甲山県甲市に生まれる、架空大学卒業")).toEqual(
      born("1954-06"),
    );
    expect(birthFromCareer("一九八六年生。甲山県育ち")).toEqual(born("1986"));
    expect(birthFromCareer("昭和四十四年生まれ。甲山県出身")).toEqual(born("1969"));
    expect(birthFromCareer("平成元年一月十日甲市生まれ")).toEqual(born("1989-01-10"));
    expect(birthFromCareer("昭和四十一年一月、甲山県甲市生まれ。架空高校")).toEqual(
      born("1966-01"),
    );
    expect(birthFromCareer("一九六二年（昭和三十七年）四月三十日、甲市に生まれる。")).toEqual(
      born("1962-04-30"),
    );
    expect(birthFromCareer("昭和二十九年一月十九日甲市（現、乙市）に生まれる、架空大学")).toEqual(
      born("1954-01-19"),
    );
    expect(birthFromCareer("昭和三十五年甲山県甲市出身、架空大学卒業")).toEqual({
      date: "1960",
      wording: "origin",
    });
    expect(birthFromCareer("一九九一年（平成三年）、甲山県出身○架空大学")).toEqual({
      date: "1991",
      wording: "origin",
    });
    expect(birthFromCareer("甲山県生まれ、架空幼稚園")).toBeNull();
    expect(birthFromCareer("昭和六十年生命保険会社入社")).toBeNull();
    expect(birthFromCareer("昭和六十年、架空大学の学生")).toBeNull();
  });

  it("見出しの肩書を除き、今の役職の行を飛ばして経歴を読む。「現在」は日付まであってもよい", () => {
    const html = profilePage(
      "衆議院議長　架空　一郎（かくう　いちろう）",
      "小選挙区（甲山県第一区）選出、無所属<br>架空委員長",
      "昭和三十年一月生まれ○当選二回（50 51）",
      "（令和8年9月18日現在）",
    );
    const f = parseProfile(html, "x");
    expect(f).toMatchObject({
      name: "架空 一郎",
      headingTitle: "衆議院議長",
      birth: { date: "1955-01", wording: "born" },
      timesElected: 2,
      asOf: "2026-09-18",
    });
  });
});

describe("前回の人との突き合わせと生年の書き方", () => {
  it("ふりがなが同じで生年が矛盾しない人を同じ人とする。見分けられなければ決めない", () => {
    const first = buildShugiinMembers(input()).people;
    expect(matchPerson(first, "かくう いちろう", "1960-01-05").person?.id).toBe("m1");
    expect(matchPerson(first, "かくう いちろう", null).person?.id).toBe("m1");
    expect(matchPerson(first, "かくう いちろう", "1961").person).toBeUndefined();
    const m1 = first[0];
    if (!m1) throw new Error("fixture");
    const twins = [m1, { ...m1, id: "m9", birthDate: { value: null, sourceId: "src-x" } }];
    expect(matchPerson(twins, "かくう いちろう", "1960-01").person?.id).toBe("m1");
    expect(matchPerson(twins, "かくう いちろう", "1960").ambiguous).toBe(true);
  });

  it("「出身」と書かれた年も生年として載せ、その旨を注記する。書かれていなければデータなし", () => {
    const i = input();
    const p1 = i.profiles.get(P1);
    if (p1) p1.parsed = { ...p1.parsed, birth: { date: "1960", wording: "origin" } };
    const p2 = i.profiles.get(P2);
    if (p2) p2.parsed = { ...p2.parsed, birth: null };
    const r = buildShugiinMembers(i);
    expect(r.people[0]?.birthDate).toEqual({
      value: "1960",
      sourceId: "src-shugiin-profile-m1",
      note: "経歴の冒頭に「…出身」と書かれた年",
    });
    expect(r.people[1]?.birthDate).toEqual({
      value: null,
      sourceId: "src-shugiin-profile-m2",
      note: "生年の記載がない",
    });
  });
});

describe("取得しなかった日の議員プロフィール", () => {
  it("生年の記録（値と注記）は前回のものをそのまま使う", () => {
    const i = input();
    const p1 = i.profiles.get(P1);
    if (p1) p1.parsed = { ...p1.parsed, birth: { date: "1960", wording: "origin" } };
    const first = buildShugiinMembers(i);
    const next = input({
      prev: {
        lastPersonNumber: first.lastPersonNumber,
        people: first.people,
        memberships: first.memberships,
        factions: first.factions,
      },
    });
    const q1 = next.profiles.get(P1);
    if (!q1) throw new Error("fixture");
    next.profiles.set(P1, {
      ...q1,
      parsed: { ...q1.parsed, birth: null, electedFrom: "" },
      fromPrevious: true,
    });
    const r = buildShugiinMembers(next);
    expect(r.people[0]?.birthDate).toEqual(first.people[0]?.birthDate);
  });
});

describe("会派の欄の照合", () => {
  it("略称・正式名のほか、一覧の「無」は無所属", () => {
    const f = { name: "甲党・無所属の会", shortName: "甲" };
    expect(factionMatches(f, "甲")).toBe(true);
    expect(factionMatches(f, "甲党・無所属の会")).toBe(true);
    expect(factionMatches(f, "無")).toBe(false);
    expect(factionMatches({ name: "無所属", shortName: "無所属" }, "無")).toBe(true);
  });
});

describe("議長・副議長", () => {
  it("プロフィールの見出しの肩書から院の役職を作り、前回からある役職は始まりの日を引き継ぐ", () => {
    const i = input();
    const p1 = i.profiles.get(P1);
    if (p1) p1.parsed = { ...p1.parsed, headingTitle: "衆議院議長" };
    const first = buildShugiinMembers(i);
    expect(first.roles).toEqual([
      {
        id: "role-kokkai-shugiin-gicho-m1",
        personId: "m1",
        kind: "chamber",
        title: "議長",
        orgId: "kokkai-shugiin",
        from: "2026-12-07",
        to: null,
        sourceId: "src-shugiin-profile-m1",
        note: "就任日ではなく、議員プロフィールで確かめた日",
      },
    ]);
    const next = input({
      prev: {
        lastPersonNumber: first.lastPersonNumber,
        people: first.people,
        memberships: first.memberships,
        factions: first.factions,
        roles: [{ ...first.roles[0], from: "2026-11-11" } as Role],
      },
    });
    const q1 = next.profiles.get(P1);
    if (q1) q1.parsed = { ...q1.parsed, headingTitle: "衆議院議長" };
    expect(buildShugiinMembers(next).roles[0]?.from).toBe("2026-11-11");
  });

  it("就任して肩書が付いたら、プロフィールの出典は新しい記録になり、取得日が役職の始まりの日と同じになる（#47）", () => {
    const first = buildShugiinMembers(input());
    expect(first.roles).toEqual([]);
    const next = input({
      prev: {
        lastPersonNumber: first.lastPersonNumber,
        people: first.people,
        memberships: first.memberships,
        factions: first.factions,
        roles: first.roles,
      },
    });
    const q1 = next.profiles.get(P1);
    if (!q1) throw new Error("fixture");
    next.profiles.set(P1, {
      ...q1,
      parsed: { ...q1.parsed, headingTitle: "衆議院議長" },
      raw: { path: "data/raw/y", sha256: "1".repeat(64) },
      retrievedOn: "2026-12-14",
    });
    const r = buildShugiinMembers(next);
    const sources = keepUnchangedSources(r.sources, first.sources);
    const profile = sources.find((x) => x.id === "src-shugiin-profile-m1");
    expect(r.roles[0]?.from).toBe("2026-12-14");
    expect(profile?.retrievedAt).toBe("2026-12-14");
    expect(profile?.raw?.path).toBe("data/raw/y");
    // 肩書が外れたときも、議長から副議長に変わったときも、新しい記録になる
    expect(profileDigest(profileOf({ headingTitle: "衆議院議長" }))).not.toBe(
      profileDigest(profileOf({})),
    );
    expect(profileDigest(profileOf({ headingTitle: "衆議院議長" }))).not.toBe(
      profileDigest(profileOf({ headingTitle: "衆議院副議長" })),
    );
  });

  it("肩書のない議員のハッシュには、肩書のキーを入れない（全員の出典が入れ替わらない）", () => {
    const f = profileOf({ electedTerms: null });
    expect(profileDigest(f)).toBe(digestBefore39(f));
  });
});

describe("元官僚（経歴に書かれた府省庁での勤務）", () => {
  it("入省・入庁・役職名・勤務を読み、旧省庁の名前は書かれたとおりに残す", () => {
    expect(ministriesFromCareer("架空大学卒業○昭和五十九年旧自治省に入省、甲課長○甲党")).toEqual([
      "自治省",
    ]);
    expect(
      ministriesFromCareer("大蔵省入省、外務省在甲国大使館一等書記官、財務省大臣官房課長"),
    ).toEqual(["大蔵省", "外務省", "財務省"]);
    expect(ministriesFromCareer("自治省（現総務省）入省")).toEqual(["自治省"]);
    expect(ministriesFromCareer("財務省に十五年間勤務")).toEqual(["財務省"]);
    expect(ministriesFromCareer("警察庁入庁")).toEqual(["警察庁"]);
  });

  it("出向・専門調査員・政治任用の役職・検察官・自衛官・名前だけの言及は含めない", () => {
    expect(ministriesFromCareer("架空銀行入行、金融庁出向")).toEqual([]);
    expect(ministriesFromCareer("外務省専門調査員として在甲国大使館に勤務")).toEqual([]);
    expect(ministriesFromCareer("財務副大臣○内閣府副大臣○環境大臣政務官")).toEqual([]);
    expect(ministriesFromCareer("経済産業大臣政務官、総務省顧問")).toEqual([]);
    expect(ministriesFromCareer("甲地方検察庁検事")).toEqual([]);
    expect(ministriesFromCareer("防衛大学校卒業、陸上自衛隊入隊")).toEqual([]);
    expect(ministriesFromCareer("厚生労働省の審議会委員")).toEqual([]);
  });

  it("読んだ府省庁を元官僚として載せ、なければ「非該当（経歴に記載なし）」の注記", () => {
    const i = input();
    const p1 = i.profiles.get(P1);
    if (p1) p1.parsed = { ...p1.parsed, ministries: ["大蔵省"] };
    const r = buildShugiinMembers(i);
    expect(r.people[0]?.exBureaucrat).toEqual({
      value: { isExBureaucrat: true, organizations: ["大蔵省"] },
      sourceId: "src-shugiin-profile-m1",
    });
    expect(r.people[1]?.exBureaucrat).toEqual({
      value: { isExBureaucrat: false, organizations: [] },
      sourceId: "src-shugiin-profile-m2",
      note: "経歴に、府省庁で職員として勤務した記載がない",
    });
  });

  it("経歴の文章がないプロフィールは、元官僚を「非該当」ではなく「データなし」にする", () => {
    const i = input();
    const p1 = i.profiles.get(P1);
    if (p1) p1.parsed = { ...p1.parsed, ministries: null };
    const r = buildShugiinMembers(i);
    expect(r.people[0]?.exBureaucrat).toEqual({
      value: null,
      sourceId: "src-shugiin-profile-m1",
      note: "議員プロフィールに経歴の記載がない",
    });
    // 中身のハッシュは「記載なし」（空）と「経歴がない」（null）で変わり、同じ値どうしなら変わらない
    expect(profileDigest(profileOf({ ministries: null }))).not.toBe(
      profileDigest(profileOf({ ministries: [] })),
    );
    expect(profileDigest(profileOf({ ministries: null }))).toBe(
      profileDigest(profileOf({ ministries: null })),
    );
  });
});

describe("元官僚：経歴の項目として府省庁の名前だけが書かれたもの", () => {
  it("項目の先頭・学歴の直後・その続きの府省庁を読む", () => {
    expect(
      ministriesFromCareer("架空大学法学部卒業、自治省、国土庁、通商産業省、架空大学講師○甲党"),
    ).toEqual(["自治省", "国土庁", "通商産業省"]);
    expect(ministriesFromCareer("架空大学院修了○国土交通省、環境省、甲市港湾部長")).toEqual([
      "国土交通省",
      "環境省",
    ]);
    expect(ministriesFromCareer("○通商産業省（現経済産業省）、架空社")).toEqual(["通商産業省"]);
    expect(ministriesFromCareer("○大蔵省（甲国税局、架空大学フェロー）")).toEqual(["大蔵省"]);
    expect(ministriesFromCareer("○厚生労働省で介護保険制度改正に従事")).toEqual(["厚生労働省"]);
  });
  it("民間の勤め先の続き・政治任用・審議会などは読まない", () => {
    expect(ministriesFromCareer("○架空合同会社、内閣府甲推進室（ＰＰＰ推進室）")).toEqual([]);
    expect(ministriesFromCareer("○内閣官房副長官○防衛庁長官○経済企画庁長官")).toEqual([]);
    expect(ministriesFromCareer("○内閣府甲審議会専門委員○こども家庭庁甲部会構成員")).toEqual([]);
    expect(ministriesFromCareer("○内閣府特命担当相")).toEqual([]);
    expect(ministriesFromCareer("著書『厚生労働省改造論』")).toEqual([]);
  });
});

describe("元官僚：府省庁でない勤め先、検察官・自衛官", () => {
  it("府省庁が所管する財団などは読まない", () => {
    expect(ministriesFromCareer("○大学卒業後内閣府所管の財団で勤務")).toEqual([]);
    expect(ministriesFromCareer("○経済産業省所管の独立行政法人職員")).toEqual([]);
  });
  it("検察官・自衛官の経歴があれば、法務省・防衛省での勤務は数えない", () => {
    expect(ministriesFromCareer("○弁護士、検事、法務省甲企画官")).toEqual([]);
    expect(ministriesFromCareer("○陸上自衛隊、防衛省甲課長")).toEqual([]);
    expect(ministriesFromCareer("○財務省主計局主査、防衛省会計課長")).toEqual(["財務省", "防衛省"]);
  });
});

describe("会派の女性議員数（公表された集計）", () => {
  it("会派別の議員数の表の（ ）内の数を、出典と日付付きで会派に持たせる", () => {
    const r = buildShugiinMembers(input());
    expect(r.factions.map((f) => [f.id, f.womenCount])).toEqual([
      ["shugiin-ko", { value: 0, sourceId: "src-shugiin-kaiha", note: "2026-09-28現在" }],
      ["shugiin-otsu", { value: 1, sourceId: "src-shugiin-kaiha", note: "2026-09-28現在" }],
    ]);
  });
});

describe("総選挙のあとの切り替え（決定事項47④⑤）", () => {
  const ELECTION_52: Election = {
    ...ELECTION,
    id: "election-shugiin-52",
    slug: "52",
    name: "第52回衆議院議員総選挙",
    date: "2027-03-14",
  };
  const DISSOLUTION = { date: "2027-02-01", sourceId: "src-shugiin-kaiki", locator: "第220回" };
  /** 一覧の行（総選挙のあとは、個別のページへのリンクがない） */
  const listed = (
    name: string,
    nameKana: string,
    factionShort: string,
    timesElected: number,
    d: ListedDistrict,
  ) => ({
    name,
    nameKana,
    factionShort,
    district: d,
    timesElected,
    councillorTimesElected: null,
    profileUrl: null,
  });
  const AOMORI_1 = { kind: "single-member", pref: "青森", number: 1 } as const;
  const TOHOKU = { kind: "pr-block", block: "東北" } as const;

  /** 1晩目はふつうに作り（m1・m2）、2晩目は総選挙のあとの一覧（リンクなし）を読む */
  function switchNight(over: Partial<ShugiinMembersInput> = {}) {
    const first = buildShugiinMembers(input());
    const next = input({
      elections: [ELECTION, ELECTION_52],
      profiles: new Map(),
      prev: {
        lastPersonNumber: first.lastPersonNumber,
        people: first.people,
        memberships: first.memberships,
        factions: first.factions,
        sources: first.sources,
      },
      dissolution: DISSOLUTION,
      ...over,
    });
    const list = next.lists[0];
    if (!list) throw new Error("fixture");
    list.parsed = {
      asOf: "2027-03-20",
      members: [
        // 解散したとき2回 → 3回：同じ人（m1）
        listed("架空 一郎", "かくう いちろう", "甲", 3, AOMORI_1),
        // 解散したとき1回 → 1回：ふりがなは同じだが当選回数が合わないので、別の人
        listed("見本 花子", "みほん はなこ", "乙", 1, TOHOKU),
        // 初めての人
        listed("新人 太郎", "しんじん たろう", "甲", 1, TOHOKU),
      ],
    };
    next.factionCounts.parsed = {
      ...next.factionCounts.parsed,
      asOf: "2027-03-20",
      factions: [
        { name: "甲党・無所属の会", shortName: "甲", members: 2, women: 0 },
        { name: "乙党", shortName: "乙", members: 1, women: 1 },
      ],
      vacancies: 0,
      total: 3,
    };
    next.districts = [
      ...next.districts,
      district("shugiin-block-tohoku", "pr-block", "東北ブロック", [], null),
    ].filter((d, i, all) => all.findIndex((x) => x.id === d.id) === i);
    return { first, next };
  }

  it("切り替える総選挙は、解散の日より後の総選挙で、一覧がその日以後のときだけ", () => {
    const elections = [ELECTION, ELECTION_52];
    expect(switchElectionOf(null, elections, "2027-03-20")).toBeNull();
    expect(switchElectionOf(DISSOLUTION, elections, "2027-03-20")?.id).toBe("election-shugiin-52");
    // 一覧が総選挙より前（解散したときの議員のまま）
    expect(switchElectionOf(DISSOLUTION, elections, "2027-03-13")).toBeNull();
    // 解散のあとの総選挙がまだ選挙のデータにない（結果を読めていない）
    expect(switchElectionOf(DISSOLUTION, [ELECTION], "2027-03-20")).toBeNull();
  });

  it("一覧だけで新しい任期の議員を作り、解散したときの在職は解散の日で終える", () => {
    const { first, next } = switchNight();
    const r = buildShugiinMembers(next);
    expect(r.problems).toEqual([]);
    expect(r.switchedTo?.id).toBe("election-shugiin-52");
    expect(r.people.map((p) => p.id)).toEqual(["m1", "m3", "m4"]);

    // 同じ人は、生年・元官僚などを前の記録から、前の議員プロフィールの出典ごと引き継ぐ
    const [m1, m3, m4] = r.people;
    const before = first.people.find((p) => p.id === "m1");
    expect(m1?.birthDate).toEqual(before?.birthDate);
    expect(m1?.exBureaucrat).toEqual(before?.exBureaucrat);
    expect(m1?.slug).toBe(before?.slug);
    expect(r.sources.map((s) => s.id)).toContain("src-shugiin-profile-m1");
    // 新しい人は、生年・元官僚が準備中（出典は議員一覧）
    const pending = { value: null, sourceId: "src-shugiin-giin-list-1", pending: true };
    for (const p of [m3, m4]) {
      expect(p?.birthDate).toEqual(pending);
      expect(p?.exBureaucrat).toEqual(pending);
    }
    expect(m4?.slug).toBe("m4-shinjin-taro");

    // 新しい任期の在職：同じ人も別の在職。当選した回は書かない（準備中）
    expect(r.memberships.map((m) => m.id)).toEqual([
      "ms-m1-shugiin-2",
      "ms-m3-shugiin",
      "ms-m4-shugiin",
    ]);
    const ms1 = r.memberships[0];
    expect(ms1).toMatchObject({
      electionId: "election-shugiin-52",
      from: "2027-03-14",
      to: null,
      districtId: { value: "shugiin-02-1", sourceId: "src-shugiin-giin-list-1" },
      electedVia: { value: "district", sourceId: "src-shugiin-giin-list-1" },
      timesElected: { value: 3 },
    });
    expect(ms1).not.toHaveProperty("electedIn");
    expect(ms1?.affiliations.map((a) => a.value)).toEqual([
      { factionId: "shugiin-ko", from: "2027-03-20", to: null },
    ]);
    expect(r.memberships[2]?.electedVia.value).toBe("pr");

    // 解散したときの在職（m1・m2）は、解散の日で終える（出典は国会会期一覧）。外れた議員としては数えない
    expect(r.departed).toEqual([]);
    expect(r.endedAtDissolution.map((m) => [m.id, m.to])).toEqual([
      ["ms-m1-shugiin", "2027-02-01"],
      ["ms-m2-shugiin", "2027-02-01"],
    ]);
    for (const m of r.endedAtDissolution) {
      expect(m.end).toEqual({
        sourceId: "src-shugiin-kaiki",
        locator: "第220回",
        note: "衆議院の解散の日",
      });
      expect(m.affiliations.at(-1)?.value?.to).toBe("2027-02-01");
    }

    // ふりがなが同じで当選回数が合わない人は、別の人として本文で知らせる
    expect(r.notes).toEqual([
      expect.stringContaining(
        "見本 花子（m3）は、解散したときの議員 見本 花子（m2）とふりがなが同じだが、当選回数が合わない（解散したとき 1回、今回 1回）",
      ),
    ]);

    // スキーマに合い、項目の並びもスキーマと同じ（並びだけの差分を出さない）
    for (const p of r.people) expect(JSON.stringify(PersonSchema.parse(p))).toBe(JSON.stringify(p));
    for (const m of [...r.memberships, ...r.endedAtDissolution])
      expect(JSON.stringify(MembershipSchema.parse(m))).toBe(JSON.stringify(m));
  });

  it("解散していなければ、リンクのない行で新しい議員は作らず、問題として止める", () => {
    const { next } = switchNight({ dissolution: null });
    const r = buildShugiinMembers(next);
    expect(r.switchedTo).toBeNull();
    // 当選回数が前回と違うので、前回のいまの議員を続けることもできない
    expect(r.problems).toContainEqual(
      expect.stringContaining(
        "一覧の行に議員プロフィールへのリンクがなく、前回のいまの議員に、氏名・ふりがな・当選回数が同じ人がいない：架空 一郎",
      ),
    );
  });

  it("総選挙のあとの表にない会派は、解散の日までの会派として残し、次の晩からも引き継ぐ", () => {
    const only = (n: ShugiinMembersInput) => {
      const list = n.lists[0];
      if (!list) throw new Error("fixture");
      list.parsed.members = list.parsed.members.map((m) => ({ ...m, factionShort: "甲" }));
      n.factionCounts.parsed.factions = [
        { name: "甲党・無所属の会", shortName: "甲", members: 3, women: 1 },
      ];
      return n;
    };
    const { next, first } = switchNight();
    const r = buildShugiinMembers(only(next));
    expect(r.problems).toEqual([]);
    const frozen = first.sources.find((s) => s.id === "src-shugiin-kaiha");
    const id = `src-shugiin-kaiha-${frozen?.retrievedAt.replaceAll("-", "")}`;
    const before = first.factions.find((f) => f.id === "shugiin-otsu");
    const closed = {
      ...before,
      sourceId: id,
      womenCount: { ...before?.womenCount, sourceId: id },
      validTo: "2027-02-01",
    };
    expect(r.factions.map((f) => f.id)).toEqual(["shugiin-ko", "shugiin-otsu"]);
    expect(r.factions[1]).toEqual(closed);
    expect(r.sources.find((s) => s.id === id)).toEqual({ ...frozen, id });
    expect(r.notes).toContainEqual(expect.stringContaining("解散したときの会派「乙党」"));

    const prev = {
      lastPersonNumber: r.lastPersonNumber,
      people: r.people,
      memberships: r.memberships,
      factions: r.factions,
      sources: r.sources,
    };
    const later = buildShugiinMembers(only(switchNight({ prev }).next));
    expect(later.problems).toEqual([]);
    expect(later.factions[1]).toEqual(closed);
    expect(later.sources.map((s) => s.id)).toContain(id);
    // 同じ会派がまたできたら、いまの会派に戻す
    const back = buildShugiinMembers(switchNight({ prev }).next);
    expect(back.factions.map((f) => [f.id, f.validTo])).toEqual([
      ["shugiin-ko", null],
      ["shugiin-otsu", null],
    ]);
    // 切り替えない晩になくなったら、これまでどおり人が確かめる
    const gone = buildShugiinMembers(
      only(switchNight({ prev: { ...prev, factions: first.factions } }).next),
    );
    expect(gone.problems).toContainEqual(expect.stringContaining("前回あった会派「乙党」"));
  });

  it("リンクのない行を前の記録で続けるときは、議長・副議長も続ける。切り替える晩は引き継がない", () => {
    const { next } = switchNight();
    const gicho: Role = {
      id: "role-kokkai-shugiin-gicho-m1",
      personId: "m1",
      kind: "chamber",
      title: "議長",
      orgId: "kokkai-shugiin",
      from: "2026-02-18",
      to: null,
      sourceId: "src-shugiin-profile-m1",
    };
    next.prev.roles = [gicho];
    const switched = buildShugiinMembers(next);
    expect(switched.roles).toEqual([]);
    // 個別のページがもうあって、また議長になっていても、始まりは前の任期から引き継がず、確かめた日にする
    const linked = switchNight({ prev: next.prev }).next;
    const row = linked.lists[0]?.parsed.members[0];
    if (!linked.lists[0] || !row) throw new Error("fixture");
    linked.lists[0].parsed.members[0] = { ...row, profileUrl: P1 };
    const electedTerms = [50, 51, 52].map((term) => ({ term, via: "general" as const }));
    linked.profiles = new Map([
      [P1, fetched(P1, profileOf({ headingTitle: "衆議院議長", timesElected: 3, electedTerms }))],
    ]);
    const again = buildShugiinMembers(linked);
    expect(again.problems).toEqual([]);
    expect(again.roles.map((r) => [r.id, r.from])).toEqual([[gicho.id, "2026-12-07"]]);
    const after = switchNight({
      prev: {
        lastPersonNumber: switched.lastPersonNumber,
        people: switched.people,
        memberships: switched.memberships,
        factions: switched.factions,
        sources: switched.sources,
        roles: [gicho],
      },
    }).next;
    const r = buildShugiinMembers(after);
    expect(r.problems).toEqual([]);
    expect(r.roles).toEqual([gicho]);
    expect(r.sources.filter((s) => s.id === "src-shugiin-profile-m1")).toHaveLength(1);
  });

  it("切り替える晩は、プロフィールの会派の欄が解散したときの会派のままでも認めない（決定事項56）", () => {
    const { next } = switchNight();
    const list = next.lists[0];
    const row = list?.parsed.members.find((m) => m.nameKana === "かくう いちろう");
    if (!list || !row) throw new Error("fixture");
    const electedTerms = [50, 51, 52].map((term) => ({ term, via: "general" as const }));
    list.parsed.members = list.parsed.members.map((m) =>
      m === row ? { ...row, factionShort: "乙", profileUrl: P1 } : m,
    );
    next.profiles = new Map([[P1, fetched(P1, profileOf({ timesElected: 3, electedTerms }))]]);
    expect(buildShugiinMembers(next).problems).toContain(
      "会派が一覧（乙党）とプロフィール（甲党・無所属の会）で違う：架空 一郎（m1）",
    );
  });

  /** 切り替えたあとの晩の入力（前の晩＝切り替えた晩） */
  const nightAfter = () => {
    const switched = buildShugiinMembers(switchNight().next);
    const { next } = switchNight({
      prev: {
        lastPersonNumber: switched.lastPersonNumber,
        people: switched.people,
        memberships: switched.memberships,
        factions: switched.factions,
        sources: switched.sources,
      },
    });
    const list = next.lists[0];
    if (!list) throw new Error("fixture");
    return { next, switched, list };
  };

  it("個別のページができるまでに入った議員は、比例代表なら繰上当選、小選挙区なら補欠選挙とみて、一覧だけで載せる", () => {
    const { next, list } = nightAfter();
    // 前に衆議院議員だった人（1回）と、初めての人
    const p1 = next.prev.people[0];
    const ms1 = next.prev.memberships[0];
    if (!p1 || !ms1) throw new Error("fixture");
    const former = {
      ...p1,
      id: "m9",
      slug: "m9-moto-giin",
      name: { ...p1.name, value: "元 議員" },
      nameKana: { ...p1.nameKana, value: "もと ぎいん" },
    };
    next.prev.people = [...next.prev.people, former];
    next.prev.memberships = [
      ...next.prev.memberships,
      {
        ...ms1,
        id: "ms-m9-shugiin",
        personId: "m9",
        from: "2024-10-27",
        to: "2027-02-01",
        timesElected: { ...ms1.timesElected, value: 1 },
      },
    ];
    next.prev.lastPersonNumber = 9;
    list.parsed.members = [
      ...list.parsed.members,
      listed("元 議員", "もと ぎいん", "甲", 2, TOHOKU),
      listed("補欠 花子", "ほけつ はなこ", "甲", 1, AOMORI_1),
    ];
    next.factionCounts.parsed = {
      ...next.factionCounts.parsed,
      factions: [
        { name: "甲党・無所属の会", shortName: "甲", members: 4, women: 0 },
        { name: "乙党", shortName: "乙", members: 1, women: 1 },
      ],
      total: 5,
    };
    const r = buildShugiinMembers(next);
    expect(r.problems).toEqual([]);
    expect(r.people.map((p) => p.id)).toEqual(["m1", "m3", "m4", "m9", "m10"]);
    const [pr, by] = r.memberships.slice(3);
    expect(pr).toMatchObject({
      id: "ms-m9-shugiin-2",
      electionId: "election-shugiin-52",
      from: "2027-03-20",
      electedVia: { value: "pr-replacement", note: expect.stringContaining("繰上当選とみられる") },
    });
    expect(by).toMatchObject({
      id: "ms-m10-shugiin",
      electionId: null,
      from: "2027-03-20",
      electedVia: { value: "district", note: expect.stringContaining("補欠選挙で当選とみられる") },
    });
    // 元議員の生年は引き継ぎ、初めての人は準備中
    expect(r.people[3]?.birthDate).toEqual(former.birthDate);
    expect(r.people[4]?.birthDate.pending).toBe(true);
    expect(r.notes.filter((n) => n.includes("一覧だけで載せた"))).toHaveLength(2);
    for (const m of r.memberships)
      expect(JSON.stringify(MembershipSchema.parse(m))).toBe(JSON.stringify(m));
    // 初めて確かめた日と、その書き方は、個別のページができた晩に引き継げる
    expect(firstConfirmed(pr, { date: "2027-05-01", label: "2027-05-01現在" })).toEqual({
      date: "2027-03-20",
      label: "2027-03-20現在",
    });
    // 個別のページができて、推定と違っていたら（ここでは補欠選挙ではなく総選挙）、ページの記載に直して知らせる
    const page = nightAfter().next;
    page.prev = {
      ...page.prev,
      lastPersonNumber: r.lastPersonNumber,
      people: [...next.prev.people.filter((p) => p.id === "m20"), ...r.people],
      memberships: r.memberships,
      sources: r.sources,
    };
    page.factionCounts.parsed = next.factionCounts.parsed;
    if (!page.lists[0]) throw new Error("fixture");
    page.lists[0].parsed = {
      asOf: "2027-04-01",
      members: list.parsed.members.map((m) =>
        m.name === "補欠 花子" ? { ...m, profileUrl: P1 } : m,
      ),
    };
    page.factionCounts.parsed = { ...page.factionCounts.parsed, asOf: "2027-04-01" };
    const facts = (via: "general" | "by-election") =>
      profileOf({
        name: "補欠 花子",
        nameKana: "ほけつ はなこ",
        electedTerms: [{ term: 52, via }],
        timesElected: 1,
      });
    page.profiles = new Map([[P1, fetched(P1, facts("general"))]]);
    const fixed = buildShugiinMembers(page);
    expect(fixed.problems).toEqual([]);
    expect(fixed.memberships[4]).toMatchObject({
      id: "ms-m10-shugiin",
      electionId: "election-shugiin-52",
      from: "2027-03-14",
    });
    expect(fixed.memberships[4]?.electedVia.note).toBeUndefined();
    expect(fixed.notes).toContainEqual(expect.stringContaining("推定から、議員プロフィールの記載"));
    // 推定どおりなら、確かめた日を引き継いで、推定の注記だけが消える
    page.profiles = new Map([[P1, fetched(P1, facts("by-election"))]]);
    const same = buildShugiinMembers(page);
    expect(same.problems).toEqual([]);
    expect(same.memberships[4]?.from).toBe("2027-03-20");
    expect(same.memberships[4]?.electedVia.note).toContain("2027-03-20現在");
    expect(same.memberships[4]?.electedVia.note).not.toContain("とみられる");
    expect(same.notes.some((n) => n.includes("推定から"))).toBe(false);
    // 個別のページがそろったあと（いまの議員に当選した回がある）なら、これまでどおり止める
    next.prev.memberships = next.prev.memberships.map((m) =>
      m.to === null
        ? {
            ...m,
            electedIn: { value: [{ term: 52, via: "general" as const }], sourceId: "src-x" },
          }
        : m,
    );
    expect(buildShugiinMembers(next).problems).toContainEqual(
      expect.stringContaining("同じ人がいない：補欠 花子"),
    );
  });

  it("個別のページができた晩に、準備中を埋める。生年まで同じ元議員がいても ID を変えず、知らせる", () => {
    const { next, list } = nightAfter();
    const row = list.parsed.members[2];
    const m4 = next.prev.people.find((p) => p.id === "m4");
    if (!row || !m4) throw new Error("fixture");
    list.parsed.members[2] = { ...row, profileUrl: P1 };
    const facts = profileOf({
      name: "新人 太郎",
      nameKana: "しんじん たろう",
      electedFrom: "比例代表（東北）",
      birth: { date: "1980-05", wording: "born" },
      electedTerms: [{ term: 52, via: "general" }],
      timesElected: 1,
    });
    next.profiles = new Map([[P1, fetched(P1, facts)]]);
    const twin = {
      ...m4,
      id: "m20",
      slug: "m20-shinjin-taro",
      birthDate: { value: "1980-05", sourceId: "src-shugiin-profile-m20" },
    };
    next.prev.people = [twin, ...next.prev.people];
    next.noticePeople = next.prev.people;
    const r = buildShugiinMembers(next);
    expect(r.problems).toEqual([]);
    const filled = r.people.find((p) => p.id === "m4");
    expect(filled?.birthDate).toEqual({ value: "1980-05", sourceId: "src-shugiin-profile-m4" });
    expect(filled?.exBureaucrat.pending).toBeUndefined();
    const ms = r.memberships.find((m) => m.personId === "m4");
    expect(ms?.id).toBe("ms-m4-shugiin");
    expect(ms?.electedIn?.value).toEqual([{ term: 52, via: "general" }]);
    expect(r.notes).toContainEqual(
      expect.stringContaining("新人 太郎（m4）は、前からいる 新人 太郎（m20）と"),
    );
    // 次の晩も同じ ID のまま（両方の生年が分かっていても、いまの議員を選ぶ）
    next.prev.people = [twin, ...r.people];
    next.prev.memberships = r.memberships;
    const again = buildShugiinMembers(next);
    expect(again.problems).toEqual([]);
    expect(again.people.map((p) => p.id)).toEqual(["m1", "m3", "m4"]);
    expect(again.notes.some((n) => n.includes("2つの ID"))).toBe(false);
  });

  it("切り替えたあとの晩は、もう一度は切り替えず、リンクのない行は前の記録で続ける（会派の異動は一覧で入れる）", () => {
    const { next } = switchNight();
    const switched = buildShugiinMembers(next);
    expect(switched.problems).toEqual([]);
    // 次の晩：同じ一覧で、新人の会派だけが変わった。解散の記録はまだ残っている
    const after = switchNight({
      prev: {
        lastPersonNumber: switched.lastPersonNumber,
        people: switched.people,
        memberships: switched.memberships,
        factions: switched.factions,
        sources: switched.sources,
      },
    }).next;
    const list = after.lists[0];
    if (!list) throw new Error("fixture");
    list.parsed = {
      asOf: "2027-04-01",
      members: list.parsed.members.map((m) =>
        m.nameKana === "しんじん たろう" ? { ...m, factionShort: "乙" } : m,
      ),
    };
    after.factionCounts.parsed = {
      ...after.factionCounts.parsed,
      asOf: "2027-04-01",
      factions: [
        { name: "甲党・無所属の会", shortName: "甲", members: 1, women: 0 },
        { name: "乙党", shortName: "乙", members: 2, women: 1 },
      ],
    };
    expect(
      switchElectionOf(DISSOLUTION, after.elections, "2027-04-01", after.prev.memberships),
    ).toBeNull();
    const r = buildShugiinMembers(after);
    expect(r.problems).toEqual([]);
    expect(r.switchedTo).toBeNull();
    expect(r.endedAtDissolution).toEqual([]);
    expect(r.departed).toEqual([]);
    expect(r.notes).toEqual([
      "衆議院の議員一覧の行に議員プロフィールへのリンクがない 3人を、前回の記録で続けた（氏名・ふりがな・当選回数が前回と同じ人。会派の異動と選挙区は一覧で入れた）",
    ]);
    // 人と在職は前の晩のまま（準備中も、在職の ID も）
    expect(r.people.map((p) => [p.id, p.birthDate.pending ?? false])).toEqual([
      ["m1", false],
      ["m3", true],
      ["m4", true],
    ]);
    expect(r.memberships.map((m) => m.id)).toEqual(switched.memberships.map((m) => m.id));
    expect(r.memberships[2]?.affiliations.map((a) => a.value)).toEqual([
      { factionId: "shugiin-ko", from: "2027-03-20", to: "2027-03-31" },
      { factionId: "shugiin-otsu", from: "2027-04-01", to: null },
    ]);
    for (const p of r.people) expect(JSON.stringify(PersonSchema.parse(p))).toBe(JSON.stringify(p));
    for (const m of r.memberships)
      expect(JSON.stringify(MembershipSchema.parse(m))).toBe(JSON.stringify(m));
  });

  it("当選回数が合わない人が多ければ（一覧の当選回数がまだ更新されていないおそれ）、切り替えずに止める", () => {
    const night = (n: number) => {
      const { next } = switchNight();
      const p1 = next.prev.people.find((p) => p.id === "m1");
      const ms1 = next.prev.memberships.find((m) => m.personId === "m1");
      if (!p1 || !ms1) throw new Error("fixture");
      const kana = (i: number) => `かくう ${"いろはにほへとちりぬ"[i]}`;
      next.prev.people = Array.from({ length: n }, (_, i) => ({
        ...p1,
        id: `m${i + 1}`,
        slug: `m${i + 1}-x`,
        nameKana: { ...p1.nameKana, value: kana(i) },
      }));
      next.prev.memberships = next.prev.people.map((p) => ({
        ...ms1,
        id: `ms-${p.id}-shugiin`,
        personId: p.id,
      }));
      next.prev.lastPersonNumber = n;
      const list = next.lists[0];
      if (!list) throw new Error("fixture");
      // 一覧の当選回数が、解散したときの2回のまま（＋1になっていない）
      list.parsed.members = next.prev.people.map((p, i) =>
        listed(`架空 ${i}`, p.nameKana.value ?? "", "甲", 2, AOMORI_1),
      );
      next.factionCounts.parsed = {
        ...next.factionCounts.parsed,
        factions: [{ name: "甲党・無所属の会", shortName: "甲", members: n, women: 0 }],
        vacancies: 0,
        total: n,
      };
      return buildShugiinMembers(next);
    };
    const five = night(5);
    expect(five.notes.filter((n) => n.includes("当選回数が合わない"))).toHaveLength(5);
    expect(five.problems.some((p) => p.includes("当選回数が合わない人が"))).toBe(false);
    const six = night(6);
    expect(six.problems).toContainEqual(
      expect.stringContaining("当選回数が合わない人が 6人いる（5人を超えると"),
    );
  });

  it("参議院から移った人は、氏名・ふりがなと参議院での当選回数が同じなら、同じ ID につなぐ（2026-12-22 決定）", () => {
    const night = (councillorTimes: number, sangiinTo: string | null = "2027-01-10") => {
      const { next } = switchNight();
      const p1 = next.prev.people.find((p) => p.id === "m1");
      const ms1 = next.prev.memberships.find((m) => m.personId === "m1");
      if (!p1 || !ms1) throw new Error("fixture");
      // 参議院議員だった m8（参議院の紹介ページが生年の出典。参議院で2回当選）
      const councillor = {
        ...p1,
        id: "m8",
        slug: "m8-shinjin-taro",
        name: { ...p1.name, value: "新人 太郎" },
        nameKana: { ...p1.nameKana, value: "しんじん たろう" },
        birthDate: { value: "1965-04", sourceId: "src-sangiin-profile-m8" },
      };
      const sangiin: Membership = {
        ...ms1,
        id: "ms-m8-sangiin",
        personId: "m8",
        chamberId: "kokkai-sangiin",
        from: "2022-07-10",
        to: sangiinTo,
        ...(sangiinTo ? { end: { sourceId: "src-sangiin-giin-list" } } : {}),
        timesElected: { value: 2, sourceId: "src-sangiin-giin-list" },
      };
      next.noticePeople = [...next.prev.people, councillor];
      next.prev.memberships = [...next.prev.memberships, sangiin];
      next.prev.sources = [
        ...(next.prev.sources ?? []),
        {
          id: "src-sangiin-profile-m8",
          url: "https://www.sangiin.go.jp/x.htm",
          title: "x",
          publisher: "参議院",
          retrievedAt: "2026-12-01",
          licenseId: "sangiin",
        },
      ];
      const list = next.lists[0];
      const row = list?.parsed.members[2];
      if (!list || !row) throw new Error("fixture");
      list.parsed.members[2] = { ...row, councillorTimesElected: councillorTimes };
      return buildShugiinMembers(next);
    };
    const r = night(2);
    expect(r.problems).toEqual([]);
    expect(r.people.map((p) => p.id)).toEqual(["m1", "m3", "m8"]);
    // 生年などは参議院の記録から、出典ごと引き継ぐ（準備中にしない）
    expect(r.people[2]?.birthDate).toEqual({
      value: "1965-04",
      sourceId: "src-sangiin-profile-m8",
    });
    expect(r.sources.map((x) => x.id)).toContain("src-sangiin-profile-m8");
    expect(r.memberships[2]).toMatchObject({ id: "ms-m8-shugiin", personId: "m8" });
    expect(r.notes).toContainEqual(
      expect.stringContaining("参議院から移った同じ人とみて、同じ ID につないだ"),
    );
    // 参議院での当選回数が違えば、つながない（新しい ID を付けて知らせる）
    const other = night(3);
    expect(other.people.map((p) => p.id)).toEqual(["m1", "m3", "m4"]);
    expect(other.notes).toContainEqual(expect.stringContaining("参議院議員や元議員など"));
    // 前回のデータで、まだ参議院のいまの議員なら、つながずに止める（同じ人が両院の議員にならないように）
    expect(night(2, null).problems).toContainEqual(
      expect.stringContaining(
        "新人 太郎（m8）は、参議院から移った人とみられるが、前回のデータではまだ参議院のいまの議員",
      ),
    );
  });

  it("参議院議員・元議員と同じふりがなの新しい人は、知らせる（突き合わせには使わない）", () => {
    const { next } = switchNight();
    const p1 = next.prev.people.find((p) => p.id === "m1");
    if (!p1) throw new Error("fixture");
    const councillor = {
      ...p1,
      id: "m8",
      slug: "m8-shinjin-taro",
      name: { ...p1.name, value: "新人 太郎" },
      nameKana: { ...p1.nameKana, value: "しんじん たろう" },
    };
    next.noticePeople = [...next.prev.people, councillor];
    const list = next.lists[0];
    const row = list?.parsed.members[2];
    if (!list || !row) throw new Error("fixture");
    list.parsed.members[2] = { ...row, councillorTimesElected: 2 };
    const r = buildShugiinMembers(next);
    expect(r.people.map((p) => p.id)).toEqual(["m1", "m3", "m4"]);
    expect(r.notes).toContainEqual(
      expect.stringContaining(
        "新人 太郎（m4）は、前のデータの 新人 太郎（m8。参議院議員や元議員など）とふりがなが同じだが",
      ),
    );
    expect(r.notes).toContainEqual(expect.stringContaining("参議院議員として2回当選"));
  });

  it("解散したときの議員に、ふりがなが同じで当選回数が前の回数＋1の人が複数いれば止める", () => {
    const { next } = switchNight();
    const m1 = next.prev.people.find((p) => p.id === "m1");
    const ms1 = next.prev.memberships.find((m) => m.personId === "m1");
    if (!m1 || !ms1) throw new Error("fixture");
    next.prev.people = [...next.prev.people, { ...m1, id: "m9", slug: "m9-kaku-ichiro" }];
    next.prev.memberships = [
      ...next.prev.memberships,
      { ...ms1, id: "ms-m9-shugiin", personId: "m9" },
    ];
    const r = buildShugiinMembers(next);
    expect(r.problems).toContainEqual(
      expect.stringContaining("見分けられない：架空 一郎（m1、m9）"),
    );
  });

  it("個別のページがある行は、そのページの当選した回に新しい総選挙がなければ止める", () => {
    const { next } = switchNight();
    const list = next.lists[0];
    const row = list?.parsed.members[0];
    if (!list || !row) throw new Error("fixture");
    list.parsed.members[0] = { ...row, profileUrl: P1 };
    // 議員プロフィールが、まだ総選挙の前のまま（最後は第51回）
    next.profiles = new Map([[P1, fetched(P1, profileOf({ timesElected: 3 }))]]);
    const r = buildShugiinMembers(next);
    expect(r.problems).toContainEqual(
      expect.stringContaining(
        "議員プロフィールの当選した回に、第52回衆議院議員総選挙がまだない：架空 一郎（m1）",
      ),
    );
  });
});
