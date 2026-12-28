import { createHash } from "node:crypto";
import { kanaToRomajiSlug } from "@gikai-lens/core";
import {
  type District,
  type Election,
  type Faction,
  Membership,
  type Role,
} from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  buildSangiinFromSite,
  buildSangiinOrKeepPrevious,
  jstHour,
  previousCouncillorProfile,
  previousSangiin,
  SANGIIN_HOST_INTERVAL,
  sangiinFetchAllowed,
} from "../src/build/sangiin.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import { buildSangiinCommittees } from "../src/normalize/sangiin-committees.ts";
import {
  buildSangiinMembers,
  councillorDistrictKey,
  councillorProfileDigest,
  SANGIIN_SOURCE_IDS,
  shortNameFromList,
  termStart,
} from "../src/normalize/sangiin-members.ts";
import type { Fetched } from "../src/normalize/shugiin-members.ts";
import {
  COMMITTEE_INDEX_URLS,
  type CouncillorProfile,
  findMemberPages,
  listedName,
  MEMBER_INDEX_URL,
  parseCommitteeIndex,
  parseCouncilIndex,
  parseCouncillorFactionCounts,
  parseCouncillorList,
  parseCouncillorProfile,
  parseCouncillorRoster,
  parseElectedYears,
  parseFactionNames,
  parseOfficers,
  parseResearchIndex,
} from "../src/sources/sangiin.ts";
import { birthFromCareer } from "../src/sources/shugiin.ts";
import { tempDir } from "./temp-dir.ts";

// 参議院のサイトと同じ作りの、架空の議員・会派のページ
const O = "https://www.sangiin.go.jp";
const GIIN = `${O}/japanese/joho1/kousei/giin/222/giin.htm`;

const index = `<ul>
<li><a href="/japanese/joho1/kousei/giin/222/yakuin.htm">参議院役員等一覧</a></li>
<li><a href="/japanese/joho1/kousei/giin/222/giin.htm">議員一覧（５０音順）</a></li>
<li><a href="/japanese/joho1/kousei/giin/222/giinsu.htm">会派別所属議員数一覧</a></li>
<li><a href="/japanese/joho1/kousei/giin/kaiha/kaiha222.htm">参議院会派名一覧</a></li>
</ul>`;

const listRow = (href: string, name: string, kana: string, f: string, d: string, term: string) =>
  `<tr><td><a href="../profile/${href}.htm" class="Graylink">${name}</a></td><td>${kana}</td><td>${f}</td><td>${d}</td><td>${term}</td><td>&nbsp;</td></tr>`;
const list = `<p>令和8年12月8日現在&nbsp;</p>
<table class="list" summary="議員一覧（50音順）">
<tr><th scope="col">&nbsp;</th><th scope="col">議員氏名</th><th scope="col">読み方</th><th scope="col">会派</th><th scope="col">選挙区</th><th scope="col">任期満了</th><th scope="col">&nbsp;</th></tr>
<tr><th scope="row" rowspan="3"><b>あ</b></th>
${listRow("9000001", "架空　　一郎", "かくう　いちろう", "架空", "比例", "令和10年7月25日")}
${listRow("9000002", "見本　はなこ[見本　　花子]", "みほん　はなこ", "架空", "鳥取・島根", "令和13年7月28日")}
${listRow("9000003", "試験　　次郎", "しけん　じろう", "無所属", "東京", "令和13年7月28日")}
</table>`;

const factionNames = `<table><tr><th>会派名</th><th>略称</th></tr>
<tr><td>架空党・無所属の会</td><td>架空</td></tr>
<tr><td>各派に属しない議員</td><td>無所属</td></tr>
<!-- <tr><td>昔の会派</td><td>昔</td></tr> -->
</table>`;

