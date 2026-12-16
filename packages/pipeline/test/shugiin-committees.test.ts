import type { Membership, Person, Role } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { buildShugiinCommittees } from "../src/normalize/shugiin-committees.ts";
import {
  COMMITTEE_LIST_URL,
  type CommitteeRoster,
  type ListedCommittee,
  parseCommitteeList,
  parseCommitteeRoster,
} from "../src/sources/shugiin.ts";

// 衆議院の委員名簿と同じ作りの架空のページ（委員会名・人名は架空）
const listPage = `<html><body>
<div align="left"><A NAME="JONIN"><H2 class="txt04">【常任委員会】</H2></A>
<UL>
<li><span class="txt03"><A HREF="iin_j0010.htm" tabindex="200" title="甲委員会">甲委員会</A></span></li>
<li><span class="txt03"><A HREF="iin_j0020.htm" tabindex="201" title="乙委員会">乙委員会</A></span></li>
</UL></DIV>
<div align="left"><A NAME="TOKUBETSU"><H2 class="txt04">【特別委員会】</H2></A>
<UL><li><span class="txt03"><A HREF="iin_t5010.htm" title="丙特別委員会">丙特別委員会</A></span></li></UL></DIV>
<DIV align="left"><H2 class="txt04">【見本審査会】</H2>
<UL><li><span class="txt03"><A tabindex="301" href="iin_s9005.htm" title="見本審査会 ">見本審査会 </A></span></li><BR></UL></DIV>
</body></html>`;

const rosterRow = (title: string, name: string, kana: string, faction: string) => `
	<TR valign=top>
<TD ALIGN=left class="td" headers="IIN.YAKUSHOKU"><span class="txt03">${title}</span></TD>
<TD ALIGN=left class="td" headers="IIN.SHIMEI"><span class="txt03">
${name}君</span></TD>
<TD ALIGN=left class="td" headers="IIN.KANA"><span class="txt03">
${kana}</span></TD>
		<TD ALIGN=left class="td" headers="IIN.KAIHA"><span class="txt03">${faction}</span></TD>
	</TR>`;

const summaryRow = (label: string, n: string) => `
	<TR valign=top>
<TD class="td_1_1"><span class="txt03">${label}</span></TD>
<TD class="td_1_2"><span class="txt03">${n}</span></TD>
<TD class="td_1_3"><span class="txt03">（ 0名）</span></TD>
	</TR>`;

const rosterPage = (rows: string, summary: string, asOf = "令和 8年11月 2日") => `<html><body>
<div align="right"><span class="txt03">${asOf}現在</span><BR></div>
<H4 id=TopContents>甲委員会　委員名簿</H4><BR>
<TABLE border="1" class="table">
	<TR valign=top>
		<TH id="IIN.YAKUSHOKU"><span class="txt03">役職</span></TH>
		<TH id="IIN.SHIMEI"><span class="txt03">氏名</span></TH>
		<TH id="IIN.KANA"><span class="txt03">ふりがな</span></TH>
		<TH id="IIN.KAIHA"><span class="txt03">会派</span></TH>
	</TR>${rows}
</TABLE>
<BR>
<TABLE Class="table_IINsuu">${summary}
</TABLE>
</body></html>`;

const ROWS =
  rosterRow("委員長", "架空　　一郎", "かくう　いちろう", "甲") +
  rosterRow("理事", "見本　花子", "みほん　はなこ", "乙") +
  rosterRow("委員", "仮置　次郎", "かりおき　じろう", "無");
const SUMMARY =
  summaryRow("委員", "3名") +
  summaryRow("　委員長", "1名") +
  summaryRow("　理事　", "1名") +
  summaryRow("　欠員　", "2名");

