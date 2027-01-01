import { checkIntegrity, partyListedNote, partyMovedNote } from "@gikai-lens/core";
import {
  type CuratedPartyList,
  type Faction,
  type Membership,
  Party,
  PartyMembership,
  type Person,
  Source,
} from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  BY_HAND_STALE_DAYS,
  buildPartyListsOrKeepPrevious,
} from "../src/build/party-memberships.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import { CHAMBER_IDS } from "../src/normalize/kokkai-districts.ts";
import {
  buildPartyLists,
  type FetchedLeaderPage,
  type FetchedListPage,
  type PartyListsInput,
  partyLeaderSourceId,
  partyListSourceId,
} from "../src/normalize/party-memberships.ts";
import { generateSampleDataset } from "../src/sample/generate.ts";
import type { House, ListedMember } from "../src/sources/party-lists.ts";
import type { PartySite } from "../src/sources/party-sites.ts";
import { tempDir } from "./temp-dir.ts";

// 架空の議員と、架空の政党の一覧
const person = (id: string, name: string, kana: string): Person =>
  ({
    id,
    slug: `${id}-x`,
    name: { value: name, sourceId: "src-x" },
    nameKana: { value: kana, sourceId: "src-x" },
  }) as Person;
const membership = (personId: string, house: House, to: string | null = null): Membership =>
  ({
    id: `ms-${personId}`,
    personId,
    chamberId: house === "衆議院" ? CHAMBER_IDS.shugiin : CHAMBER_IDS.sangiin,
    electionId: null,
    from: "2026-02-09",
    to,
    affiliations: [
      { value: { factionId: "f-a", from: "2026-02-09", to: null }, sourceId: "src-x" },
    ],
  }) as Membership;

const PEOPLE = [
  person("m1", "架空 一郎", "かくう いちろう"),
  person("m2", "見本 花子", "みほん はなこ"),
  person("m3", "試作 次郎", "しさく じろう"),
  person("m4", "前任 四郎", "ぜんにん しろう"),
  person("m5", "架空 一郎", "かくう いちろう"), // 参議院の同姓同名
];
const MEMBERSHIPS = [
  membership("m1", "衆議院"),
  membership("m2", "衆議院"),
  membership("m3", "参議院"),
  membership("m4", "衆議院", "2026-10-01"),
  membership("m5", "参議院"),
];
const FACTIONS = [{ id: "f-a", name: "架空会派" } as Faction];

const listed = (
  name: string,
  kana: string | null,
  house: House | null,
  altNames: string[] = [],
): ListedMember => ({
  name,
  altNames,
  kana,
  house,
});
const page = (
  members: ListedMember[],
  house: House | null,
  retrievedOn = "2026-12-12",
): FetchedListPage => ({
  page: {
    url: `https://example.com/${house ?? "all"}`,
    house,
    rawUrl: "https://example.com/raw",
    members,
  },
  raw: { path: "data/raw/x", sha256: "0".repeat(64) },
  retrievedOn,
});
const site = {
  id: "party-a",
  slug: "a",
  name: "A党",
  shortName: "A",
  colorToken: "c1",
  officialUrl: "https://example.com/",
} as const;
/** 代表者のページ（既定は、議員ではない架空の人） */
const leaderPage = (
  name = "党外 太郎",
  title = "代表",
  retrievedOn = "2026-12-12",
): FetchedLeaderPage => ({
  page: {
    url: "https://example.com/leader",
    rawUrl: "https://example.com/leader",
    title,
    name,
    kana: null,
  },
  label: "役員",
  raw: { path: "data/raw/y", sha256: "1".repeat(64) },
  retrievedOn,
});
const input = (
  pages: FetchedListPage[],
  prev: Partial<PartyListsInput["prev"]> = {},
  leader: FetchedLeaderPage = leaderPage(),
): PartyListsInput => ({
  lists: [{ site, pages, leader }],
  people: PEOPLE,
  memberships: MEMBERSHIPS,
  factions: FACTIONS,
  prev: { parties: [], partyMemberships: [], sources: [], roles: [], ...prev },
});