const countRow = (label: string, cells: string[]) =>
  `<tr><th id="b0">${label}</th>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
const factionCounts = `<p>令和8年12月8日現在&nbsp;</p>
<table class="list" summary="会派別所属議員数">
<tr><th colspan="2">&nbsp;</th><th colspan="3">令和10年7月25日任期満了</th><th colspan="3">令和13年7月28日任期満了</th></tr>
${countRow("架空党・無所属の会", ["2(1)", "1(0)", "0(0)", "1(0)", "0(0)", "1(1)", "1(1)"])}
${countRow("各派に属しない議員", ["1(0)", "0(0)", "0(0)", "0(0)", "0(0)", "1(0)", "1(0)"])}
${countRow("合計", ["3(1)", "1(0)", "0(0)", "1(0)", "0(0)", "2(1)", "2(1)"])}
${countRow("欠員", ["1", "0", "1", "1", "0", "0", "0"])}
${countRow("総定数", ["4", "1", "1", "2", "0", "2", "2"])}
</table>`;

const officers = `<p>令和8年12月8日現在</p><table summary="参議院役員等一覧">
<tr><th id="a01" colspan="2">議長</th><td><a href="../profile/9000003.htm">試験　　次郎</a></td><td>無所属</td><td>&nbsp;</td></tr>
<tr><th id="b03" rowspan="1">常任委員長</th><th id="a03">内閣委員長</th><td><a href="../profile/9000001.htm">架空　　一郎</a></td><td>架　空</td><td>&nbsp;</td></tr>
</table>`;

const profile = (o: {
  name: string;
  faction: string;
  kind?: string;
  from: string;
  years: string;
  times: number;
  term: string;
  career: string;
}) => `<div id="contents"><div id="profile-data">
<h1 class="profile-name">${o.name}</h1>
<dl class="profile-detail"><dt>所属会派</dt><dd>${o.faction}</dd></dl>
<dl class="profile-detail"><dt>選挙種類／選挙区・比例区／当選年／当選回数／任期満了</dt><dd>${o.kind ?? "通常選挙"}／${o.from}／${o.years}／当選 ${o.times} 回／${o.term}</dd></dl>
<dl class="profile-detail"><dt>参議院における役職等一覧</dt><dd>令和8年12月8日現在<br>内閣委員会<br></dd></dl>
</div><p class="profile2">${o.career}</p></div>`;
const profiles: Record<string, string> = {
  "9000001": profile({
    name: "架空　一郎（かくう　いちろう）",
    faction: "架空党・無所属の会",
    from: "比例代表選出",
    years: "令和4年",
    times: 1,
    term: "令和10年7月25日",
    career: "　昭和５０年９月架空県生まれ。架空大学卒業、通商産業省入省。",
  }),
  "9000002": profile({
    name: "見本　はなこ（みほん　はなこ）",
    faction: "架空党・無所属の会",
    from: "選挙区（鳥取県・島根県）選出",
    years: "平成31年、令和7年",
    times: 2,
    term: "令和13年7月28日",
    career: "　見本県出身。会社員。",
  }),
  "9000003": profile({
    name: "試験　次郎（しけん　じろう）",
    faction: "各派に属しない議員",
    from: "選挙区（東京都）選出",
    years: "令和7年",
    times: 1,
    term: "令和13年7月28日",
    career: "　１９６０年１月２日架空市に生まれる。",
  }),
};

describe("参議院のサイトのページを読む", () => {
  it("議員情報のページから、議員一覧などのページをリンクの名前で探す", () => {
    const pages = findMemberPages(index, `${O}/jpn/gikai/giin_index.html`);
    expect(pages.list).toBe(GIIN);
    expect(pages.factionNames).toBe(`${O}/japanese/joho1/kousei/giin/kaiha/kaiha222.htm`);
    expect(() => findMemberPages(index.replace("参議院会派名一覧", "会派"), GIIN)).toThrow(
      /参議院会派名一覧/,
    );
  });

  it("議員一覧：氏名は通称（本名「[…]」は読まない）、選挙区・任期満了・紹介ページ", () => {
    const l = parseCouncillorList(list, GIIN);
    expect(l.asOf).toBe("2026-12-08");
    expect(l.members).toHaveLength(3);
    expect(l.members[1]).toEqual({
      name: "見本 はなこ",
      nameKana: "みほん はなこ",
      factionShort: "架空",
      district: "鳥取・島根",
      termEnds: "2031-07-28",
      profileUrl: `${O}/japanese/joho1/kousei/giin/profile/9000002.htm`,
    });
    expect(listedName("見本　はなこ[見本　　花子]")).toBe("見本 はなこ");
    // 読めないときの文に、氏名の欄（本名）を入れない（取り込みのログは公開される）
    const broken = list.replace("見本　はなこ[見本　　花子]", "見本　はなこ[見本　　花子");
    expect(() => parseCouncillorList(broken, GIIN)).toThrow(
      /議員一覧の2行目（\.\.\/profile\/9000002\.htm）：氏名の欄を読めません/,
    );
    try {
      parseCouncillorList(broken, GIIN);
    } catch (e) {
      expect(String(e)).not.toMatch(/花子/);
    }
  });

  it("会派名一覧：コメントに残された古い会派は読まない", () => {
    expect(parseFactionNames(factionNames).map((f) => f.shortName)).toEqual(["架空", "無所属"]);
  });

  it("会派別所属議員数一覧：任期満了ごとの比例・選挙区の人数。合計・欠員・総定数と合わなければ止める", () => {
    const fc = parseCouncillorFactionCounts(factionCounts);
    expect(fc).toMatchObject({
      asOf: "2026-12-08",
      total: 3,
      totalWomen: 1,
      vacancies: 1,
      seats: 4,
    });
    expect(fc.factions[0]?.byTerm["2031-07-28"]).toEqual({ pr: 0, district: 1, total: 1 });
    expect(() => parseCouncillorFactionCounts(factionCounts.replace("3(1)", "4(1)"))).toThrow(
      /合いません/,
    );
  });

  it("役員等一覧：議長・副議長だけを読む", () => {
    const o = parseOfficers(officers, `${O}/japanese/joho1/kousei/giin/222/yakuin.htm`);
    expect(o.officers).toEqual([
      { title: "議長", profileUrl: `${O}/japanese/joho1/kousei/giin/profile/9000003.htm` },
    ]);
  });

  it("紹介ページ：選挙の欄と、経歴の文章の生年・府省庁（文章そのものは返さない）", () => {
    const p = parseCouncillorProfile(profiles["9000001"] ?? "", "x");
    expect(p).toEqual({
      name: "架空 一郎",
      nameKana: "かくう いちろう",
      factionName: "架空党・無所属の会",
      electionKind: "通常選挙",
      electedFrom: "比例代表選出",
      electedYears: [2022],
      timesElected: 1,
      termEnds: "2028-07-25",
      birth: { date: "1975-09", wording: "born" },
      ministries: ["通商産業省"],
    });
    expect(parseCouncillorProfile(profiles["9000002"] ?? "", "x").birth).toBeNull();
    // 経歴の文章はあるが府省庁の記載がない（空）／経歴の文章がない（null。確かめられない）
    expect(parseCouncillorProfile(profiles["9000002"] ?? "", "x").ministries).toEqual([]);
    const noCareer = (profiles["9000002"] ?? "").replace(/<p class="profile2">[^<]*<\/p>/, "");
    expect(noCareer).not.toContain("profile2");
    expect(parseCouncillorProfile(noCareer, "x").ministries).toBeNull();
    expect(
      parseCouncillorProfile(
        (profiles["9000002"] ?? "").replace("　見本県出身。会社員。", "　"),
        "x",
      ).ministries,
    ).toBeNull();
    expect(parseElectedYears("平成31年、令和元年")).toEqual([2019, 2019]);
    // 元号は前と同じなら書かれない
    expect(parseElectedYears("平成19年、28年、令和4年")).toEqual([2007, 2016, 2022]);
    expect(() => parseElectedYears("28年")).toThrow(/当選年/);
  });

  it("生年は、漢数字（衆議院）でも算用数字（参議院）でも同じに読む", () => {
    expect(birthFromCareer("昭和五十年九月架空県生まれ")).toEqual({
      date: "1975-09",
      wording: "born",
    });
    expect(birthFromCareer("昭和50年9月架空県生まれ")).toEqual({
      date: "1975-09",
      wording: "born",
    });
    expect(birthFromCareer("1960年1月2日架空市に生まれる")).toEqual({
      date: "1960-01-02",
      wording: "born",
    });
  });

  it("委員会・調査会・審査会のページから、委員名簿のページを読む（小委員会は読まない）", () => {
    const iin = `<h2>常任委員会</h2>