describe("衆議院の委員名簿の一覧", () => {
  it("見出しごとに委員会の種類を決め、名簿のページを絶対 URL にする", () => {
    const list = parseCommitteeList(listPage, COMMITTEE_LIST_URL);
    expect(list.map((c) => [c.kind, c.name])).toEqual([
      ["standing", "甲委員会"],
      ["standing", "乙委員会"],
      ["special", "丙特別委員会"],
      ["council", "見本審査会"],
    ]);
    expect(list[0]?.url).toBe(
      "https://www.shugiin.go.jp/internet/itdb_iinkai.nsf/html/iinkai/iin_j0010.htm",
    );
  });
  it("知らない見出しでは止まる", () => {
    expect(() =>
      parseCommitteeList(listPage.replace("【特別委員会】", "【調査会】"), COMMITTEE_LIST_URL),
    ).toThrow("見出し");
  });
});

describe("衆議院の委員名簿", () => {
  it("役職・氏名・ふりがな・会派を読み、集計の表と人数を突き合わせる", () => {
    const r = parseCommitteeRoster(rosterPage(ROWS, SUMMARY), "x");
    expect(r).toEqual({
      name: "甲委員会",
      asOf: "2026-11-02",
      members: [
        { title: "委員長", name: "架空 一郎", nameKana: "かくう いちろう", factionShort: "甲" },
        { title: "理事", name: "見本 花子", nameKana: "みほん はなこ", factionShort: "乙" },
        { title: "委員", name: "仮置 次郎", nameKana: "かりおき じろう", factionShort: "無" },
      ],
      vacancies: 2,
    });
  });
  it("人数が合わない・集計にない役職があるときは止まる", () => {
    expect(() =>
      parseCommitteeRoster(rosterPage(ROWS, SUMMARY.replace("3名", "4名")), "x"),
    ).toThrow("名簿の人数 3 が集計の委員 4");
    expect(() =>
      parseCommitteeRoster(rosterPage(ROWS.replace("理事", "幹事"), SUMMARY), "x"),
    ).toThrow();
    expect(() => parseCommitteeRoster(rosterPage(ROWS, SUMMARY, ""), "x")).toThrow("現在");
  });
});

// ---- 組み立て ----
const RAW = { path: "data/raw/x", sha256: "0".repeat(64) };
const person = (id: string, name: string, kana: string): Person => ({
  id,
  slug: id,
  name: { value: name, sourceId: "src-x" },
  nameKana: { value: kana, sourceId: "src-x" },
  birthDate: { value: null, sourceId: "src-x" },
  gender: { value: null, sourceId: "src-x" },
  career: [],
  hereditary: { value: null, sourceId: "src-x" },
  exBureaucrat: { value: null, sourceId: "src-x" },
  photo: null,
  selfReportedTags: [],
});
const membership = (personId: string): Membership => ({
  id: `ms-${personId}-shugiin`,
  personId,
  chamberId: "kokkai-shugiin",
  electionId: null,
  from: "2026-02-08",
  to: null,
  districtId: { value: null, sourceId: "src-x" },
  electedVia: { value: null, sourceId: "src-x" },
  timesElected: { value: 1, sourceId: "src-x" },
  affiliations: [],
});
const PEOPLE = [
  person("m1", "架空 一郎", "かくう いちろう"),
  person("m2", "見本 花子", "みほん はなこ"),
  person("m3", "仮置次郎", "かりおき じろう"),
];
const LIST: ListedCommittee[] = [
  {
    name: "甲委員会",
    kind: "standing",
    url: "https://www.shugiin.go.jp/internet/itdb_iinkai.nsf/html/iinkai/iin_j0010.htm",
  },
];