describe("政党の一覧の突き合わせ", () => {
  it("氏名で突き合わせ、院が分かれば、その院の議員の中から探す（同姓同名を分ける）", () => {
    const b = buildPartyLists(
      input([page([listed("架空 一郎", null, "衆議院"), listed("見本花子", null, null)], null)]),
    );
    expect(b.problems).toEqual([]);
    expect(b.partyMemberships.map((pm) => pm.personId)).toEqual(["m1", "m2"]);
    // 院が分からず同姓同名が2人いれば決めない
    const amb = buildPartyLists(input([page([listed("架空一郎", null, null)], null)]));
    expect(amb.problems[0]).toContain("当たる議員が2人");
  });

  it("氏名の表記が違えば、別の表記と読みで突き合わせる（読みで決めた人は注意に出す）", () => {
    const b = buildPartyLists(
      input([
        page(
          [
            listed("かくう 一郎", "かくう いちろう", "衆議院"),
            listed("みほん 花子", "ミホン ハナコ", "衆議院", ["見本 花子"]),
            listed("しさく 次郎", "しさく・じろう", "参議院"),
          ],
          null,
        ),
      ]),
    );
    expect(b.problems).toEqual([]);
    expect(b.partyMemberships.map((pm) => pm.personId)).toEqual(["m1", "m2", "m3"]);
    expect(b.notes).toEqual([
      "A党の所属国会議員の一覧の「かくう 一郎」は、氏名の表記が違うので読みで突き合わせた（架空 一郎）",
      "A党の所属国会議員の一覧の「しさく 次郎」は、氏名の表記が違うので読みで突き合わせた（試作 次郎）",
    ]);
  });

  it("見つからない人は問題に、いまは議員でない人は記録せずに記録の行に出す", () => {
    const b = buildPartyLists(
      input([
        page(
          [listed("不明 五郎", "ふめい ごろう", "衆議院"), listed("前任 四郎", null, null)],
          null,
        ),
      ]),
    );
    expect(b.problems).toEqual([
      "A党の所属国会議員の一覧「不明 五郎（ふめい ごろう）」が衆議院の議員の中に見つからない",
    ]);
    expect(b.summary).toContain(
      "A党の所属国会議員の一覧「前任 四郎」は、一覧に載っているが、いまは国会議員でないので記録しない",
    );
    expect(b.partyMemberships).toEqual([]);
  });

  it("氏名がそのまま合う元議員がいれば、読みが同じ別のいまの議員に当てない", () => {
    const people = [
      ...PEOPLE,
      person("m6", "架空 太郎", "かくう たろう"), // 元議員（在職の記録がない）
      person("m7", "架空 多朗", "かくう たろう"),
    ];
    const b = buildPartyLists({
      ...input([page([listed("架空 太郎", "かくう たろう", "衆議院")], null)]),
      people,
      memberships: [...MEMBERSHIPS, membership("m7", "衆議院")],
    });
    expect(b.problems).toEqual([]);
    expect(b.partyMemberships).toEqual([]);
    expect(b.summary).toContain(
      "A党の所属国会議員の一覧「架空 太郎（かくう たろう）」は、一覧に載っているが、いまは衆議院議員でないので記録しない",
    );
  });

  it("読みで決めるのは、かなの入った表記の漢字が、もう一方に同じ順で含まれるときだけ。読みが空なら読みで比べない", () => {
    const people = [
      ...PEOPLE,
      person("m7", "架空 多朗", "かくう たろう"),
      person("m8", "見本 ようすけ", "みほん ようすけ"),
      person("m9", "読無 六郎", ""),
    ];
    const memberships = [
      ...MEMBERSHIPS,
      membership("m7", "衆議院"),
      membership("m8", "衆議院"),
      membership("m9", "参議院"),
    ];
    const run = (e: ListedMember) =>
      buildPartyLists({ ...input([page([e], null)]), people, memberships });
    // 字が違う同じ読みの人には当てない
    expect(run(listed("架空 太郎", "かくう たろう", "衆議院")).problems).toEqual([
      "A党の所属国会議員の一覧「架空 太郎（かくう たろう）」が衆議院の議員の中に見つからない",
    ]);
    // 一覧が本名の漢字、議員の氏名がひらがな交じりなら当てる
    const ok = run(listed("見本 洋介", "みほん ようすけ", "衆議院"));
    expect(ok.problems).toEqual([]);
    expect(ok.partyMemberships.map((pm) => pm.personId)).toEqual(["m8"]);
    // 漢字だけの表記どうしは、一方の漢字がもう一方に含まれても当てない（前後の人とつながった表記など）
    expect(
      run(listed("見本花子 参議院議員 1期 架空 試作次郎", "しさく じろう", "参議院")).problems,
    ).toEqual([
      "A党の所属国会議員の一覧「見本花子 参議院議員 1期 架空 試作次郎（しさく じろう）」が参議院の議員の中に見つからない",
    ]);
    // かなだけの表記なら、漢字の条件はない
    expect(
      run(listed("カクウ タロウ", "かくう たろう", "衆議院")).partyMemberships.map(
        (pm) => pm.personId,
      ),
    ).toEqual(["m7"]);
    // 読みが記号だけなら、読みのない議員に当てない
    expect(run(listed("不明 六郎", "・", "参議院")).problems[0]).toContain("見つからない");
  });

  it("一覧の2人が同じ議員に当たれば決めない。同じ表記が2回載っているだけなら1人とみる", () => {
    const two = buildPartyLists(
      input([
        page(
          [listed("架空 一郎", null, "衆議院"), listed("かくう 一郎", "かくう いちろう", "衆議院")],
          null,
        ),
      ]),
    );
    expect(two.problems).toEqual([
      "A党の所属国会議員の一覧の「架空 一郎」と「かくう 一郎」が、同じ議員（架空 一郎）に当たって決められない",
    ]);
    const dup = buildPartyLists(
      input([
        page([listed("架空 一郎", null, "衆議院"), listed("架空　一郎", null, "衆議院")], null),
      ]),
    );
    expect(dup.problems).toEqual([]);
    expect(dup.partyMemberships.map((pm) => pm.personId)).toEqual(["m1"]);
  });

  it("前回まで載っていた人がいたページから1人も読めなければ、注意に出す", () => {
    const first = buildPartyLists(
      input([
        page([listed("架空 一郎", null, "衆議院")], "衆議院", "2026-12-12"),
        page([listed("試作 次郎", null, "参議院")], "参議院", "2026-12-12"),
      ]),
    );
    const next = buildPartyLists(
      input(
        [
          page([listed("架空 一郎", null, "衆議院")], "衆議院", "2026-12-20"),
          page([], "参議院", "2026-12-20"),
        ],
        { partyMemberships: first.partyMemberships, sources: first.sources },
      ),
    );
    expect(next.notes).toEqual([
      "A党：前回まで一覧に載っていた 1人（試作 次郎）が載っていない（離党・党名の変更か、一覧の作りが変わって読めていないかを確かめる）",
      "A党の所属国会議員の一覧（参議院）から、今回は1人も読めなかった（前回までは載っている人がいた）。ページが一時的に「該当なし」になっていないかを確かめる",
    ]);
  });

  it("始まりの日は出典の取得日、注記は「入党した日ではなく…」。院ごとのページは院ごとの出典になる", () => {
    const b = buildPartyLists(
      input([
        page([listed("架空 一郎", null, "衆議院")], "衆議院"),
        page([listed("試作 次郎", null, "参議院")], "参議院"),
      ]),
    );
    expect(b.sources.map((s) => [s.id, s.title, s.licenseId, s.retrievedAt])).toEqual([
      ["src-party-a-shugiin", "A党の所属国会議員の一覧（衆議院）", "party-site", "2026-12-12"],
      ["src-party-a-sangiin", "A党の所属国会議員の一覧（参議院）", "party-site", "2026-12-12"],
      ["src-party-a-leader", "A党の役員（代表者）", "party-site", "2026-12-12"],
    ]);
    expect(b.partyMemberships).toEqual([
      {
        personId: "m1",
        partyId: "party-a",
        from: "2026-12-12",
        to: null,
        sourceId: "src-party-a-shugiin",
        note: partyListedNote("A党の所属国会議員の一覧", false),
      },
      {
        personId: "m3",
        partyId: "party-a",
        from: "2026-12-12",
        to: null,
        sourceId: "src-party-a-sangiin",
        note: partyListedNote("A党の所属国会議員の一覧", false),
      },
    ]);
    expect(b.parties[0]?.memberListSourceIds).toEqual([
      "src-party-a-shugiin",
      "src-party-a-sangiin",
    ]);
    expect(b.summary[0]).toBe("A党 衆1・参1（新たに載った 2・載らなくなった 0）");
    for (const p of b.parties) Party.parse(p);
    for (const pm of b.partyMemberships) PartyMembership.parse(pm);
    for (const s of b.sources) Source.parse(s);
  });

  it("前回から載っている人は前回の日のまま、載らなくなった人は終わらせ、終わった記録はそのまま残す。載り直した人は新しい記録", () => {
    const first = buildPartyLists(
      input([
        page(
          [listed("架空 一郎", null, "衆議院"), listed("見本 花子", null, "衆議院")],
          null,
          "2026-12-12",
        ),
      ]),
    );
    const ended: PartyMembership = {
      personId: "m3",
      partyId: "party-a",
      from: "2026-12-01",
      to: "2026-12-05",
      sourceId: "src-party-a",
      note: partyListedNote("A党の所属国会議員の一覧", true),
    };
    const next = buildPartyLists(
      input(
        [
          page(
            [listed("架空 一郎", null, "衆議院"), listed("試作 次郎", null, "参議院")],
            null,
            "2026-12-20",
          ),
        ],
        {
          partyMemberships: [...first.partyMemberships, ended],
          sources: first.sources,
        },
      ),
    );
    expect(next.problems).toEqual([]);
    expect(
      next.partyMemberships.map((pm) => [
        pm.personId,
        pm.from,
        pm.to,
        pm.note?.includes("終わりの日") ?? false,
      ]),
    ).toEqual([
      ["m1", "2026-12-12", null, false],
      ["m2", "2026-12-12", "2026-12-20", true],
      ["m3", "2026-12-01", "2026-12-05", true],
      ["m3", "2026-12-20", null, false],
    ]);
    expect(next.notes).toEqual([
      "A党：前回まで一覧に載っていた 1人（見本 花子）が載っていない（離党・党名の変更か、一覧の作りが変わって読めていないかを確かめる）",
    ]);
  });

  it("一覧の中身が前回と同じなら、出典の取得日も前回のまま（所属の日付もそれを使う）", () => {
    const first = buildPartyLists(
      input([page([listed("架空 一郎", null, "衆議院")], null, "2026-12-12")]),
    );
    // 見本 花子は議員になったばかりで、一覧の中身は変わらない（同じ一覧に前から載っていた）とする
    const again = buildPartyLists(
      input([page([listed("架空 一郎", null, "衆議院")], null, "2026-12-20")], {
        partyMemberships: first.partyMemberships,
        sources: first.sources,
      }),
    );
    expect(again.sources[0]?.retrievedAt).toBe("2026-12-12");
    expect(again.partyMemberships).toEqual(first.partyMemberships);
  });

  it("議員をやめた人は、一覧に残っていれば記録を続け、消えれば終わらせる", () => {
    const open: PartyMembership = {
      personId: "m4",
      partyId: "party-a",
      from: "2026-09-01",
      to: null,
      sourceId: "src-party-a",
      note: partyListedNote("A党の所属国会議員の一覧", false),
    };
    const prevSource = {
      id: "src-party-a",
      url: "https://example.com/all",
      title: "x",
      publisher: "A党",
      retrievedAt: "2026-09-01",
      licenseId: "party-site",
    } as Source;
    const still = buildPartyLists(
      input([page([listed("前任 四郎", null, null)], null)], {
        partyMemberships: [open],
        sources: [prevSource],
      }),
    );
    expect(still.problems).toEqual([]);
    expect(still.partyMemberships).toEqual([open]);
    const gone = buildPartyLists(
      input([page([listed("架空 一郎", null, "衆議院")], null)], {
        partyMemberships: [open],
        sources: [prevSource],
      }),
    );
    expect(gone.partyMemberships.find((pm) => pm.personId === "m4")?.to).toBe("2026-12-12");
  });

  it("一覧を読まなくなった党の記録が残っていれば止め、終わった記録の出典が今回なければ前回の出典を残す", () => {
    const other: PartyMembership = {
      personId: "m1",
      partyId: "party-z",
      from: "2026-01-01",
      to: null,
      sourceId: "src-party-z",
    };
    expect(
      buildPartyLists(input([page([], null)], { partyMemberships: [other], sources: [] })).problems,
    ).toContain(
      "一覧を読む政党にない党の所属の記録がある（party-z）。党を外すときは、記録をどうするかを先に決める",
    );
    const old: PartyMembership = {
      personId: "m1",
      partyId: "party-a",
      from: "2026-01-01",
      to: "2026-02-01",
      sourceId: "src-party-a-old",
    };
    const oldSource = {
      id: "src-party-a-old",
      url: "https://example.com/old",
      title: "x",
      publisher: "A党",
      retrievedAt: "2026-02-01",
      licenseId: "party-site",
    } as Source;
    const b = buildPartyLists(
      input([page([], null)], { partyMemberships: [old], sources: [oldSource] }),
    );
    expect(b.problems).toEqual([]);
    expect(b.sources.map((s) => s.id)).toEqual([
      "src-party-a",
      "src-party-a-leader",
      "src-party-a-old",
    ]);
  });

  it("どの政党の一覧にも載っていない議員を、院と会派ごとに数える", () => {
    const b = buildPartyLists(input([page([listed("架空 一郎", null, "衆議院")], null)]));
    expect(b.summary.at(-1)).toBe(
      "どの政党の一覧にも載っていない議員 3人（参議院・架空会派 2、衆議院・架空会派 1）",
    );
  });

  it("サンプルの議員に当てはめても、データの整合性の検査に通る", () => {
    const ds = generateSampleDataset();
    const current = ds.memberships.filter((m) => m.to === null).slice(0, 5);
    const members = current.map((m) => {
      const p = ds.people.find((x) => x.id === m.personId) as Person;
      return listed(
        p.name.value ?? "",
        null,
        m.chamberId.endsWith("shugiin") ? "衆議院" : "参議院",
      );
    });
    const b = buildPartyLists({
      lists: [
        {
          site: { ...site, id: "party-z9", slug: "z9" },
          pages: [page(members, null, ds.manifest.generatedAt)],
          // 代表者は一覧の1人目（党の役職になる）
          leader: leaderPage(members[0]?.name, "代表", ds.manifest.generatedAt),
        },
      ],
      people: ds.people,
      memberships: ds.memberships,
      factions: ds.factions,
      prev: { parties: [], partyMemberships: [], sources: [], roles: [] },
    });
    expect(b.problems).toEqual([]);
    expect(b.roles).toHaveLength(1);
    // サンプルのデータセットには実データの出典を混ぜられないので、出典の ID と区分だけサンプルの形にして確かめる
    const sid = (id: string) => `src-sample-${id}`;
    const merged = {
      ...ds,
      parties: [
        ...ds.parties,
        ...b.parties.map((p) => ({
          ...p,
          officialUrl: { ...p.officialUrl, sourceId: sid(p.officialUrl.sourceId) },
          leader: { ...p.leader, sourceId: sid(p.leader.sourceId) },
          memberListSourceIds: p.memberListSourceIds.map(sid),
        })),
      ],
      partyMemberships: [
        ...ds.partyMemberships,
        ...b.partyMemberships.map((pm) => ({ ...pm, sourceId: sid(pm.sourceId) })),
      ],
      roles: [...ds.roles, ...b.roles.map((r) => ({ ...r, sourceId: sid(r.sourceId) }))],
      sources: [
        ...ds.sources,
        ...b.sources.map((x) => ({ ...x, id: sid(x.id), licenseId: "sample" as const })),
      ],
    };
    expect(checkIntegrity(merged, ds.manifest.generatedAt)).toEqual([]);
    expect(b.sources.map((s) => s.id)).toEqual([
      partyListSourceId("z9", null),
      partyLeaderSourceId("z9"),
    ]);
  });
});