<details><summary><div>内閣委員会</div></summary><ul>
<li><a href="/japanese/joho1/kousei/konkokkai/current/list/l0063.htm">委員名簿</a></li>
<li><a href="/japanese/joho1/kousei/gian/222/iinkai/i0063.htm">議案情報</a></li></ul></details>
<details><summary><div>議院運営委員会</div></summary><ul>
<li><a href="/japanese/joho1/kousei/konkokkai/current/list/l0029.htm">委員名簿</a></li>
<li><a href="/jpn/gikai/kon_kokkai/giun-shomusho.html">庶務関係小委員会 委員名簿</a></li></ul></details>
<h2>特別委員会</h2>
<details><summary><div>架空問題に関する特別委員会</div></summary><ul>
<li><a href="/japanese/joho1/kousei/konkokkai/current/list/l0999.htm">委員名簿</a></li></ul></details>`;
    const base = `${O}/jpn/gikai/kon_kokkai/iin.html`;
    expect(parseCommitteeIndex(iin, base).map((c) => [c.name, c.kind])).toEqual([
      ["内閣委員会", "standing"],
      ["議院運営委員会", "standing"],
      ["架空問題に関する特別委員会", "special"],
    ]);
    // 国会の閉会でなくなった委員会には、名前の後ろに注が付く
    const noted = iin.replace(
      "<div>架空問題に関する特別委員会</div>",
      "<div>架空問題に関する特別委員会<br>注　第222回国会閉会と同時に消滅</div>",
    );
    const parsed = parseCommitteeIndex(noted, base);
    expect(parsed.map((c) => [c.name, c.endedWithSession])).toEqual([
      ["内閣委員会", undefined],
      ["議院運営委員会", undefined],
      ["架空問題に関する特別委員会", 222],
    ]);
    // 特別委員会は、名簿のリンクがなくても止めない。常任委員会なら止める
    const link = /<li><a href="[^"]*l0999\.htm">委員名簿<\/a><\/li>/;
    expect(parseCommitteeIndex(noted.replace(link, ""), base)[2]).toEqual({
      name: "架空問題に関する特別委員会",
      kind: "special",
      url: null,
      endedWithSession: 222,
    });
    expect(parseCommitteeIndex(iin.replace(link, ""), base)[2]?.url).toBeNull();
    expect(() =>
      parseCommitteeIndex(
        iin.replace(/<li><a href="[^"]*l0063\.htm">委員名簿<\/a><\/li>/, ""),
        base,
      ),
    ).toThrow("「内閣委員会」の委員名簿のリンクが 0 個");
    const cho = `<details><summary>架空に関する調査会</summary><a href="/japanese/joho1/kousei/konkokkai/current/list/l0804.htm">委員名簿</a></details><h2>調査会について</h2>`;
    expect(parseResearchIndex(cho, base)).toEqual([
      {
        name: "架空に関する調査会",
        kind: "research",
        url: `${O}/japanese/joho1/kousei/konkokkai/current/list/l0804.htm`,
      },
    ]);
    expect(
      parseCouncilIndex(
        `<a href="/japanese/joho1/kousei/konkokkai/current/list/l0905.htm">委員名簿</a>`,
        base,
      ).name,
    ).toBeNull();
  });

  it("委員名簿：役職（空欄は委員）・紹介ページ・会派の略称", () => {
    const roster = `<h3 class="ta_l">参議院内閣委員会</h3><p class="ta_r">令和8年12月8日現在&nbsp;</p>