function build(
  over: {
    roster?: CommitteeRoster;
    prevRoles?: Role[];
    readings?: Record<string, string>;
    memberships?: Membership[];
  } = {},
) {
  const roster = over.roster ?? parseCommitteeRoster(rosterPage(ROWS, SUMMARY), "x");
  return buildShugiinCommittees({
    list: { url: COMMITTEE_LIST_URL, parsed: LIST, raw: RAW, retrievedOn: "2026-12-07" },
    rosters: new Map([
      [
        LIST[0]?.url ?? "",
        { url: LIST[0]?.url ?? "", parsed: roster, raw: RAW, retrievedOn: "2026-12-07" },
      ],
    ]),
    people: PEOPLE,
    memberships: over.memberships ?? PEOPLE.map((p) => membership(p.id)),
    prevRoles: over.prevRoles ?? [],
    readings: over.readings ?? { 甲委員会: "こう" },
  });
}

describe("衆議院の委員会と役職を組み立てる", () => {
  it("委員会と、名簿の議員ごとの役職を作る（氏名は空白を除いて照合する）", () => {
    const r = build();
    expect(r.problems).toEqual([]);
    expect(r.committees).toEqual([
      {
        id: "shugiin-ko",
        chamberId: "kokkai-shugiin",
        slug: "ko",
        name: "甲委員会",
        kind: "standing",
        sourceId: "src-shugiin-iin-list",
      },
    ]);
    expect(r.roles.map((x) => [x.id, x.personId, x.title, x.from])).toEqual([
      ["role-shugiin-ko-m1", "m1", "委員長", "2026-11-02"],
      ["role-shugiin-ko-m2", "m2", "理事", "2026-11-02"],
      ["role-shugiin-ko-m3", "m3", "委員", "2026-11-02"],
    ]);
    expect(r.roles[0]).toMatchObject({
      kind: "committee",
      orgId: "shugiin-ko",
      to: null,
      sourceId: "src-shugiin-iin-ko",
      note: "就任日ではなく、委員名簿（2026-11-02現在）で確かめた日",
    });
    expect(r.sources.map((s) => s.id)).toEqual(["src-shugiin-iin-list", "src-shugiin-iin-ko"]);
  });

  it("前回と同じ役職は始まりの日を引き継ぎ、役職が変わったら今回の名簿の日にする", () => {
    const first = build().roles;
    const rows =
      rosterRow("委員長", "架空　　一郎", "かくう　いちろう", "甲") +
      rosterRow("委員", "見本　花子", "みほん　はなこ", "乙") +
      rosterRow("理事", "仮置　次郎", "かりおき　じろう", "無");
    const later = parseCommitteeRoster(rosterPage(rows, SUMMARY, "令和 8年12月 1日"), "x");
    const r = build({ roster: later, prevRoles: first });
    expect(r.problems).toEqual([]);
    expect(r.roles.map((x) => [x.personId, x.title, x.from])).toEqual([
      ["m1", "委員長", "2026-11-02"],
      ["m2", "委員", "2026-12-01"],
      ["m3", "理事", "2026-12-01"],
    ]);
  });

  it("議員一覧から外れた議員が名簿に残っているだけなら、止めずに役職を載せないで知らせる（決定事項35）", () => {
    const memberships = PEOPLE.map((p) => membership(p.id));
    const r = build({
      memberships: memberships.map((m) => (m.personId === "m2" ? { ...m, to: "2026-12-01" } : m)),
    });
    expect(r.problems).toEqual([]);
    expect(r.roles.map((x) => x.personId)).toEqual(["m1", "m3"]);
    expect(r.notes).toEqual([
      expect.stringContaining("委員名簿（甲委員会）に、衆議院の議員一覧にいない「見本 花子」"),
    ]);
  });

  it("読みがなのない委員会、議員一覧にいない議員は問題として返す", () => {
    expect(build({ readings: {} }).problems).toEqual([
      expect.stringContaining("委員会「甲委員会」の読みがなが決まっていない"),
    ]);
    const stranger = parseCommitteeRoster(
      rosterPage(ROWS.replace("仮置　次郎", "知らない　人"), SUMMARY),
      "x",
    );
    expect(build({ roster: stranger }).problems).toEqual([
      expect.stringContaining("委員名簿の議員が衆議院の議員一覧にいない：甲委員会「知らない 人"),
    ]);
  });
});