describe("党の代表者", () => {
  const listPage = (retrievedOn = "2026-12-12") =>
    page(
      [listed("架空 一郎", null, "衆議院"), listed("見本 花子", null, "衆議院")],
      null,
      retrievedOn,
    );

  it("代表者の肩書きと氏名を政党に入れ、一覧に載っているいまの議員なら党の役職にする", () => {
    const b = buildPartyLists(input([listPage()], {}, leaderPage("見本 花子", "総裁")));
    expect(b.problems).toEqual([]);
    expect(b.parties[0]?.leader).toEqual({
      value: { title: "総裁", name: "見本 花子" },
      sourceId: "src-party-a-leader",
    });
    expect(b.roles).toEqual([
      {
        id: "role-party-a-m2",
        personId: "m2",
        kind: "party",
        title: "総裁",
        orgId: "party-a",
        from: "2026-12-12",
        to: null,
        sourceId: "src-party-a-leader",
        note: "就任日ではなく、A党の役員（代表者）で確かめた日",
      },
    ]);
    for (const p of b.parties) Party.parse(p);
  });

  it("一覧に載っていない代表者は、党の役職にしない。氏名が同じいまの議員がいれば注意に出す", () => {
    const outside = buildPartyLists(input([listPage()], {}, leaderPage("党外 太郎")));
    expect(outside.roles).toEqual([]);
    expect(outside.notes).toEqual([]);
    expect(outside.summary).toContain(
      "A党 代表者：代表 党外 太郎（一覧に載っている議員ではないので、党の役職は作らない）",
    );
    // 試作 次郎は参議院の議員だが、A党の一覧に載っていない
    const sameName = buildPartyLists(input([listPage()], {}, leaderPage("試作 次郎")));
    expect(sameName.roles).toEqual([]);
    expect(sameName.notes).toEqual([
      "A党の代表者「試作 次郎」は、A党の所属国会議員の一覧に載っていないが、氏名が同じ議員（m3）がいる。党の役職は作らなかったので確かめる",
    ]);
  });

  it("一覧の表記が違っても、議員の氏名か読みで決める。同じ党に同姓同名の2人がいれば決めずに注意に出す", () => {
    // 一覧は「かくう 一郎」、代表者のページは「架空 一郎」
    const kana = buildPartyLists(
      input(
        [page([listed("かくう 一郎", "かくう いちろう", "衆議院")], null)],
        {},
        leaderPage("架空 一郎"),
      ),
    );
    expect(kana.roles.map((r) => r.personId)).toEqual(["m1"]);
    expect(kana.notes.filter((n) => n.includes("代表者"))).toEqual([]);
    // 衆参の一覧に同姓同名の2人（m1・m5）
    const homonym = buildPartyLists(
      input(
        [
          page([listed("架空 一郎", null, "衆議院")], "衆議院"),
          page([listed("架空 一郎", null, "参議院")], "参議院"),
        ],
        {},
        leaderPage("架空 一郎"),
      ),
    );
    expect(homonym.problems).toEqual([]);
    expect(homonym.roles).toEqual([]);
    expect(homonym.notes).toEqual([
      "A党の代表者「架空 一郎」に当たる議員がA党の所属国会議員の一覧に2人（m1、m5）いて決められないので、党の役職は作らなかった。確かめる",
    ]);
  });

  it("空白などの表記だけが変わったら、値は新しい表記にし、代表者が変わったとは注意に出さない（役職は続く）", () => {
    const first = buildPartyLists(
      input([listPage("2026-12-12")], {}, leaderPage("架空 一郎", "代表", "2026-12-12")),
    );
    const prev = {
      parties: first.parties,
      partyMemberships: first.partyMemberships,
      sources: first.sources,
      roles: first.roles,
    };
    const spaced = buildPartyLists(
      input([listPage("2026-12-20")], prev, leaderPage("架空一郎", "代表", "2026-12-20")),
    );
    expect(spaced.parties[0]?.leader.value).toEqual({ title: "代表", name: "架空一郎" });
    expect(spaced.notes).toEqual([]);
    expect(spaced.sources.find((s) => s.id === "src-party-a-leader")?.retrievedAt).toBe(
      "2026-12-20",
    );
    expect(spaced.roles.map((r) => [r.personId, r.from])).toEqual([["m1", "2026-12-12"]]);
  });

  it("読みで決めたら注意に出す。氏名がそのまま合う人がいれば、読みで合う別の人より先に決める", () => {
    const people = [
      ...PEOPLE,
      person("m7", "森 ようすけ", "もり ようすけ"),
      person("m8", "森 陽介", "もり ようすけ"),
    ];
    const memberships = [...MEMBERSHIPS, membership("m7", "衆議院"), membership("m8", "参議院")];
    const run = (members: ListedMember[], l: FetchedLeaderPage) =>
      buildPartyLists({ ...input([page(members, null)], {}, l), people, memberships });
    // 代表者のページは「森 洋介（もり ようすけ）」、一覧の議員は「森 ようすけ」だけ → 読みで決めて注意に出す
    const leader = leaderPage("森 洋介");
    const byKana = run([listed("森 ようすけ", null, "衆議院")], {
      ...leader,
      page: { ...leader.page, kana: "もり ようすけ" },
    });
    expect(byKana.roles.map((r) => r.personId)).toEqual(["m7"]);
    expect(byKana.notes).toEqual([
      "A党の代表者「森 洋介」は、氏名の表記が違うので読みで一覧の議員（森 ようすけ、m7）に決めた",
    ]);
    // 一覧に「森 ようすけ」と「森 陽介」がいて、代表者のページが「森 陽介（もり ようすけ）」→ そのまま合う m8
    const exact = leaderPage("森 陽介");
    const both = run([listed("森 ようすけ", null, "衆議院"), listed("森 陽介", null, "参議院")], {
      ...exact,
      page: { ...exact.page, kana: "もり ようすけ" },
    });
    expect(both.roles.map((r) => r.personId)).toEqual(["m8"]);
    expect(both.notes).toEqual([]);
  });

  it("国会議員でなかった代表者が、あとで議員として一覧に載ったら、役職はその日から始める", () => {
    const people = [...PEOPLE, person("m6", "党外 太郎", "とうがい たろう")];
    const first = buildPartyLists({
      ...input([listPage("2026-12-12")], {}, leaderPage("党外 太郎", "代表", "2026-12-12")),
      people,
    });
    expect(first.roles).toEqual([]);
    const next = buildPartyLists({
      ...input(
        [
          page(
            [listed("架空 一郎", null, "衆議院"), listed("党外 太郎", null, "衆議院")],
            null,
            "2026-12-20",
          ),
        ],
        {
          parties: first.parties,
          partyMemberships: first.partyMemberships,
          sources: first.sources,
          roles: first.roles,
        },
        leaderPage("党外 太郎", "代表", "2026-12-20"),
      ),
      people,
      memberships: [...MEMBERSHIPS, membership("m6", "衆議院")],
    });
    // 代表者のページの取得日は前回のまま（2026-12-12）だが、役職は一覧に載った日から
    expect(next.sources.find((s) => s.id === "src-party-a-leader")?.retrievedAt).toBe("2026-12-12");
    expect(next.roles.map((r) => [r.personId, r.from])).toEqual([["m6", "2026-12-20"]]);
  });

  it("同じ代表者なら役職の始まりの日と出典の取得日は前回のまま。代表者が変われば注意に出し、新しい役職にする", () => {
    const first = buildPartyLists(
      input([listPage("2026-12-12")], {}, leaderPage("架空 一郎", "代表", "2026-12-12")),
    );
    const prev = {
      parties: first.parties,
      partyMemberships: first.partyMemberships,
      sources: first.sources,
      roles: first.roles,
    };
    const same = buildPartyLists(
      input([listPage("2026-12-20")], prev, leaderPage("架空 一郎", "代表", "2026-12-20")),
    );
    expect(same.roles).toEqual(first.roles);
    expect(same.sources.find((s) => s.id === "src-party-a-leader")?.retrievedAt).toBe("2026-12-12");
    expect(same.notes).toEqual([]);
    const changed = buildPartyLists(
      input([listPage("2026-12-20")], prev, leaderPage("見本 花子", "代表", "2026-12-20")),
    );
    expect(changed.roles.map((r) => [r.id, r.from])).toEqual([["role-party-a-m2", "2026-12-20"]]);
    expect(changed.notes).toEqual([
      "A党の代表者が変わった（代表 架空 一郎 → 代表 見本 花子）。党のサイトの代表者のページを確かめる",
    ]);
  });
});