<table summary="参議院内閣委員会名簿"><table summary="参議院内閣委員会名簿">
<tr><th>役職</th><th>氏名</th><th>会派（略称）</th><th>&nbsp;</th></tr>
<tr><td>委員長</td><td><a href="../../../giin/profile/9000001.htm">架空　　一郎</a></td><td>（架空）</td><td>&nbsp;</td></tr>
<tr><td>&nbsp;</td><td><a href="../../../giin/profile/9000002.htm">見本　はなこ</a></td><td>（架空）</td><td>&nbsp;</td></tr>
</table>`;
    const url = `${O}/japanese/joho1/kousei/konkokkai/current/list/l0063.htm`;
    const r = parseCouncillorRoster(roster, url);
    expect(r.name).toBe("内閣委員会");
    expect(r.members.map((m) => [m.title, m.profileUrl.slice(-12), m.factionShort])).toEqual([
      ["委員長", "/9000001.htm", "架空"],
      ["委員", "/9000002.htm", "架空"],
    ]);
  });
});

// ---- 組み立て ----
const fetched = <T>(url: string, parsed: T): Fetched<T> => ({
  url,
  parsed,
  raw: { path: "data/raw/x", sha256: "0".repeat(64) },
  retrievedOn: "2026-12-09",
});
const districts = [
  { id: "sangiin-13", kind: "councillor-prefectural", name: "東京都選挙区" },
  { id: "sangiin-31-32", kind: "councillor-prefectural", name: "鳥取県・島根県選挙区" },
  { id: "sangiin-national", kind: "councillor-national-pr", name: "比例代表（全国）" },
] as District[];
const elections = [
  { id: "election-sangiin-26", chamberId: "kokkai-sangiin", kind: "regular", date: "2022-07-10" },
  { id: "election-sangiin-27", chamberId: "kokkai-sangiin", kind: "regular", date: "2025-07-20" },
] as Election[];

function input(over: { profiles?: Record<string, string> } = {}) {
  const l = parseCouncillorList(list, GIIN);
  const ps = { ...profiles, ...over.profiles };
  return {
    list: fetched(GIIN, l),
    factionNames: fetched("fn", parseFactionNames(factionNames)),
    factionCounts: fetched("fc", parseCouncillorFactionCounts(factionCounts)),
    officers: fetched("of", parseOfficers(officers, GIIN)),
    profiles: new Map(
      l.members.map((m) => [
        m.profileUrl,
        fetched(
          m.profileUrl,
          parseCouncillorProfile(ps[m.profileUrl.slice(-11, -4)] ?? "", m.profileUrl),
        ),
      ]),
    ),
    districts,
    elections,
    prev: { lastPersonNumber: 465, people: [], memberships: [], factions: [], roles: [] },
    factionSlugs: { "架空党・無所属の会": "kaku" },
  };
}

describe("参議院の議員を組み立てる", () => {
  it("経歴の文章がない紹介ページは、元官僚を「非該当」ではなく「データなし」にする", () => {
    const noCareer = (profiles["9000002"] ?? "").replace("　見本県出身。会社員。", "");
    const b = buildSangiinMembers(input({ profiles: { ...profiles, "9000002": noCareer } }));
    expect(b.problems).toEqual([]);
    expect(b.people[1]?.exBureaucrat).toEqual({
      value: null,
      sourceId: SANGIIN_SOURCE_IDS.profile("m467"),
      note: "議員の紹介ページに経歴の記載がない",
    });
  });

  it("人・在職・会派・議長を作り、ID は衆議院の続きから付ける", () => {
    const b = buildSangiinMembers(input());
    expect(b.problems).toEqual([]);
    expect(b.people.map((p) => p.id)).toEqual(["m466", "m467", "m468"]);
    expect(b.lastPersonNumber).toBe(468);
    expect(
      b.memberships.map((m) => [m.electionId, m.districtId.value, m.electedVia.value]),
    ).toEqual([
      ["election-sangiin-26", "sangiin-national", "pr"],
      ["election-sangiin-27", "sangiin-31-32", "district"],
      ["election-sangiin-27", "sangiin-13", "district"],
    ]);
    // 当選した年（決定事項39）。出典は当選回数と同じ、議員個人の紹介ページ
    expect(b.memberships[0]?.electedIn).toEqual({
      value: [{ year: 2022 }],
      sourceId: b.memberships[0]?.timesElected.sourceId,
    });
    // 通常選挙の議員の在職の始まりは、任期満了の日の6年前の翌日（選挙の日ではない）
    expect(b.memberships.map((m) => m.from)).toEqual(["2022-07-26", "2025-07-29", "2025-07-29"]);
    expect(termStart("2028-07-25")).toBe("2022-07-26");
    // 項目の並びはスキーマで読み直したときと同じ（違うと、前回のまま進む晩や政治資金の取り込みで、在職のファイル全体が差分に出る）
    for (const m of b.memberships)
      expect(JSON.stringify(m)).toBe(JSON.stringify(Membership.parse(m)));
    expect(b.factions.map((f) => [f.id, f.shortName, f.colorToken])).toEqual([
      ["sangiin-kaku", "架空", "c1"],
      ["sangiin-independent", "無所属", "neutral"],
    ]);
    expect(b.roles.map((r) => [r.title, r.personId])).toEqual([["議長", "m468"]]);
    // 出典は参議院ホームページのコンテンツだと分かる発行者（決定事項32）
    expect(new Set(b.sources.map((s) => s.publisher))).toEqual(new Set(["参議院ホームページ"]));
    expect(b.people[0]?.exBureaucrat.value?.organizations).toEqual(["通商産業省"]);
    expect(b.people[1]?.exBureaucrat).toMatchObject({
      value: { isExBureaucrat: false, organizations: [] },
      note: "経歴に、府省庁で職員として勤務した記載がない",
    });
    expect(b.people[1]?.birthDate).toMatchObject({ value: null, note: "生年の記載がない" });
    expect(b.people[2]?.birthDate.value).toBe("1960-01-02");
    expect(b.personIdByProfileUrl.get(`${O}/japanese/joho1/kousei/giin/profile/9000002.htm`)).toBe(
      "m467",
    );
    expect(b.sources.some((s) => s.id === SANGIIN_SOURCE_IDS.profile("m466"))).toBe(true);
  });

  it("比例の繰上補充・選挙区の補欠選挙は、在職の始まりを一覧で確かめた日にして注記する（2026-12-09 の決定）", () => {
    const b = buildSangiinMembers(
      input({
        profiles: {
          "9000001": (profiles["9000001"] ?? "")
            .replace("通常選挙", "繰上補充")
            .replace("令和4年", "令和6年"),
          "9000003": (profiles["9000003"] ?? "").replace("通常選挙", "補欠選挙"),
        },
      }),
    );
    expect(b.problems).toEqual([]);
    const [pr, , by] = b.memberships;
    expect(pr).toMatchObject({
      electionId: "election-sangiin-26",
      from: "2026-12-08",
      electedVia: { value: "pr-replacement" },
    });
    expect(pr?.electedVia.note).toMatch(
      /^繰上補充（2024年）。在職の始まりの日は、議員になった日ではなく、参議院の議員一覧（2026-12-08現在）で確かめた日$/,
    );
    expect(by).toMatchObject({
      electionId: null,
      from: "2026-12-08",
      electedVia: { value: "district" },
    });
    expect(by?.electedVia.note).toMatch(/^補欠選挙で当選（2025年）/);
  });

  it("当選した年を取り込む前の記録から作った日は、在職にも中身のハッシュにも入れない（決定事項39）", () => {
    const x = input();
    const url = [...x.profiles.keys()][0] as string;
    const p = x.profiles.get(url) as Fetched<CouncillorProfile>;
    x.profiles.set(url, { ...p, parsed: { ...p.parsed, electedYears: [] }, fromPrevious: true });
    const b = buildSangiinMembers(x);
    expect(b.memberships[0]).not.toHaveProperty("electedIn");
    expect(b.memberships[1]).toHaveProperty("electedIn");
    const before = { ...p.parsed, electedYears: [] };
    const { birth, ministries, termEnds, timesElected } = p.parsed;
    expect(councillorProfileDigest(before)).toBe(
      createHash("sha256")
        .update(JSON.stringify({ birth: birth?.date ?? null, ministries, termEnds, timesElected }))
        .digest("hex"),
    );
    expect(councillorProfileDigest(p.parsed)).not.toBe(councillorProfileDigest(before));
    // 取り込んだあとは、取得しない日も同じハッシュになる
    const all = buildSangiinMembers(input());
    for (const [i, m] of input().list.parsed.members.entries()) {
      const [person, ms] = [all.people[i], all.memberships[i]];
      if (!person || !ms) throw new Error("fixture");
      const times = ms.timesElected.value ?? 0;
      const source = all.sources.find((s) => s.id === ms.timesElected.sourceId);
      expect(councillorProfileDigest(previousCouncillorProfile(m, person, ms, times, "会派"))).toBe(
        source?.raw?.contentSha256,
      );
    }
  });

  it("ほかの選挙種類、プロフィールと一覧の食い違いは止める", () => {
    const b = buildSangiinMembers(
      input({
        profiles: {
          "9000002": (profiles["9000002"] ?? "").replace("通常選挙", "繰上補充"),
          "9000003": (profiles["9000003"] ?? "").replace("東京都", "神奈川県"),
        },
      }),
    );
    expect(b.problems.join("\n")).toMatch(/選挙種類が「繰上補充」：見本 はなこ/);
    expect(b.problems.join("\n")).toMatch(/選出が一覧の選挙区と合わない/);
  });

  it("前回の人とふりがな＋生年月で突き合わせて ID を引き継ぐ", () => {
    const first = buildSangiinMembers(input());
    const again = buildSangiinMembers({
      ...input(),
      prev: {
        lastPersonNumber: 500,
        people: first.people,
        memberships: first.memberships,
        factions: first.factions,
        roles: first.roles,
      },
    });
    expect(again.problems).toEqual([]);
    expect(again.people.map((p) => p.id)).toEqual(["m466", "m467", "m468"]);
    expect(again.lastPersonNumber).toBe(500);
  });

  it("会派が変わった日は「〇日現在」。それが前の版の取得日より前なら、今回の取得日で決める", () => {
    const first = buildSangiinMembers(input());
    const run = (asOf: string, retrievedAt: string) => {
      const next = {
        ...input(),
        prev: {
          lastPersonNumber: first.lastPersonNumber,
          people: first.people,
          memberships: first.memberships.map((m) => ({
            ...m,
            affiliations: m.affiliations.map((a) => ({
              ...a,
              value: a.value ? { ...a.value, factionId: "sangiin-mae" } : null,
            })),
          })),
          factions: first.factions,
          sources: first.sources.map((s) => ({ ...s, retrievedAt })),
        },
      };
      next.list.parsed = { ...next.list.parsed, asOf };
      next.factionCounts.parsed = { ...next.factionCounts.parsed, asOf };
      return buildSangiinMembers(next).memberships[0]?.affiliations;
    };
    // 取得日は 2026-12-09（fetched）
    const fresh = run("2026-12-20", "2026-12-09");
    expect(fresh?.map((a) => [a.value?.from, a.value?.to])).toEqual([
      ["2026-12-08", "2026-12-19"],
      ["2026-12-20", null],
    ]);
    const stale = run("2026-11-01", "2026-12-08");
    expect(stale?.map((a) => [a.value?.from, a.value?.to])).toEqual([
      ["2026-12-08", "2026-12-08"],
      ["2026-12-09", null],
    ]);
    expect(stale?.[1]?.note).toContain("参議院の議員一覧（2026-12-09取得）");
  });

  it("会派がなくなったら、登録がなければ止める。登録があれば、前の日までの会派として残す", () => {
    const first = buildSangiinMembers(input());
    const gone = {
      ...(first.factions[0] as Faction),
      id: "sangiin-mae",
      slug: "mae",
      name: "前党",
    };
    /** 会派に属さない3人目（m468）が、前の晩は「前党」にいた */
    const run = (over: { ended?: string[]; profileFaction?: string }) => {
      const base = input({
        profiles: {
          "9000003": (profiles["9000003"] ?? "").replace(
            /(所属会派<\/dt><dd>)[^<]*/,
            `$1${over.profileFaction ?? "前党"}`,
          ),
        },
      });
      base.list.parsed = { ...base.list.parsed, asOf: "2026-12-20" };
      base.factionCounts.parsed = { ...base.factionCounts.parsed, asOf: "2026-12-20" };
      return buildSangiinMembers({
        ...base,
        endedFactions: new Set(over.ended ?? []),
        prev: {
          lastPersonNumber: first.lastPersonNumber,
          people: first.people,
          memberships: first.memberships.map((m) =>
            m.personId === "m468"
              ? {
                  ...m,
                  affiliations: m.affiliations.map((a) => ({
                    ...a,
                    value: a.value ? { ...a.value, factionId: "sangiin-mae" } : null,
                  })),
                }
              : m,
          ),
          factions: [...first.factions, gone],
          roles: first.roles,
          sources: first.sources,
        },
      });
    };
    expect(run({}).problems).toEqual([
      expect.stringContaining("前回あった会派「前党」が会派別所属議員数一覧にない"),
      expect.stringContaining("会派が一覧（各派に属しない議員）とプロフィール（前党）で違う"),
    ]);

    // 紹介ページの会派の欄が前のままでも、所属は一覧のほうを使う
    const b = run({ ended: ["前党"] });
    expect(b.problems).toEqual([]);
    const closed = b.factions.find((f) => f.id === "sangiin-mae");
    expect(closed?.validTo).toBe("2026-12-19");
    expect(b.sources.map((s) => s.id)).toEqual(
      expect.arrayContaining([closed?.sourceId, closed?.womenCount?.sourceId]),
    );
    expect(closed?.sourceId).not.toBe(gone.sourceId);
    const ms = b.memberships.find((m) => m.personId === "m468");
    expect(ms?.affiliations.map((a) => [a.value?.factionId, a.value?.to])).toEqual([
      ["sangiin-mae", "2026-12-19"],
      ["sangiin-independent", null],
    ]);
    expect(b.notes).toEqual([expect.stringContaining("2026-12-19 までの会派として残した")]);
    // 登録した会派のほかの食い違いは、これまでどおり止める
    expect(run({ ended: ["前党"], profileFaction: "別の党" }).problems).toEqual([
      expect.stringContaining("プロフィール（別の党）で違う"),
    ]);

    // 次の晩も、なくなった会派の記録と出典を引き継ぐ（登録を外しても止まらない）
    const next = buildSangiinMembers({
      ...input(),
      prev: {
        lastPersonNumber: b.lastPersonNumber,
        people: b.people,
        memberships: b.memberships,
        factions: b.factions,
        roles: b.roles,
        sources: b.sources,
      },
    });
    expect(next.problems).toEqual([]);
    expect(next.notes).toEqual([]);
    expect(next.factions.find((f) => f.id === "sangiin-mae")).toEqual(closed);
    expect(next.sources.some((s) => s.id === closed?.sourceId)).toBe(true);
  });

  it("会派名一覧の更新が遅れていたら、1つに決まるときだけ略称を議員一覧から補う", () => {
    const base = input();
    const names = base.factionNames.parsed;
    const late = {
      ...base,
      factionNames: { ...base.factionNames, parsed: names.filter((f) => f.shortName !== "架空") },
    };
    const b = buildSangiinMembers(late);
    expect(b.problems).toEqual([]);
    const f = b.factions.find((x) => x.name === "架空党・無所属の会");
    expect([f?.shortName, f?.sourceId]).toEqual(["架空", "src-sangiin-kaiha-giinsu"]);
    expect(b.notes).toEqual([expect.stringContaining("略称「架空」を議員一覧から補った")]);

    // 人数が合わない、または2つ以上載っていなければ、決めない
    const counts = [{ name: "甲の会", members: 2 }];
    const m = (...s: string[]) => s.map((factionShort) => ({ factionShort }));
    expect(shortNameFromList(counts, new Map(), m("甲", "甲"))?.shortName).toBe("甲");
    expect(shortNameFromList(counts, new Map(), m("甲"))).toBeNull();
    expect(shortNameFromList(counts, new Map(), m("甲", "甲", "乙"))).toBeNull();
    expect(
      shortNameFromList(
        [...counts, { name: "乙の会", members: 1 }],
        new Map(),
        m("甲", "甲", "乙"),
      ),
    ).toBeNull();
    const none = buildSangiinMembers({
      ...base,
      factionNames: { ...base.factionNames, parsed: [] },
    });
    expect(none.problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("参議院会派名一覧にない（略称が分からない）"),
      ]),
    );
  });

  it("紹介ページの会派の欄が前の会派のままなら、議員一覧のほうを使って知らせる", () => {
    const first = buildSangiinMembers(input());
    const past = (id: string, name: string): Faction => ({
      ...(first.factions[0] as Faction),
      id,
      slug: id.replace("sangiin-", ""),
      name,
    });
    /** 1人目（m466）は、前の晩まで「前党」にいて、いまは「架空党・無所属の会」 */
    const run = (profileFaction: string, ended: string[] = ["前党"], from = "sangiin-mae") => {
      const base = input({
        profiles: {
          "9000001": (profiles["9000001"] ?? "").replace(
            /(所属会派<\/dt><dd>)[^<]*/,
            `$1${profileFaction}`,
          ),
        },
      });
      // いまもある会派「今党」（いまの議員は0人）
      const counts = base.factionCounts.parsed;
      const zero = { pr: 0, district: 0, total: 0 };
      return buildSangiinMembers({
        ...base,
        factionNames: {
          ...base.factionNames,
          parsed: [...base.factionNames.parsed, { name: "今党", shortName: "今" }],
        },
        factionCounts: {
          ...base.factionCounts,
          parsed: {
            ...counts,
            factions: [
              ...counts.factions,
              {
                name: "今党",
                members: 0,
                women: 0,
                byTerm: Object.fromEntries(
                  Object.keys(counts.factions[0]?.byTerm ?? {}).map((t) => [t, zero]),
                ),
              },
            ],
          },
        },
        factionSlugs: { ...base.factionSlugs, 今党: "ima" },
        endedFactions: new Set(ended),
        prev: {
          lastPersonNumber: first.lastPersonNumber,
          people: first.people,
          memberships: first.memberships.map((m) =>
            m.personId === "m466"
              ? {
                  ...m,
                  affiliations: m.affiliations.map((x) => ({
                    ...x,
                    value: x.value ? { ...x.value, factionId: from } : null,
                  })),
                }
              : m,
          ),
          factions: [
            ...first.factions,
            past("sangiin-ima", "今党"),
            ...(from === "sangiin-mae" ? [past("sangiin-mae", "前党")] : []),
          ],
          sources: first.sources,
        },
      });
    };
    for (const name of ["前党", "各派に属しない議員"]) {
      const b = run(name);
      expect(b.problems).toEqual([]);
      expect(b.memberships[0]?.affiliations.at(-1)?.value?.factionId).toBe("sangiin-kaku");
      expect(b.notes).toContainEqual(expect.stringContaining(`（m466）「${name}」`));
    }
    // いまもある会派から移った議員、会派に属していなかった議員（紹介ページには略称で書かれることもある）
    for (const [from, name] of [
      ["sangiin-ima", "今党"],
      ["sangiin-independent", "各派に属しない議員"],
      ["sangiin-independent", "無所属"],
    ] as const) {
      const b = run(name, [], from);
      expect(b.problems).toEqual([]);
      expect(b.memberships[0]?.affiliations.at(-1)?.value?.factionId).toBe("sangiin-kaku");
      expect(b.notes).toContainEqual(expect.stringContaining(`（m466）「${name}」`));
    }
    // 前の会派でない名前と、なくなったと登録していない会派は、これまでどおり止める
    expect(run("別の党").problems).toEqual([expect.stringContaining("（別の党）で違う")]);
    expect(run("前党", []).problems).toContainEqual(expect.stringContaining("（前党）で違う"));
  });

  it("一覧の「〇日現在」が古いまま名前が消えたら、今回の取得日で終わらせる", () => {
    const first = buildSangiinMembers(input());
    const ended = (retrievedAt: string) => {
      const next = {
        ...input(),
        prev: {
          lastPersonNumber: first.lastPersonNumber,
          people: first.people,
          memberships: first.memberships,
          factions: first.factions,
          sources: first.sources.map((s) => ({ ...s, retrievedAt })),
        },
      };
      next.list.parsed = { ...next.list.parsed, members: next.list.parsed.members.slice(0, 2) };
      next.list.retrievedOn = "2026-12-20";
      return buildSangiinMembers(next).departed[0];
    };
    expect(ended("2026-12-15")).toMatchObject({
      to: "2026-12-19",
      end: { note: expect.stringContaining("（2026-12-20取得）") },
    });
    expect(ended("2026-12-08")?.end?.note).toContain("（2026-12-08現在）");
  });

  it("一覧から外れた議員の在職を終わらせ、役員等一覧にまだ残っていても止めない（決定事項35）", () => {
    const first = buildSangiinMembers(input());
    const prev = {
      lastPersonNumber: first.lastPersonNumber,
      people: first.people,
      memberships: first.memberships,
      factions: first.factions,
      roles: first.roles,
      sources: first.sources,
    };
    const next = { ...input(), prev };
    // 3人目（議長。会派に属さない議員）が一覧と人数の表から外れ、役員等一覧だけが前のまま
    next.list.parsed = { asOf: "2026-12-16", members: next.list.parsed.members.slice(0, 2) };
    const fc = next.factionCounts.parsed;
    next.factionCounts.parsed = {
      ...fc,
      asOf: "2026-12-16",
      total: fc.total - 1,
      vacancies: fc.vacancies + 1,
      factions: fc.factions.map((f) =>
        f.name === "各派に属しない議員"
          ? {
              ...f,
              byTerm: Object.fromEntries(
                Object.keys(f.byTerm).map((k) => [k, { pr: 0, district: 0 }]),
              ) as typeof f.byTerm,
            }
          : f,
      ),
    };
    const b = buildSangiinMembers(next);
    expect(b.problems).toEqual([]);
    expect(b.memberships.map((m) => m.personId)).toEqual(["m466", "m467"]);
    expect(b.departed).toMatchObject([
      {
        id: "ms-m468-sangiin",
        to: "2026-12-15",
        end: {
          sourceId: SANGIIN_SOURCE_IDS.list,
          note: "議員でなくなった日ではなく、参議院の議員一覧（2026-12-16現在）に載っていないことを確かめた日の前日",
        },
      },
    ]);
    expect(b.roles).toEqual([]);
    expect(b.notes).toEqual([
      expect.stringContaining("参議院役員等一覧の議長は、議員一覧にいない"),
    ]);
    // 前回のデータにもいない人なら、これまでどおり止める
    const unknown = buildSangiinMembers({ ...next, prev: { ...prev, sources: [] } });
    expect(unknown.problems).toEqual([expect.stringContaining("議長が議員一覧にいない")]);
  });

  it("選挙区の名前をそろえる", () => {
    expect(councillorDistrictKey("鳥取県・島根県選挙区")).toBe("鳥取・島根");
    expect(councillorDistrictKey("北海道選挙区")).toBe("北海道");
    expect(councillorDistrictKey("東京都")).toBe("東京");
    // 「京都」の「都」は除かない（都道府県の正式な名前のときだけ除く）
    expect(councillorDistrictKey("京都")).toBe("京都");
    expect(councillorDistrictKey("京都府選挙区")).toBe("京都");
  });
});

describe("参議院の委員会を組み立てる", () => {
  const url = `${O}/japanese/joho1/kousei/konkokkai/current/list/l0063.htm`;
  const roster = fetched(url, {
    name: "内閣委員会",
    asOf: "2026-12-08",
    members: [
      { title: "委員長", profileUrl: "p1", name: "架空 一郎", factionShort: "架空" },
      { title: "委員", profileUrl: "p9", name: "名簿 だけ", factionShort: "架空" },
    ],
  });
  const build = (readings: Record<string, string>, formerProfileUrls = new Set<string>()) =>
    buildSangiinCommittees({
      indexes: [fetched("i", [{ name: "内閣委員会", kind: "standing" as const, url }])],
      rosters: new Map([[url, roster]]),
      personIdByProfileUrl: new Map([["p1", "m466"]]),
      formerProfileUrls,
      prevRoles: [],
      readings,
    });

  it("委員会と役職を作り、議員一覧にいない名簿の議員は止める", () => {
    const b = build({ 内閣委員会: "ないかく" });
    expect(b.committees).toMatchObject([{ id: "sangiin-naikaku", kind: "standing" }]);
    expect(b.roles.map((r) => [r.id, r.title])).toEqual([["role-sangiin-naikaku-m466", "委員長"]]);
    expect(b.problems).toEqual([
      expect.stringMatching(/参議院の議員一覧にいない：内閣委員会「名簿 だけ」/),
    ]);
  });

  it("議員一覧から外れた議員が名簿に残っているだけなら、止めずに知らせる（決定事項35）", () => {
    const b = build({ 内閣委員会: "ないかく" }, new Set(["p9"]));
    expect(b.problems).toEqual([]);
    expect(b.roles.map((r) => r.personId)).toEqual(["m466"]);
    expect(b.notes).toEqual([expect.stringContaining("「名簿 だけ」が残っている")]);
  });

  it("国会の閉会でなくなったと注のある委員会は、載せずに知らせる", () => {
    const ended = {
      indexes: [
        fetched("i", [
          { name: "内閣委員会", kind: "standing" as const, url },
          { name: "架空特別委員会", kind: "special" as const, url: "x", endedWithSession: 222 },
        ]),
      ],
      rosters: new Map([[url, roster]]),
      personIdByProfileUrl: new Map([
        ["p1", "m466"],
        ["p9", "m467"],
      ]),
      readings: { 内閣委員会: "ないかく", 架空特別委員会: "かくう" },
    };
    const prevRoles = [{ orgId: `sangiin-${kanaToRomajiSlug("かくう")}` }] as Role[];
    const b = buildSangiinCommittees({ ...ended, prevRoles });
    expect(b.problems).toEqual([]);
    expect(b.committees.map((c) => c.name)).toEqual(["内閣委員会"]);
    expect(b.notes).toEqual([
      expect.stringMatching(/「架空特別委員会」.*第222回国会閉会と同時に消滅/),
    ]);
    // 注は毎晩あるので、知らせるのは委員を載せていた次の晩だけ
    const next = buildSangiinCommittees({ ...ended, prevRoles: b.roles });
    expect(next.notes).toEqual([]);
    expect(next.committees.map((c) => c.name)).toEqual(["内閣委員会"]);
  });

  it("注がなく、委員名簿のリンクもない特別委員会は、載せずに毎晩知らせる", () => {
    const listed = [
      { name: "内閣委員会", kind: "standing" as const, url },
      { name: "架空特別委員会", kind: "special" as const, url: null },
    ];
    const input = {
      indexes: [fetched("i", listed)],
      rosters: new Map([[url, roster]]),
      personIdByProfileUrl: new Map([
        ["p1", "m466"],
        ["p9", "m467"],
      ]),
      prevRoles: [],
      readings: { 内閣委員会: "ないかく", 架空特別委員会: "かくう" },
    };
    const b = buildSangiinCommittees(input);
    expect(b.problems).toEqual([]);
    expect(b.committees.map((c) => c.name)).toEqual(["内閣委員会"]);
    expect(b.notes).toEqual([expect.stringContaining("「架空特別委員会」は")]);
    // 2つ以上なら、ページの書き方が変わったとみて止める
    const two = [...listed, { name: "見本特別委員会", kind: "special" as const, url: null }];
    expect(buildSangiinCommittees({ ...input, indexes: [fetched("i", two)] }).problems).toEqual([
      expect.stringContaining("特別委員会が 2 つある"),
    ]);
  });

  it("読みがなの決まっていない委員会は止める", () => {
    expect(build({}).problems[0]).toMatch(/読みがなが決まっていない/);
  });
});

describe("参議院のサイトは日本時間の夜間（0時〜6時）にだけ取得する（決定事項32）", () => {
  it("日本時間で時刻を判断する", () => {
    expect(jstHour(new Date("2026-12-09T18:17:00Z"))).toBe(3);
    expect(sangiinFetchAllowed(new Date("2026-12-09T18:17:00Z"))).toBe(true); // 3時17分
    expect(sangiinFetchAllowed(new Date("2026-12-09T15:00:00Z"))).toBe(true); // 0時
    expect(sangiinFetchAllowed(new Date("2026-12-09T20:59:59Z"))).toBe(true); // 5時59分
    expect(sangiinFetchAllowed(new Date("2026-12-09T21:00:00Z"))).toBe(false); // 6時
    expect(sangiinFetchAllowed(new Date("2026-12-10T03:44:00Z"))).toBe(false); // 12時44分（遅れて始まった実行）
  });

  it("時間帯の外では、前回の参議院のデータのまま進む", () => {
    const b = buildSangiinMembers(input());
    const c = buildSangiinCommittees({
      indexes: [fetched("i", [{ name: "内閣委員会", kind: "standing" as const, url: "r" }])],
      rosters: new Map([
        [
          "r",
          fetched("r", {
            name: "内閣委員会",
            asOf: "2026-12-08",
            members: [
              {
                title: "委員長",
                profileUrl: [...b.personIdByProfileUrl.keys()][0] ?? "",
                name: "架空 一郎",
                factionShort: "架空",
              },
            ],
          }),
        ],
      ]),
      personIdByProfileUrl: b.personIdByProfileUrl,
      prevRoles: [],
      readings: { 内閣委員会: "ないかく" },
    });
    const shugiinMember = {
      ...b.memberships[0],
      id: "ms-m1-shugiin",
      personId: "m1",
      chamberId: "kokkai-shugiin",
    };
    // 元議員と、元議員だけが使う出典は、ここでは返さない（元議員の手順で引き継ぐ。決定事項35）
    const former = {
      ...b.memberships[0],
      id: "ms-m400-sangiin",
      personId: "m400",
      to: "2026-10-01",
    };
    const formerSource = {
      ...(b.sources[0] as (typeof b.sources)[number]),
      id: SANGIIN_SOURCE_IDS.profile("m400"),
    };
    const kept = previousSangiin({
      people: [...b.people, { ...(b.people[0] as (typeof b.people)[number]), id: "m400" }],
      memberships: [...b.memberships, shugiinMember, former] as typeof b.memberships,
      factions: b.factions,
      committees: c.committees,
      roles: [...b.roles, ...c.roles],
      sources: [...b.sources, formerSource, ...c.sources],
    });
    expect(kept.members.people.map((p) => p.id)).toEqual(["m466", "m467", "m468"]);
    expect(kept.members.departed).toEqual([]);
    expect(kept.members.problems).toEqual([]);
    // 参議院のいまの議員が、今回の衆議院の一覧に載った（人の記録から除いて渡される）なら、両院で在職中にせずに止める
    const movedOut = previousSangiin({
      people: b.people.slice(1),
      memberships: b.memberships,
      factions: b.factions,
      committees: c.committees,
      roles: [...b.roles, ...c.roles],
      sources: [...b.sources, ...c.sources],
    });
    expect(movedOut.members.problems).toEqual([
      expect.stringMatching(/前回の参議院議員 m466 が、衆議院の議員一覧に載っている.*0時〜6時/),
    ]);
    expect(kept.members.sources.some((s) => s.id === formerSource.id)).toBe(false);
    expect(kept.fetched).toBe(0);
    expect(kept.members.memberships.map((m) => m.personId)).toEqual(["m466", "m467", "m468"]);
    expect(kept.members.roles.map((r) => r.title)).toEqual(["議長"]);
    expect(kept.committees.roles.map((r) => r.title)).toEqual(["委員長"]);
    expect(kept.members.sources.length + kept.committees.sources.length).toBe(
      b.sources.length + c.sources.length,
    );
  });
});

describe("参議院のサイトへの取得そのものも、夜間だけにする", () => {
  it("時間帯の外は、取得する（ネットにつなぐ）前に止める。取得済みの原本を読むだけなら、いつでもよい", async () => {
    const root = tempDir("sangiin-");
    let calls = 0;
    const fetcher = new PoliteFetcher({
      hostIntervalsMs: SANGIIN_HOST_INTERVAL,
      sleepImpl: async () => {},
      retries: 0,
      fetchImpl: (async () => {
        calls++;
        return new Response(index, { status: 200 });
      }) as typeof fetch,
    });
    const ctx = {
      districts,
      elections,
      prev: {
        lastPersonNumber: 0,
        people: [],
        memberships: [],
        factions: [],
        sources: [],
        roles: [],
      },
      today: "2026-12-10",
    };
    // 日本時間 12時44分（遅れて始まった実行）：取得しない
    await expect(
      buildSangiinFromSite(fetcher, root, { ...ctx, now: () => new Date("2026-12-10T03:44:00Z") }),
    ).rejects.toThrow(/日本時間 0時〜6時にだけ取得する/);
    expect(calls).toBe(0);
    // 日本時間 3時17分：取得する（このテストでは議員情報のページだけを返すので、その次で止まる）
    await expect(
      buildSangiinFromSite(fetcher, root, { ...ctx, now: () => new Date("2026-12-09T18:17:00Z") }),
    ).rejects.toThrow();
    expect(calls).toBeGreaterThan(0);
  });
});

describe("参議院のページは読めても、確かめに通らない晩（決定事項47）", () => {
  const ROSTER_DIR = `${O}/japanese/joho1/kousei/konkokkai/current/list`;
  const rosterLink = (n: string) => `<a href="${ROSTER_DIR}/l${n}.htm">委員名簿</a>`;
  const box = (name: string, n: string) =>
    `<details><summary>${name}</summary>${rosterLink(n)}</details>`;
  const NAMES: Record<string, string> = {
    "0063": "内閣委員会",
    "0804": "国際問題に関する調査会",
    "0905": "憲法審査会",
    "0906": "政治倫理審査会",
  };
  const pages: Record<string, string> = {
    [MEMBER_INDEX_URL]: index,
    [GIIN]: list,
    [GIIN.replace("giin.htm", "giinsu.htm")]: factionCounts,
    [`${O}/japanese/joho1/kousei/giin/kaiha/kaiha222.htm`]: factionNames,
    [GIIN.replace("giin.htm", "yakuin.htm")]: officers,
    [COMMITTEE_INDEX_URLS.committees]: `<h2>常任委員会</h2>${box("内閣委員会", "0063")}`,
    [COMMITTEE_INDEX_URLS.research]: box("国際問題に関する調査会", "0804"),
    [COMMITTEE_INDEX_URLS.constitution]: rosterLink("0905"),
    [COMMITTEE_INDEX_URLS.ethics]: rosterLink("0906"),
  };
  const answer = (url: string) => {
    const id = /profile\/(\d+)\.htm$/.exec(url)?.[1];
    const name = NAMES[/\/l(\d+)\.htm$/.exec(url)?.[1] ?? ""];
    const roster = `<h3>参議院${name}</h3><p>令和8年12月8日現在</p><table summary="参議院${name}名簿">
<tr><th>役職</th><th>氏名</th><th>会派（略称）</th><th>&nbsp;</th></tr>
<tr><td>委員長</td><td><a href="../../../giin/profile/9000001.htm">架空　　一郎</a></td><td>（架空）</td><td>&nbsp;</td></tr></table>`;
    return new Response(pages[url] ?? (id ? (profiles[id] ?? "") : roster));
  };

  it("会派の URL 用の名前が決まっていないなどの問題があれば、参議院だけ前回のまま進み、失敗として知らせる", async () => {
    const fetcher = new PoliteFetcher({
      hostIntervalsMs: SANGIIN_HOST_INTERVAL,
      sleepImpl: async () => {},
      retries: 0,
      fetchImpl: (async (u: string | URL | Request) =>
        answer(String(u instanceof Request ? u.url : u))) as typeof fetch,
    });
    const previous = {
      people: [],
      memberships: [],
      factions: [{ id: "sangiin-mae", chamberId: "kokkai-sangiin", sourceId: "src-sangiin-x" }],
      committees: [],
      roles: [],
      sources: [],
    } as unknown as Parameters<typeof buildSangiinOrKeepPrevious>[3];
    const ctx = {
      districts,
      elections,
      prev: {
        lastPersonNumber: 0,
        people: [],
        memberships: [],
        factions: [],
        sources: [],
        roles: [],
      },
      today: "2026-12-10",
      now: () => new Date("2026-12-09T18:17:00Z"),
    };
    const root = () => tempDir("sangiin-keep-");
    const san = await buildSangiinOrKeepPrevious(fetcher, root(), ctx, previous);
    expect(san.kept?.expected).toBe(false);
    expect(san.kept?.details.join()).toContain("架空党・無所属の会");
    expect(san.members.factions.map((f) => f.id)).toEqual(["sangiin-mae"]);
    // 前回のデータがなければ、問題をそのまま返す（書き出さずに止まる）
    const first = await buildSangiinOrKeepPrevious(fetcher, root(), ctx, null);
    expect(first.kept).toBeNull();
    expect(first.members.problems.length).toBeGreaterThan(0);
  });
});