describe("政党の所属の取り込み（取得・準備中・失敗）", () => {
  const ctx = { people: PEOPLE, memberships: MEMBERSHIPS, factions: FACTIONS };
  const fakeSite = (terms: PartySite["terms"], read: PartySite["read"]): PartySite => ({
    ...site,
    host: "example.com",
    minIntervalMs: 0,
    terms,
    read,
    // 代表者は一覧と同じページから読む（同じ日の取得を使い回す）
    leader: {
      label: "所属議員",
      read: async (get) => {
        const url = "https://example.com/list";
        await get(url);
        return { url, rawUrl: url, title: "代表", name: "架空 一郎", kana: null };
      },
    },
  });
  const fetcherWith = (body: string, status = 200) => {
    const requested: string[] = [];
    const fetcher = new PoliteFetcher({
      minIntervalMs: 0,
      retries: 0,
      fetchImpl: (async (url: string) => {
        requested.push(String(url));
        return new Response(body, { status });
      }) as typeof fetch,
    });
    return { fetcher, requested };
  };

  it("利用条件の返事を待っている党があれば、どの党のサイトも取得せず前回のデータのまま", async () => {
    const { fetcher, requested } = fetcherWith("x");
    const ok = fakeSite({ status: "none" }, async () => []);
    const pending = fakeSite({ status: "pending", inquiredOn: "2026-12-11" }, async () => []);
    const notYet = {
      ...fakeSite({ status: "pending", inquiredOn: null }, async () => []),
      name: "B党",
    };
    const r = await buildPartyListsOrKeepPrevious(fetcher, tempDir("party-"), ctx, null, [
      ok,
      pending,
      notYet,
    ]);
    expect(requested).toEqual([]);
    expect(r).toMatchObject({ parties: [], partyMemberships: [], sources: [], fallback: null });
    expect(r.summary[0]).toBe(
      "利用条件の返事を待つと決めた党がある（A党・B党（まだ問い合わせていない））。どの党のサイトも取得せず、前回のデータのまま",
    );
  });

  it("取得して一覧を読み、原本の保存先と取得日を出典に記録する", async () => {
    const { fetcher, requested } = fetcherWith("架空 一郎");
    const s = fakeSite({ status: "none" }, async (get) => {
      const url = "https://example.com/list";
      return [{ url, house: null, rawUrl: url, members: [listed(await get(url), null, "衆議院")] }];
    });
    const r = await buildPartyListsOrKeepPrevious(fetcher, tempDir("party-"), ctx, null, [s]);
    expect(r.fallback).toBeNull();
    // 代表者は一覧と同じページなので、取得は1回
    expect(requested).toEqual(["https://example.com/list"]);
    expect(r.partyMemberships.map((pm) => pm.personId)).toEqual(["m1"]);
    expect(r.sources[0]?.raw?.path).toMatch(/^data\/raw\/example\.com\/\d{4}-\d{2}-\d{2}\/list$/);
    expect(r.parties[0]?.leader.value).toEqual({ title: "代表", name: "架空 一郎" });
    expect(r.roles.map((x) => x.personId)).toEqual(["m1"]);
    expect(new Set(r.sources.map((x) => x.url))).toEqual(new Set(["https://example.com/list"]));
    // リンク先を規約で決めている党は、一覧も代表者のページも、出典のリンクをそこにする（取得するページは同じ）
    const top = await buildPartyListsOrKeepPrevious(
      fetcherWith("架空 一郎").fetcher,
      tempDir("party-"),
      ctx,
      null,
      [{ ...s, citeTop: { url: "https://example.com/", listPage: "議員検索" } }],
    );
    expect(top.sources.map((x) => x.title)).toEqual([
      "A党の所属国会議員の一覧（「議員検索」のページ。リンクはトップページ）",
      "A党の所属議員（代表者。リンクはトップページ）",
    ]);
    expect(new Set(top.sources.map((x) => x.url))).toEqual(new Set(["https://example.com/"]));
    expect(top.sources[0]?.raw?.path).toMatch(/\/list$/);
  });

  it("取得や読み取りに失敗したり、決められない人がいたりすれば、前回のデータのまま進み、失敗を返す", async () => {
    const keptRole = {
      id: "role-party-a-m1",
      personId: "m1",
      kind: "party" as const,
      title: "代表",
      orgId: "party-a",
      from: "2026-12-01",
      to: null,
      sourceId: "src-party-a-leader",
    };
    const prev = {
      parties: [],
      partyMemberships: [] as PartyMembership[],
      sources: [
        {
          id: "src-party-a-leader",
          url: "https://example.com/list",
          title: "x",
          publisher: "A党",
          retrievedAt: "2026-12-01",
          licenseId: "party-site",
        },
      ] as Source[],
      // 前回の役職（党の役職だけを残す）
      roles: [
        keptRole,
        { ...keptRole, id: "role-x", kind: "committee" as const, orgId: "c-1", title: "委員" },
      ],
    };
    const failing = fakeSite({ status: "none" }, async (get) => {
      await get("https://example.com/list");
      return [];
    });
    const { fetcher } = fetcherWith("x", 404);
    const r = await buildPartyListsOrKeepPrevious(fetcher, tempDir("party-"), ctx, prev, [failing]);
    expect(r.fallback).toContain("政党の所属の取り込みに失敗したので、前回のデータのまま");
    expect(r.roles).toEqual([keptRole]);
    expect(r.sources.map((x) => x.id)).toEqual(["src-party-a-leader"]);
    const unknown = fakeSite({ status: "none" }, async (get) => {
      await get("https://example.com/l");
      return [
        {
          url: "https://example.com/l",
          house: null,
          rawUrl: "https://example.com/l",
          members: [listed("不明 五郎", null, null)],
        },
      ];
    });
    const r2 = await buildPartyListsOrKeepPrevious(
      fetcherWith("x").fetcher,
      tempDir("party-"),
      ctx,
      prev,
      [unknown],
    );
    expect(r2.fallback).toContain("「不明 五郎」が衆議院・参議院の議員の中に見つからない");
    const tooFast = { ...unknown, minIntervalMs: 5000 };
    const r3 = await buildPartyListsOrKeepPrevious(
      fetcherWith("x").fetcher,
      tempDir("party-"),
      ctx,
      prev,
      [tooFast],
    );
    expect(r3.fallback).toContain("間隔が 5000 ミリ秒より短い");
  });

  /** 一覧が1ページだけの党。members が null なら読めない */
  const party = (key: string, members: ListedMember[] | null): PartySite => ({
    ...fakeSite({ status: "none" }, async (get) => {
      const url = `https://example.com/${key}`;
      await get(url);
      if (members === null) throw new Error(`${key} が読めない`);
      return [{ url, house: null, rawUrl: url, members }];
    }),
    id: `party-${key}`,
    slug: key,
    name: `${key.toUpperCase()}党`,
  });
  const ichiro = listed("架空 一郎", null, "衆議院");
  const hanako = listed("見本 花子", null, "衆議院");
  const run = (
    sites: PartySite[],
    prev: Parameters<typeof buildPartyListsOrKeepPrevious>[3],
    over: Partial<typeof ctx> = {},
  ) =>
    buildPartyListsOrKeepPrevious(
      fetcherWith("x").fetcher,
      tempDir("party-"),
      { ...ctx, ...over },
      prev,
      sites,
    );
  const open = (r: { partyMemberships: PartyMembership[] }) =>
    r.partyMemberships.filter((pm) => pm.to === null).map((pm) => `${pm.partyId} ${pm.personId}`);

  it("失敗した党に前回のデータがなければ（初めて足した党など）、残りの党を試したうえで、どの党も載せない", async () => {
    const { fetcher, requested } = fetcherWith("x");
    const r = await buildPartyListsOrKeepPrevious(fetcher, tempDir("party-"), ctx, null, [
      party("a", null),
      party("b", [ichiro]),
      party("c", null),
    ]);
    expect(requested.filter((u) => /\/[abc]$/.test(u))).toHaveLength(3);
    expect(r.fallback).toContain("A党：a が読めない / C党：c が読めない（3党のうち、読めた党 1）");
    expect([r.parties, r.partyMemberships, r.sources]).toEqual([[], [], []]);
    // 前回のデータがある党とない党が一緒に失敗したときも、どの党も前回のまま
    const prev = await run([party("a", [ichiro]), party("b", [])], null);
    const both = await run([party("a", null), party("b", [hanako]), party("c", null)], prev);
    expect(both.parties).toEqual(prev.parties);
    expect(open(both)).toEqual(["party-a m1"]);
  });

  it("前回のデータがある党が読めなければ、その党だけを前回のままにして、ほかの党は更新する（決定事項70）", async () => {
    const prev = await run([party("a", [ichiro]), party("b", [])], null);
    expect(prev.fallback).toBeNull();
    const r = await run([party("a", null), party("b", [hanako])], prev);
    expect(r.fallback).toContain("A党の一覧か代表者のページを読めなかったので、この党だけ前回");
    expect(r.fallback).toContain("ほかの1党は更新した");
    expect(r.fallback).toContain("A党：a が読めない");
    expect(r.notes[0]).toBe(r.fallback);
    expect(open(r)).toEqual(["party-a m1", "party-b m2"]);
    expect(r.parties).toEqual([{ ...prev.parties[0], listUnread: true }, prev.parties[1]]);
    // 党の役職と出典も前回のまま
    expect(r.roles).toEqual(prev.roles);
    expect(r.sources.filter((x) => x.id.startsWith("src-party-a"))).toEqual(
      prev.sources.filter((x) => x.id.startsWith("src-party-a")),
    );
    expect(new Set(r.sources.map((x) => x.id)).size).toBe(r.sources.length);
    // 読めるようになれば、印が外れる
    const again = await run([party("a", [ichiro]), party("b", [hanako])], r);
    expect([again.fallback, again.parties]).toEqual([null, prev.parties]);
  });

  it("決められない人がいた党も、その党だけを前回のままにする", async () => {
    const prev = await run([party("a", [ichiro]), party("b", [])], null);
    const r = await run(
      [party("a", [ichiro, listed("不明 五郎", null, null)]), party("b", [hanako])],
      prev,
    );
    expect(r.fallback).toContain("「不明 五郎」が衆議院・参議院の議員の中に見つからない");
    expect(r.parties.map((p) => p.listUnread)).toEqual([true, undefined]);
    expect(open(r)).toEqual(["party-a m1", "party-b m2"]);
  });

  it("どの党のサイトも読めなければ、これまでどおり全部を前回のままにする（印は付けない）", async () => {
    const prev = await run([party("a", [ichiro]), party("b", [hanako])], null);
    const r = await run([party("a", null), party("b", null)], prev);
    expect(r.fallback).toContain("政党の所属の取り込みに失敗したので、前回のデータのまま");
    expect(r.parties).toEqual(prev.parties);
    expect(open(r)).toEqual(open(prev));
  });

  it("読めない党の人が、ほかの党の一覧に新しく載ったら、読めない党の所属を、その一覧を確かめた日で終わらせる（決定事項83）", async () => {
    const prev = await run([party("a", [ichiro, hanako]), party("b", [])], null);
    expect(prev.roles.map((r) => `${r.orgId} ${r.personId}`)).toEqual(["party-a m1"]);
    const moved = await run([party("a", null), party("b", [ichiro])], prev);
    // 移っていない人は、前回のまま残す
    expect(open(moved)).toEqual(["party-a m2", "party-b m1"]);
    const joined = moved.partyMemberships.find((pm) => pm.partyId === "party-b");
    const before = prev.partyMemberships.find((pm) => pm.personId === "m1");
    expect(moved.partyMemberships.filter((pm) => pm.to !== null)).toEqual([
      {
        ...before,
        to: joined?.from,
        sourceId: joined?.sourceId,
        note: partyMovedNote("A党の所属国会議員の一覧", "B党の所属国会議員の一覧"),
      },
    ]);
    // 代表者だった人の、読めない党の役職は残さない（代表者の欄の氏名は、前に読めたまま）
    expect(moved.roles.filter((r) => r.orgId === "party-a")).toEqual([]);
    expect(moved.parties[0]?.leader).toEqual(prev.parties[0]?.leader);
    expect(moved.notes.join("\n")).toContain(
      "A党の一覧は今回読めなかったが、前回まで載っていた架空 一郎がB党の一覧に新しく載ったので、A党の所属を終わらせた",
    );
    // 次の晩も読めなくても、終わったまま。同じ注意は出さない
    const next = await run([party("a", null), party("b", [ichiro])], moved);
    expect(next.partyMemberships).toEqual(moved.partyMemberships);
    expect(next.notes.join("\n")).not.toContain("所属を終わらせた");
    // 前と同じ中身でまた読めて、まだ載っていれば、ずっと載っていたとみて、終わらせた記録を元に戻す（重ねない）
    const again = await run([party("a", [ichiro, hanako]), party("b", [ichiro])], next);
    expect(again.partyMemberships.filter((pm) => pm.partyId === "party-a")).toEqual(
      prev.partyMemberships.filter((pm) => pm.partyId === "party-a"),
    );
    expect(open(again).sort()).toEqual(["party-a m1", "party-a m2", "party-b m1"]);
    expect(again.roles.filter((r) => r.orgId === "party-a")).toEqual(
      prev.roles.filter((r) => r.orgId === "party-a"),
    );
    expect(again.notes.join("\n")).toContain("終わらせていた所属を元に戻した");
  });

  it("中身の変わった一覧で、終わらせた人がまた載っていれば、その日から新しい記録にする（決定事項83）", async () => {
    const prev = await run([party("a", [ichiro, hanako]), party("b", [])], null);
    const moved = await run([party("a", null), party("b", [ichiro])], prev);
    const back = (r: typeof moved, to: string) => ({
      ...r,
      partyMemberships: r.partyMemberships.map((pm) =>
        pm.to === null ? pm : { ...pm, from: "2026-01-01", to },
      ),
    });
    const again = await run(
      [party("a", [ichiro]), party("b", [ichiro])],
      back(moved, "2026-01-02"),
    );
    const own = again.partyMemberships.filter(
      (pm) => pm.partyId === "party-a" && pm.personId === "m1",
    );
    expect(own.map((pm) => pm.to)).toEqual(["2026-01-02", null]);
    expect((own[1]?.from ?? "") > "2026-01-02").toBe(true);
  });

  it("2つの党の両方に載っている議員がほかにいれば、新しく載った人の所属を終わらせず、注意だけ出す（決定事項83）", async () => {
    const prev = await run([party("a", [ichiro, hanako]), party("b", [hanako])], null);
    const r = await run([party("a", null), party("b", [hanako, ichiro])], prev);
    expect(open(r).sort()).toEqual(["party-a m1", "party-a m2", "party-b m1", "party-b m2"]);
    const text = r.notes.join("\n");
    expect(text).not.toContain("所属を終わらせた");
    expect(text).toContain("両方に載るようになった議員がいる：架空 一郎（B党）");
  });

  it("同じ晩に2つの党へ新しく載ったら、両方の党の名前を知らせる。読めない党の一覧のほうが新しければ終わらせない", async () => {
    const prev = await run([party("a", [ichiro]), party("b", []), party("c", [])], null);
    const two = [party("a", null), party("b", [ichiro]), party("c", [ichiro])];
    const r = await run(two, prev);
    expect(open(r)).toEqual(["party-b m1", "party-c m1"]);
    expect(r.notes.join("\n")).toContain("B党とC党の一覧に新しく載ったので、A党の所属を終わらせた");
    const later = await run(two, {
      ...prev,
      sources: prev.sources.map((s) =>
        s.id === "src-party-a" ? { ...s, retrievedAt: "2999-01-01" } : s,
      ),
    });
    expect(open(later)).toEqual(["party-a m1", "party-b m1", "party-c m1"]);
    expect(later.notes.join("\n")).not.toContain("所属を終わらせた");
  });

  it("前回から両方の党の一覧に載っている人は、片方が読めなくなっても、どちらの所属も終わらせない", async () => {
    const prev = await run([party("a", [ichiro]), party("b", [ichiro])], null);
    expect(open(prev)).toEqual(["party-a m1", "party-b m1"]);
    const r = await run([party("a", null), party("b", [ichiro])], prev);
    expect(open(r)).toEqual(["party-a m1", "party-b m1"]);
    // 両方とも読めなければ、どちらかに移ったとはみない
    const none = await run([party("a", null), party("b", null), party("c", [hanako])], {
      ...prev,
      parties: [...prev.parties, { ...prev.parties[0], id: "party-c" } as Party],
    });
    expect(open(none)).toEqual(["party-a m1", "party-b m1", "party-c m2"]);
  });

  it("読めない党の人が議員でなくなれば、注意に出す。その人の党の役職は残さない", async () => {
    const prev = await run([party("a", [ichiro]), party("b", [])], null);
    const left = await run([party("a", null), party("b", [])], prev, {
      memberships: MEMBERSHIPS.map((m) => (m.personId === "m1" ? { ...m, to: "2099-12-31" } : m)),
    });
    expect(left.notes.join("\n")).toContain("いまは議員でない人がいる：架空 一郎");
    expect(left.roles.filter((x) => x.orgId === "party-a")).toEqual([]);
  });
});

describe("運営者が見て登録した一覧（決定事項44）", () => {
  const never = async () => {
    throw new Error("取得してはいけない");
  };
  const byHandSite: PartySite = {
    ...site,
    host: "example.com",
    minIntervalMs: 0,
    terms: { status: "none" },
    read: never,
    leader: { label: "党概要", read: never },
    byHand: {
      since: "2026-12-18",
      reason: "403",
      pages: {
        衆議院: "https://example.com/shu",
        参議院: "https://example.com/san",
      },
      leaderUrl: "https://example.com/about",
    },
  };
  const reg = (over: Partial<CuratedPartyList> = {}): CuratedPartyList => ({
    partyId: "party-a",
    pages: [
      { house: "衆議院", count: 1, members: [{ name: "見本 花子", kana: "みほん はなこ" }] },
      { house: "参議院", count: 1, members: [{ name: "架空 一郎", kana: "かくう いちろう" }] },
    ],
    leader: { title: "代表", name: "架空 一郎" },
    checkedAt: "2026-12-19",
    ...over,
  });
  const run = async (
    registered: CuratedPartyList[],
    over: {
      today?: string;
      memberships?: Membership[];
      factions?: Faction[];
      sites?: PartySite[];
      prev?: Parameters<typeof buildPartyListsOrKeepPrevious>[3];
    } = {},
  ) => {
    const requested: string[] = [];
    const fetcher = new PoliteFetcher({
      minIntervalMs: 0,
      retries: 0,
      fetchImpl: (async (url: string) => {
        requested.push(String(url));
        return new Response("x");
      }) as typeof fetch,
    });
    const r = await buildPartyListsOrKeepPrevious(
      fetcher,
      tempDir("party-"),
      {
        people: PEOPLE,
        memberships: over.memberships ?? MEMBERSHIPS,
        factions: over.factions ?? FACTIONS,
      },
      over.prev ?? null,
      over.sites ?? [byHandSite],
      async () => registered,
      over.today ?? "2026-12-20",
    );
    return { r, requested };
  };

  it("サイトにつながずに、登録した一覧で突き合わせる。出典は原本なしで、確かめた日を取得日にする", async () => {
    const { r, requested } = await run([reg()]);
    expect([requested, r.fallback, r.notes]).toEqual([[], null, []]);
    expect(r.partyMemberships.map((pm) => [pm.personId, pm.from])).toEqual([
      ["m2", "2026-12-19"],
      ["m5", "2026-12-19"],
    ]);
    expect(r.parties[0]).toMatchObject({
      listByHand: true,
      leader: { value: { title: "代表", name: "架空 一郎" } },
    });
    expect(() => Party.parse(r.parties[0])).not.toThrow();
    expect(r.roles.map((x) => x.personId)).toEqual(["m5"]);
    expect(r.sources.map((s) => [s.url, s.title, s.retrievedAt, s.raw])).toEqual([
      [
        "https://example.com/shu",
        "A党の所属国会議員の一覧（衆議院）（運営者が見て登録）",
        "2026-12-19",
        undefined,
      ],
      [
        "https://example.com/san",
        "A党の所属国会議員の一覧（参議院）（運営者が見て登録）",
        "2026-12-19",
        undefined,
      ],
      [
        "https://example.com/about",
        "A党の党概要（代表者。運営者が見て登録）",
        "2026-12-19",
        undefined,
      ],
    ]);
    for (const s of r.sources) expect(() => Source.parse(s)).not.toThrow();
  });

  it("確かめ直すと出典の日付は新しくなるが、載り続けている人の始まりの日は前のまま。外した人は、確かめた日に終わる", async () => {
    const first = (await run([reg()])).r;
    const { r } = await run(
      [
        reg({
          pages: [
            { house: "衆議院", count: 1, members: [{ name: "見本 花子", kana: "みほん はなこ" }] },
            { house: "参議院", count: 0, members: [] },
          ],
          checkedAt: "2027-01-15",
        }),
      ],
      { prev: first, today: "2027-01-16" },
    );
    expect(r.partyMemberships.map((pm) => [pm.personId, pm.from, pm.to])).toEqual([
      ["m2", "2026-12-19", null],
      ["m5", "2026-12-19", "2027-01-15"],
    ]);
    expect(new Set(r.sources.map((s) => s.retrievedAt))).toEqual(new Set(["2027-01-15"]));
  });

  it("登録がない・院が欠けている・先の日付・使わない党の登録なら、前回のデータのまま進む", async () => {
    expect((await run([])).r.fallback).toContain(
      "A党：自動の取り込みで取得できない党なので、運営者が一覧を見て data/curated/party-lists/party-a.json に登録する（まだ登録がない）",
    );
    const [shu] = reg().pages;
    expect((await run([reg({ pages: shu ? [shu] : [] })])).r.fallback).toContain(
      "party-a.json に参議院の一覧がない",
    );
    expect((await run([reg({ checkedAt: "2026-12-21" })])).r.fallback).toContain("先の日付");
    expect((await run([reg(), reg({ partyId: "party-z" })])).r.fallback).toContain(
      "登録した一覧を使わない党の登録がある（party-z）",
    );
  });

  it("登録に誤りがあれば、ほかの党のサイトにもつながずに止める", async () => {
    const b: PartySite = { ...byHandSite, id: "party-b", name: "B党", read: never };
    delete (b as { byHand?: unknown }).byHand;
    const { r, requested } = await run([], { sites: [b, byHandSite] });
    expect(requested).toEqual([]);
    expect(r.fallback).toContain("まだ登録がない）（2党のうち、読めた党 0）");
    expect(r.fallback).not.toContain("取得してはいけない");
  });

  it("読めない党の人が、登録した一覧に新しく載っても、読めない党の所属は終わらせず、注意に出す（決定事項83）", async () => {
    const auto = (name: string, members: ListedMember[] | null): PartySite => ({
      ...site,
      id: `party-${name}`,
      slug: name,
      name: `${name}党`,
      host: "example.com",
      minIntervalMs: 0,
      terms: { status: "none" },
      read: async (get) => {
        const url = `https://example.com/${name}`;
        await get(url);
        if (members === null) throw new Error("読めない");
        return [{ url, house: null, rawUrl: url, members }];
      },
      leader: {
        label: "党役員",
        read: async (get) => {
          const url = `https://example.com/${name}-leader`;
          await get(url);
          return { url, rawUrl: url, title: "代表", name: "党外 太郎", kana: null };
        },
      },
    });
    const [, san] = reg().pages;
    const before = reg({
      pages: san ? [{ house: "衆議院", count: 0, members: [] }, san] : [],
      checkedAt: "2026-12-18",
    });
    const prev = (
      await run([before], {
        sites: [byHandSite, auto("auto", [listed("見本 花子", null, "衆議院")]), auto("other", [])],
      })
    ).r;
    expect(prev.fallback).toBeNull();
    const { r } = await run([reg()], {
      sites: [byHandSite, auto("auto", null), auto("other", [])],
      // 中身が変わらない一覧の取得日は、読めていても前のまま。登録を見た日のほうが後でも、移った日とは決められない
      prev: {
        ...prev,
        sources: prev.sources.map((x) =>
          x.id === "src-party-auto" ? { ...x, retrievedAt: "2026-12-10" } : x,
        ),
        partyMemberships: prev.partyMemberships.map((pm) =>
          pm.partyId === "party-auto" ? { ...pm, from: "2026-12-10" } : pm,
        ),
      },
    });
    expect(
      r.partyMemberships.filter((pm) => pm.personId === "m2").map((pm) => [pm.partyId, pm.to]),
    ).toEqual([
      ["party-a", null],
      ["party-auto", null],
    ]);
    const text = r.notes.join("\n");
    expect(text).not.toContain("所属を終わらせた");
    expect(text).toContain(
      "両方に載るようになった議員がいる：見本 花子（A党）。auto党のページを見て",
    );
    // 運営者が読めない党のページを見て終わらせたら、次の晩もそのまま
    const ended = r.partyMemberships.map((pm) =>
      pm.partyId === "party-auto"
        ? { ...pm, to: pm.from, note: partyMovedNote("auto党の一覧", "A党の一覧") }
        : pm,
    );
    const next = await run([reg()], {
      sites: [byHandSite, auto("auto", null), auto("other", [])],
      prev: { ...r, partyMemberships: ended },
    });
    expect(next.r.partyMemberships).toEqual(ended);
    expect(next.r.notes.join("")).not.toContain("見本 花子");
  });

  it("登録に誤りがあれば、ほかの党が読めていても、どの党も前回のままにする（「読めなかった党」の印は付けない）", async () => {
    const auto = (members: ListedMember[]): PartySite => ({
      ...site,
      id: "party-auto",
      slug: "auto",
      name: "自動党",
      host: "example.com",
      minIntervalMs: 0,
      terms: { status: "none" },
      read: async (get) => {
        const url = "https://example.com/auto";
        await get(url);
        return [{ url, house: null, rawUrl: url, members }];
      },
      leader: {
        label: "所属議員",
        read: async (get) => {
          const url = "https://example.com/auto";
          await get(url);
          return { url, rawUrl: url, title: "代表", name: "別の 代表", kana: null };
        },
      },
    });
    const sites = (members: ListedMember[]) => ({ sites: [byHandSite, auto(members)] });
    const prev = (await run([reg()], sites([]))).r;
    expect(prev.fallback).toBeNull();
    const [, san] = reg().pages;
    const wrong: Partial<CuratedPartyList>[] = [
      { pages: san ? [{ house: "衆議院", count: 0, members: [] }, san] : [] }, // 外したのに見た日が前のまま
      {
        pages: san
          ? [{ house: "衆議院", count: 1, members: [{ name: "不明 五郎", kana: "ふめい" }] }, san]
          : [],
        checkedAt: "2026-12-20",
      }, // 突き合わせられない人
    ];
    for (const w of wrong) {
      const { r } = await run([reg(w)], {
        prev,
        ...sites([listed("架空 一郎", null, "衆議院")]),
      });
      expect(r.fallback).toContain("前回のデータのまま");
      expect(r.parties).toEqual(prev.parties);
      expect(r.partyMemberships).toEqual(prev.partyMemberships);
    }
  });

  it("中身を直したのに見た日が前のままなら止める。見た日だけを新しくするのはよい", async () => {
    const prev = (await run([reg()])).r;
    const [, san] = reg().pages;
    const shu = (name: string, kana: string) => ({
      house: "衆議院" as const,
      count: 1,
      members: [{ name, kana }],
    });
    const pages = san ? [shu("架空 一郎", "かくう いちろう"), san] : [];
    const same = "変わったのに、checkedAt が前の 2026-12-19 より後でない（2026-12-19）";
    const more = (...ms: [string, string][]) => ({
      house: "衆議院" as const,
      count: ms.length,
      members: ms.map(([name, kana]) => ({ name, kana })),
    });
    const changes: Partial<CuratedPartyList>[] = [
      { pages }, // 入れ替えた
      { pages: san ? [more(), san] : [] }, // 外しただけ
      {
        pages: san
          ? [more(["見本 花子", "みほん はなこ"], ["架空 一郎", "かくう いちろう"]), san]
          : [],
      }, // 足しただけ
      { leader: { title: "代表", name: "見本 花子" } },
      { leader: { title: "党首", name: "架空 一郎" } },
    ];
    for (const c of changes) {
      expect((await run([reg(c)], { prev })).r.fallback).toContain(same);
      // 前より古い日にしても止める
      expect((await run([reg({ ...c, checkedAt: "2026-12-18" })], { prev })).r.fallback).toContain(
        "より後でない（2026-12-18）",
      );
      expect((await run([reg({ ...c, checkedAt: "2026-12-20" })], { prev })).r.fallback).toBeNull();
    }
    expect((await run([reg()], { prev })).r.fallback).toBeNull();
    expect((await run([reg({ checkedAt: "2026-12-20" })], { prev })).r.fallback).toBeNull();
    const moved = (await run([reg({ pages, checkedAt: "2026-12-20" })], { prev })).r;
    expect(moved.fallback).toBeNull();
    expect(moved.partyMemberships.map((pm) => [pm.personId, pm.from, pm.to])).toEqual([
      ["m2", "2026-12-19", "2026-12-20"],
      ["m5", "2026-12-19", null],
      ["m1", "2026-12-20", null],
    ]);
  });

  it(`${BY_HAND_STALE_DAYS}日を過ぎたら、見直すよう知らせる`, async () => {
    const at = async (today: string) => (await run([reg()], { today })).r.notes;
    expect(await at("2027-01-23")).toEqual([]);
    expect((await at("2027-01-24"))[0]).toContain(
      "A党の一覧は、運営者が 2026-12-19 に見て登録したもので、35日を過ぎた",
    );
  });

  it("古くなったおそれのある人を知らせる：会派の名前が党名と同じ人・登録のあとで議員になった人・ほかの党の一覧にも載った人", async () => {
    const late = { ...membership("m1", "衆議院"), from: "2026-12-20" };
    const named = { ...membership("m3", "参議院") };
    const { r } = await run([reg()], {
      memberships: [late, membership("m2", "衆議院"), named, membership("m5", "参議院")],
      factions: [{ id: "f-a", name: "A党" } as Faction],
    });
    expect(r.notes).toEqual([
      "政党の所属：A党の一覧（2026-12-19 に運営者が見て登録）に、その後に載ったかもしれない議員がいる：架空 一郎（会派がA党）、試作 次郎（会派がA党）。A党の一覧を見直す",
    ]);
    // 見た日と同じ日に議員になった人は、一覧を見たときに載っていたはずなので出さない
    const sameDay = { ...late, from: "2026-12-19" };
    expect(
      (await run([reg()], { memberships: [...MEMBERSHIPS.slice(1), sameDay] })).r.notes,
    ).toEqual([]);
    const other = await run([reg()], { memberships: [...MEMBERSHIPS.slice(1), late] });
    expect(other.r.notes).toEqual([
      "政党の所属：A党の一覧（2026-12-19 に運営者が見て登録）に、その後に載ったかもしれない議員がいる：架空 一郎（登録のあとで議員になった）。A党の一覧を見直す",
    ]);
    const url = "https://example.com/b";
    const b: PartySite = {
      ...byHandSite,
      id: "party-b",
      slug: "b",
      name: "B党",
      byHand: undefined as never,
      read: async (get) => {
        await get(url);
        return [{ url, house: null, rawUrl: url, members: [listed("見本 花子", null, "衆議院")] }];
      },
      leader: {
        label: "役員",
        read: async (get) => {
          await get(url);
          return { url, rawUrl: url, title: "代表", name: "党外 太郎", kana: null };
        },
      },
    };
    const both = await run([reg()], { sites: [byHandSite, b] });
    expect(both.r.fallback).toBeNull();
    expect(both.r.notes).toEqual([
      "政党の所属：A党の一覧（2026-12-19 に運営者が見て登録）と、ほかの党の一覧の両方に載るようになった議員がいる：見本 花子（B党）。A党の一覧を見直す",
    ]);
    // 次の晩も同じなら、くり返さない
    const again = await run([reg()], { sites: [byHandSite, b], prev: both.r });
    expect([again.r.fallback, again.r.notes]).toEqual([null, []]);
    // 前回は片方だけに載っていた人が、もう片方にも載ったら出す
    const onlyA = await run([reg()], { sites: [byHandSite, b], prev: (await run([reg()])).r });
    expect(onlyA.r.notes).toEqual(both.r.notes);
    const onlyB = {
      ...both.r,
      partyMemberships: both.r.partyMemberships.filter(
        (pm) => pm.partyId !== "party-a" || pm.personId !== "m2",
      ),
    };
    const joined = await run([reg({ checkedAt: "2026-12-20" })], {
      sites: [byHandSite, b],
      prev: onlyB,
    });
    expect(joined.r.notes[0]).toContain("両方に載るようになった議員がいる：見本 花子（B党）");
    // 書き出す順は、党の並びのまま（登録した党が後ろにあっても）
    const order = await run([reg()], { sites: [b, byHandSite] });
    expect(order.r.parties.map((p) => p.id)).toEqual(["party-b", "party-a"]);
    // 登録の人が議員でなくなったら知らせる（所属は、登録を直すまで続く）
    const prev = (await run([reg()])).r;
    const gone = MEMBERSHIPS.map((m) => (m.personId === "m2" ? { ...m, to: "2026-12-19" } : m));
    const left = await run([reg()], { prev, memberships: gone });
    expect(left.r.notes).toEqual([
      "政党の所属：A党の一覧（2026-12-19 に運営者が見て登録）に、いまは議員でない人がいる：見本 花子。A党の一覧を見直す",
    ]);
    // 見直しても党の一覧に残っていれば、もう出さない
    const seen = await run([reg({ checkedAt: "2026-12-20" })], { prev, memberships: gone });
    expect([seen.r.fallback, seen.r.notes]).toEqual([null, []]);
    // 取得した党には付けない
    expect(both.r.parties.map((p) => p.listByHand)).toEqual([true, undefined]);
  });
});
