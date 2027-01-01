import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  changesOfCommittee,
  changesOfFaction,
  changesOfParty,
  checkIntegrity,
  pageDataEntries,
} from "@gikai-lens/core";
import { loadDataset, writeDataset } from "@gikai-lens/core/node";
import { Change, type Dataset, type Source } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { type ChangeInput, recordChanges } from "../src/normalize/changes.ts";
import { generateSampleDataset, SAMPLE_DATE } from "../src/sample/generate.ts";
import { tempDir } from "./temp-dir.ts";

const DATE = "2026-12-17";
const SHU = "kokkai-shugiin";
const SAN = "kokkai-sangiin";

const source = (id: string, sha: string, retrievedAt = "2026-12-16"): Source => ({
  id,
  url: `https://example.com/${id}`,
  title: `資料 ${id}`,
  publisher: "架空の院",
  retrievedAt,
  raw: { path: `data/raw/${id}`, sha256: sha.repeat(64) },
  licenseId: "shugiin",
});
const person = (id: string, name: string, kana: string) =>
  ({
    id,
    name: { value: name, sourceId: "src-list" },
    nameKana: { value: kana, sourceId: "src-list" },
  }) as Dataset["people"][number];
const membership = (
  personId: string,
  factionId = "shugiin-ko",
  over: Partial<Dataset["memberships"][number]> = {},
) =>
  ({
    id: `ms-${personId}-shugiin`,
    personId,
    chamberId: SHU,
    from: "2026-02-08",
    to: null,
    districtId: { value: "d1", sourceId: "src-list" },
    affiliations: [{ value: { factionId, from: "2026-02-08", to: null }, sourceId: "src-list" }],
    ...over,
  }) as Dataset["memberships"][number];
const committee = (id: string, name: string, chamberId = SHU) =>
  ({
    id,
    chamberId,
    slug: id,
    name,
    kind: "standing",
    sourceId: "src-committees",
  }) as Dataset["committees"][number];
const role = (
  personId: string,
  title: string,
  orgId: string | null = "shugiin-naikaku",
  kind: "committee" | "chamber" | "cabinet" | "party" = "committee",
  sourceId = `src-${kind}`,
) =>
  ({
    id: `role-${orgId ?? kind}-${personId}`,
    personId,
    kind,
    title,
    orgId,
    from: "2026-11-01",
    to: null,
    sourceId,
  }) as Dataset["roles"][number];

const IDS = [
  "src-list",
  "src-factions",
  "src-committees",
  "src-committee",
  "src-chamber",
  "src-cabinet",
  "src-party",
];
/** 前回（原本のハッシュは 0）と、すべての資料が新しくなった今回（1） */
const base = (sha: string): ChangeInput => ({
  chambers: [{ id: SHU }, { id: SAN }] as Dataset["chambers"],
  people: [
    person("m1", "架空 一郎", "かくう いちろう"),
    person("m2", "見本 花子", "みほん はなこ"),
    person("m3", "例示 次郎", "れいじ じろう"),
  ],
  memberships: [membership("m1"), membership("m2")],
  factions: [
    { id: "shugiin-ko", chamberId: SHU, name: "甲党", sourceId: "src-factions", validTo: null },
    { id: "shugiin-otsu", chamberId: SHU, name: "乙党", sourceId: "src-factions", validTo: null },
  ] as Dataset["factions"],
  committees: [committee("shugiin-naikaku", "内閣委員会")],
  roles: [role("m1", "委員")],
  parties: [],
  partyMemberships: [],
  sources: IDS.map((id) => source(id, sha, sha === "0" ? "2026-12-10" : DATE)),
});
const run = (over: Partial<ChangeInput>, prev: Partial<ChangeInput> = {}) =>
  recordChanges({ ...base("0"), ...prev }, { ...base("1"), ...over }, DATE);
/** 見やすい形 */
const brief = (cs: Change[]) =>
  cs.map((c) =>
    c.kind === "member"
      ? `${c.personId} ${c.change}`
      : c.kind === "faction"
        ? `${c.personId} ${c.from.name}→${c.to.name}`
        : c.kind === "org"
          ? `${c.org.name} ${c.change}`
          : c.kind === "party"
            ? `${c.personId} ${c.party.name} ${c.change}`
            : c.kind === "party-leader"
              ? `${c.personId} ${c.name} ${c.party.name} ${c.from}→${c.to}`
              : c.kind === "dissolution"
                ? `${c.chamberId} 解散 ${c.dissolvedOn}`
                : c.kind === "general-election"
                  ? `${c.chamberId} 切り替え ${c.electionName}`
                  : `${c.personId} ${c.committee?.name ?? c.roleKind} ${c.from}→${c.to}`,
  );

describe("総選挙のあとの議員に切り替えた晩（決定事項47）", () => {
  const D = "2026-12-01";
  const election = { id: "election-52", name: "第52回衆議院議員総選挙", chamberId: SHU };
  const ended = (id: string) => membership(id, "shugiin-ko", { to: D, end: { sourceId: "src-x" } });
  const again = (id: string, factionId = "shugiin-otsu") =>
    membership(id, factionId, { id: `ms-${id}-shugiin-2`, from: "2026-12-10" });
  const san = { ...membership("m3", "sangiin-hei"), id: "ms-m3-sangiin", chamberId: SAN };
  const party = (over = {}) =>
    ({
      id: "party-ko",
      name: "甲",
      leader: { value: null, sourceId: "src-party" },
      ...over,
    }) as Dataset["parties"][number];
  const listed = (personId: string) =>
    ({
      personId,
      partyId: "party-ko",
      from: "2026-12-01",
      to: null,
      sourceId: "src-party",
    }) as Dataset["partyMemberships"][number];
  const prev: ChangeInput = {
    ...base("0"),
    chambers: [
      { id: SHU, dissolution: { date: D, sourceId: "src-x" } },
      { id: SAN },
    ] as Dataset["chambers"],
    memberships: [membership("m1"), membership("m2"), san],
    roles: [
      role("m1", "委員"),
      role("m1", "議長", SHU, "chamber"),
      role("m2", "国務大臣", null, "cabinet"),
      role("m3", "議長", SAN, "chamber"),
    ],
    parties: [party()],
    partyMemberships: [listed("m2")],
  };
  // m1 は再選して会派が変わり、m2 は当選せず、m4 は初めて当選した
  const next: ChangeInput = {
    ...base("1"),
    people: [...base("1").people, person("m4", "青空 四郎", "あおぞら しろう")],
    memberships: [ended("m1"), ended("m2"), again("m1"), again("m4"), san],
    factions: [
      { ...base("1").factions[0], validTo: D },
      base("1").factions[1],
      { id: "shugiin-tei", chamberId: SHU, name: "丁党", sourceId: "src-factions", validTo: null },
    ] as Dataset["factions"],
    committees: [committee("shugiin-new", "新しい委員会")],
    roles: [role("m4", "委員", "shugiin-new"), role("m3", "副議長", SAN, "chamber")],
    parties: [party()],
    partyMemberships: [listed("m1"), listed("m4")],
  };

  it("衆議院は1件だけにし、参議院の役職と、前からの議員の政党の変更は書く", () => {
    const r = recordChanges(prev, next, DATE, election);
    expect(brief(r.changes)).toEqual([
      `${SHU} 切り替え 第52回衆議院議員総選挙`,
      "m3 chamber 議長→副議長",
      "m1 甲 listed",
    ]);
    expect(r.changes[0]).toMatchObject({
      source: { title: "資料 src-list" },
      electionId: "election-52",
    });
    expect(r.changes.map((c) => Change.parse(c))).toEqual(r.changes);
    expect(r.notes).toEqual([]);
  });

  it("委員名簿をあとから取り込めた晩も、委員を1人ずつ書かない。その次の晩からは書く", () => {
    const waiting = { ...next, roles: [] };
    const filled = { ...next, roles: [role("m4", "委員", "shugiin-new")] };
    const sources = base("2").sources;
    expect(recordChanges(waiting, { ...filled, sources }, DATE).changes).toEqual([]);
    const added = { ...filled, roles: [...filled.roles, role("m1", "委員", "shugiin-new")] };
    expect(brief(recordChanges(filled, { ...added, sources }, DATE).changes)).toEqual([
      "m1 新しい委員会 null→委員",
    ]);
  });
});

describe("最近の変更を記録する（決定事項36）", () => {
  it("変わっていなければ、資料が新しくなっても記録しない", () => {
    expect(run({})).toEqual({ changes: [], notes: [] });
  });

  it("院の解散は、解散の日を初めて記録した晩に1件だけ記録する（決定事項47⑥）", () => {
    const dissolved = (date: string) =>
      [
        { id: SHU, dissolution: { sourceId: "src-kaiki", date } },
        { id: SAN },
      ] as Dataset["chambers"];
    const kaiki = source("src-kaiki", "1", "2026-12-16");
    const withKaiki = { sources: [...base("1").sources, kaiki] };
    // 初めて記録した晩：議員ごとには書かず、院の1件だけ。出典は国会会期一覧
    const first = run({ chambers: dissolved("2026-12-15"), ...withKaiki });
    expect(brief(first.changes)).toEqual(["kokkai-shugiin 解散 2026-12-15"]);
    expect(first.changes[0]).toMatchObject({
      kind: "dissolution",
      date: DATE,
      chamberId: SHU,
      dissolvedOn: "2026-12-15",
      source: { url: kaiki.url, title: kaiki.title, retrievedAt: "2026-12-16" },
    });
    expect(first.notes).toEqual([]);
    // 次の晩からは、同じ解散を記録しない（国会会期一覧の原本が変わっても）
    expect(
      run(
        { chambers: dissolved("2026-12-15"), ...withKaiki },
        { chambers: dissolved("2026-12-15") },
      ).changes,
    ).toEqual([]);
    // 解散の日が変わったら（前の記録が誤りだったなど）、新しい日を記録する
    expect(
      brief(
        run(
          { chambers: dissolved("2026-12-14"), ...withKaiki },
          { chambers: dissolved("2026-12-15") },
        ).changes,
      ),
    ).toEqual(["kokkai-shugiin 解散 2026-12-14"]);
    // 解散が終わった（総選挙のあとに切り替えた）ことは、ここでは記録しない
    expect(run({}, { chambers: dissolved("2026-12-15") }).changes).toEqual([]);
    // 院の記録より前に並ぶ（同じ晩のほかの変更より先）
    const left = run({
      chambers: dissolved("2026-12-15"),
      ...withKaiki,
      memberships: base("1").memberships.filter((m) => m.personId !== "m2"),
    });
    expect(left.changes.map((c) => c.kind)).toEqual(["dissolution", "member"]);
  });

  it("衆議院の解散の日で終えた在職（解散中に参議院へ移った人）と、その院の役職は記録しない。数えもしない（決定事項47）", () => {
    const dissolution = { sourceId: "src-kaiki", date: "2026-12-16" };
    const ended = membership("m1", "shugiin-ko", {
      to: "2026-12-16",
      end: { sourceId: "src-kaiki", note: "衆議院の解散の日" },
    });
    const chambers = [{ id: SHU, dissolution }, { id: SAN }] as Dataset["chambers"];
    const moved = { ...membership("m1"), id: "ms-m1-sangiin", chamberId: SAN };
    for (const sha of ["0", "1"]) {
      // 国会会期一覧の出典が前回と同じ晩（ふつう）も、解散を記録した晩も
      const kaiki = source("src-kaiki", sha);
      const r = recordChanges(
        // 解散は前の晩までに記録してある
        { ...base("0"), chambers, sources: [...base("0").sources, source("src-kaiki", "0")] },
        {
          ...base("1"),
          chambers,
          memberships: [ended, membership("m2"), moved],
          roles: [],
          sources: [...base("1").sources, kaiki],
        },
        DATE,
      );
      expect(brief(r.changes)).toEqual([]);
      expect(r.notes).toEqual([]);
    }
    // 終わりの出典が国会会期一覧でなければ（解散の日でも）、ふつうに議員一覧から外れたとして記録する
    for (const to of ["2026-12-15", "2026-12-16"]) {
      const left = membership("m1", "shugiin-ko", { to, end: { sourceId: "src-list" } });
      const r = recordChanges(
        base("0"),
        { ...base("1"), chambers, memberships: [left, membership("m2")], roles: [] },
        DATE,
      );
      expect(brief(r.changes)).toEqual(["m1 left", "m1 内閣委員会 委員→null"]);
    }
  });

  it("委員会の役職：加わった・外れた・役が変わった。日付は取り込みの日、出典はそのときの資料の写し", () => {
    const r = run({ roles: [role("m2", "理事")] });
    expect(brief(r.changes)).toEqual(["m2 内閣委員会 null→理事", "m1 内閣委員会 委員→null"]);
    expect(r.changes[0]).toEqual({
      kind: "role",
      date: DATE,
      source: {
        url: "https://example.com/src-committee",
        title: "資料 src-committee",
        publisher: "架空の院",
        retrievedAt: DATE,
        licenseId: "shugiin",
      },
      chamberId: SHU,
      personId: "m2",
      roleKind: "committee",
      committee: { id: "shugiin-naikaku", name: "内閣委員会" },
      from: null,
      to: "理事",
    });
    expect(brief(run({ roles: [role("m1", "委員長")] }).changes)).toEqual([
      "m1 内閣委員会 委員→委員長",
    ]);
    for (const c of r.changes) expect(Change.safeParse(c).success).toBe(true);
  });

  it("院・内閣の役職も記録する。党の役職（代表者）は、役職としては記録しない（政党の代表者で記録する）", () => {
    const r = run({
      roles: [
        role("m1", "委員"),
        role("m2", "議長", SHU, "chamber"),
        role("m2", "国務大臣", null, "cabinet"),
        role("m1", "代表", "party-a", "party"),
      ],
    });
    expect(brief(r.changes)).toEqual(["m2 chamber null→議長", "m2 cabinet null→国務大臣"]);
    expect(r.changes.map((c) => c.kind !== "org" && c.kind === "role" && c.chamberId)).toEqual([
      SHU,
      null,
    ]);
  });

  it("会派の異動、議員一覧に載った・外れた", () => {
    const moved = membership("m1", "shugiin-otsu");
    expect(brief(run({ memberships: [moved, membership("m2")] }).changes)).toEqual([
      "m1 甲党→乙党",
    ]);
    const joined = run({ memberships: [membership("m1"), membership("m2"), membership("m3")] });
    expect(brief(joined.changes)).toEqual(["m3 joined"]);
    const ended = membership("m2", "shugiin-ko", {
      to: "2026-12-15",
      end: { sourceId: "src-list" },
    });
    const left = run({ memberships: [membership("m1"), ended] });
    expect(brief(left.changes)).toEqual(["m2 left"]);
    expect(left.changes[0]?.source.title).toBe("資料 src-list");
  });

  it("外れた人の役職は、名簿がまだ前のままでも記録する（根拠は議員一覧）", () => {
    const ended = membership("m1", "shugiin-ko", {
      to: "2026-12-15",
      end: { sourceId: "src-list" },
    });
    const sources = base("1").sources.map((s) =>
      s.id === "src-committee" ? source(s.id, "0", "2026-12-10") : s,
    );
    const r = run({ memberships: [ended, membership("m2")], roles: [], sources });
    expect(brief(r.changes)).toEqual(["m1 left", "m1 内閣委員会 委員→null"]);
    expect(r.changes[1]?.source.title).toBe("資料 src-list");
    expect(r.notes).toEqual([]);
  });

  it("外れた人の内閣の役職は書かない（内閣の名簿から外れたとは限らない）。名簿が新しくなっていても、委員会の役職の根拠は議員一覧", () => {
    const ended = membership("m1", "shugiin-ko", {
      to: "2026-12-15",
      end: { sourceId: "src-list" },
    });
    const r = run(
      { memberships: [ended, membership("m2")], roles: [] },
      { roles: [role("m1", "委員"), role("m1", "国務大臣", null, "cabinet")] },
    );
    expect(brief(r.changes)).toEqual(["m1 left", "m1 内閣委員会 委員→null"]);
    expect(r.changes[1]?.source.title).toBe("資料 src-list");
    expect(r.notes).toEqual([]);
    // 在職中の人が内閣の名簿から外れたときは書く
    const resigned = run(
      { roles: [role("m1", "委員")] },
      { roles: [role("m1", "委員"), role("m1", "国務大臣", null, "cabinet")] },
    );
    expect(brief(resigned.changes)).toEqual(["m1 cabinet 国務大臣→null"]);
    expect(resigned.changes[0]?.source.title).toBe("資料 src-cabinet");
  });

  it("名簿の原本が前回と同じなら、委員会の一覧が新しくても、委員が外れたとは記録しない", () => {
    const sources = base("1").sources.map((s) =>
      s.id === "src-committee" ? source(s.id, "0", "2026-12-10") : s,
    );
    const r = run({ roles: [], sources });
    expect(r.changes).toEqual([]);
    expect(r.notes[0]).toContain("1件ある");
  });

  it("会派の新設の根拠は、会派があるかを決める人数の表（会派名の一覧だけが前のままでも記録する）", () => {
    const hei = {
      id: "shugiin-hei",
      chamberId: SHU,
      name: "丙党",
      sourceId: "src-factions",
      womenCount: { value: 0, sourceId: "src-chamber" },
      validTo: null,
    } as Dataset["factions"][number];
    const sources = base("1").sources.map((s) =>
      s.id === "src-factions" ? source(s.id, "0", "2026-12-10") : s,
    );
    const r = run({ factions: [...base("1").factions, hei], sources });
    expect(brief(r.changes)).toEqual(["丙党 added"]);
    expect(r.changes[0]?.source.title).toBe("資料 src-chamber");
  });

  it("並びは、衆議院・参議院・内閣の順、その中で議員一覧・委員会の新設・会派・役職の順、委員会はデータの順", () => {
    const san = (id: string) => ({
      ...membership(id, "sangiin-hei"),
      id: `ms-${id}-sangiin`,
      chamberId: SAN,
    });
    const people = [...base("1").people, person("m4", "青空 四郎", "あおぞら しろう")];
    const before = {
      people,
      memberships: [membership("m1"), membership("m2"), san("m3")],
      committees: [
        committee("shugiin-naikaku", "内閣委員会"),
        committee("shugiin-aaa", "あ委員会"),
        committee("sangiin-somu", "総務委員会", SAN),
      ],
      // 参議院の委員会の役職を、前回も取り込んでいた
      roles: [role("m1", "委員"), role("m3", "理事", "sangiin-somu")],
    };
    const r = run(
      {
        ...before,
        memberships: [
          membership("m1", "shugiin-otsu"),
          membership("m2"),
          san("m3"),
          membership("m4"),
        ],
        committees: [...before.committees, committee("shugiin-new", "新しい委員会")],
        roles: [
          role("m1", "委員"),
          role("m3", "国務大臣", null, "cabinet"),
          role("m3", "委員", "sangiin-somu"),
          role("m1", "委員"),
          role("m2", "委員", "shugiin-aaa"),
          role("m2", "委員"),
          role("m2", "議長", SHU, "chamber"),
        ],
      },
      before,
    );
    expect(brief(r.changes)).toEqual([
      "m4 joined",
      "新しい委員会 added",
      "m1 甲党→乙党",
      "m2 内閣委員会 null→委員",
      "m2 あ委員会 null→委員",
      "m2 chamber null→議長",
      "m3 総務委員会 理事→委員",
      "m3 cabinet null→国務大臣",
    ]);
  });

  it("委員会ができた・なくなった。なくなった委員会の名前は残し、委員が外れた根拠は委員会の一覧にする", () => {
    const added = run({
      committees: [...base("1").committees, committee("shugiin-homu", "法務委員会")],
      roles: [role("m1", "委員"), role("m2", "委員", "shugiin-homu")],
    });
    expect(brief(added.changes)).toEqual(["法務委員会 added", "m2 法務委員会 null→委員"]);
    const removed = run({
      committees: [],
      roles: [],
      sources: base("1").sources.filter((s) => s.id !== "src-committee"),
    });
    expect(brief(removed.changes)).toEqual(["内閣委員会 removed", "m1 内閣委員会 委員→null"]);
    expect(removed.changes.map((c) => c.source.title)).toEqual([
      "資料 src-committees",
      "資料 src-committees",
    ]);
  });

  it("出典の原本が前回と同じなのに変わったもの（取り込みの側の変更）は、記録せずに知らせる", () => {
    const same = base("1").sources.map((s) =>
      s.id === "src-committee" ? { ...source(s.id, "0"), retrievedAt: DATE } : s,
    );
    const r = run({ roles: [role("m1", "委員長"), role("m2", "委員")], sources: same });
    expect(r.changes).toEqual([]);
    expect(r.notes).toEqual([
      expect.stringMatching(
        /^出典の原本が前回と同じなのに変わったものが 2件ある（.*架空 一郎：内閣委員会 委員 → 委員長/,
      ),
    ]);
    expect(r.notes[0]).toContain("docs/corrections/");
  });

  it("初めて取り込んだ院の議員・委員会・役職は、変更として数えない", () => {
    const san = {
      ...membership("m3", "sangiin-hei"),
      id: "ms-m3-sangiin",
      chamberId: SAN,
    };
    const r = run({
      memberships: [...base("1").memberships, san],
      factions: [
        ...base("1").factions,
        {
          id: "sangiin-hei",
          chamberId: SAN,
          name: "丙党",
          sourceId: "src-factions",
        } as Dataset["factions"][number],
      ],
      committees: [...base("1").committees, committee("sangiin-somu", "総務委員会", SAN)],
      roles: [
        role("m1", "委員"),
        role("m3", "委員", "sangiin-somu"),
        role("m3", "議長", SAN, "chamber"),
        role("m3", "国務大臣", null, "cabinet"),
      ],
    });
    expect(r).toEqual({ changes: [], notes: [] });
  });

  it("並びは、院・種類・委員会・加わった→外れた→変わった・五十音。件数や役の重さでは並べない", () => {
    const people = [...base("1").people, person("m4", "青空 四郎", "あおぞら しろう")];
    const all = { people, memberships: ["m1", "m2", "m3", "m4"].map((id) => membership(id)) };
    const r = run(
      { ...all, roles: [role("m3", "委員長"), role("m4", "委員"), role("m2", "理事")] },
      { ...all, roles: [role("m1", "委員"), role("m2", "委員")] },
    );
    expect(brief(r.changes)).toEqual([
      "m4 内閣委員会 null→委員",
      "m3 内閣委員会 null→委員長",
      "m1 内閣委員会 委員→null",
      "m2 内閣委員会 委員→理事",
    ]);
  });
});

describe("政党の変更を記録する（決定事項45）", () => {
  const party = (id: string, name: string, leader = { title: "代表", name: "架空 一郎" }) =>
    ({
      id,
      slug: id,
      name,
      shortName: name,
      leader: { value: leader, sourceId: `src-${id}-leader` },
      memberListSourceIds: [`src-${id}`],
    }) as Dataset["parties"][number];
  const pm = (personId: string, partyId: string, to: string | null = null) =>
    ({
      personId,
      partyId,
      from: "2026-12-10",
      to,
      sourceId: `src-${partyId}`,
      note: "",
    }) as Dataset["partyMemberships"][number];
  const ids = ["src-party-a", "src-party-a-leader", "src-party-b", "src-party-b-leader"];
  const partySources = (sha: string) =>
    ids.map((id) => source(id, sha, sha === "0" ? "2026-12-10" : DATE));
  const before: Partial<ChangeInput> = {
    parties: [party("party-a", "A党"), party("party-b", "B党", { title: "党首", name: "外の人" })],
    partyMemberships: [pm("m1", "party-a"), pm("m2", "party-a")],
    roles: [role("m1", "委員"), role("m1", "代表", "party-a", "party")],
    sources: [...base("0").sources, ...partySources("0")],
  };
  const after = (over: Partial<ChangeInput>) =>
    run({ ...before, sources: [...base("1").sources, ...partySources("1")], ...over }, before);

  it("変わっていなければ記録しない。初めて取り込んだとき・新しく足した党の分は数えない", () => {
    expect(after({})).toEqual({ changes: [], notes: [] });
    expect(
      run(
        { ...before, sources: [...base("1").sources, ...partySources("1")] },
        { parties: [], partyMemberships: [] },
      ).changes,
    ).toEqual([]);
    const added = after({
      parties: [...(before.parties ?? []), party("party-c", "C党")],
      partyMemberships: [...(before.partyMemberships ?? []), pm("m2", "party-c")],
    });
    expect(added.changes).toEqual([]);
  });

  it("党を移った議員は、載らなくなった党と新しく載った党の2件。出典は、それぞれの党の一覧", () => {
    const r = after({
      partyMemberships: [pm("m1", "party-a"), pm("m2", "party-a", DATE), pm("m2", "party-b")],
    });
    expect(brief(r.changes)).toEqual(["m2 A党 delisted", "m2 B党 listed"]);
    expect(r.changes.map((c) => c.source.title)).toEqual(["資料 src-party-a", "資料 src-party-b"]);
    expect(r.changes[1]).toEqual({
      kind: "party",
      date: DATE,
      source: {
        url: "https://example.com/src-party-b",
        title: "資料 src-party-b",
        publisher: "架空の院",
        retrievedAt: DATE,
        licenseId: "shugiin",
      },
      personId: "m2",
      party: { id: "party-b", name: "B党" },
      change: "listed",
    });
    for (const c of r.changes) expect(Change.safeParse(c).success).toBe(true);
    expect(r.notes).toEqual([]);
  });

  it("一覧を読めない党の所属を、ほかの党の一覧に載ったので終わらせた人は、載った1件だけ。載らなくなったとは書かない（決定事項83）", () => {
    const [a, b] = before.parties ?? [];
    const moved = { ...pm("m2", "party-a", DATE), sourceId: "src-party-b" };
    const over = { partyMemberships: [pm("m1", "party-a"), moved, pm("m2", "party-b")] };
    const unread = { ...a, listUnread: true } as Dataset["parties"][number];
    const r = after({ ...over, parties: [unread, b as Dataset["parties"][number]] });
    expect(brief(r.changes)).toEqual(["m2 B党 listed"]);
    expect(r.notes).toEqual([]);
  });

  it("議員でなくなった人が党の一覧から外れても、離党と読み違えられるので書かない", () => {
    const ended = membership("m2", "shugiin-ko", {
      to: "2026-12-15",
      end: { sourceId: "src-list" },
    });
    const r = after({
      memberships: [membership("m1"), ended],
      partyMemberships: [pm("m1", "party-a"), pm("m2", "party-a", DATE)],
    });
    expect(brief(r.changes)).toEqual(["m2 left"]);
    expect(r.notes).toEqual([]);
  });

  it("代表者が代わったら、載った人と載らなくなった人の2件。国会議員でない代表者は、人を付けない", () => {
    const r = after({
      parties: [
        party("party-a", "A党", { title: "代表", name: "外から来た人" }),
        party("party-b", "B党", { title: "党首", name: "見本 花子" }),
      ],
      partyMemberships: [...(before.partyMemberships ?? []), pm("m2", "party-b")],
      roles: [role("m1", "委員"), role("m2", "党首", "party-b", "party")],
    });
    expect(brief(r.changes)).toEqual([
      "null 外から来た人 A党 null→代表",
      "m1 架空 一郎 A党 代表→null",
      "m2 B党 listed",
      "m2 見本 花子 B党 null→党首",
      "null 外の人 B党 党首→null",
    ]);
    expect(r.changes[0]?.source.title).toBe("資料 src-party-a-leader");
    for (const c of r.changes) expect(Change.safeParse(c).success).toBe(true);
  });

  it("代表者の肩書きだけが変わったら1件。氏名の空白や表記だけが変わったとき、代表者がその党の一覧に載った・載らなくなっただけのときは書かない", () => {
    const roles = [role("m1", "委員"), role("m1", "共同代表", "party-a", "party")];
    const b = party("party-b", "B党", { title: "党首", name: "外の人" });
    const title = after({
      parties: [party("party-a", "A党", { title: "共同代表", name: "架空 一郎" }), b],
      roles,
    });
    expect(brief(title.changes)).toEqual(["m1 架空 一郎 A党 代表→共同代表"]);
    const spaced = after({
      parties: [party("party-a", "A党", { title: "代表", name: "架空一郎" }), b],
    });
    expect(spaced.changes).toEqual([]);
    // 同じ議員なら、表記がかなに変わっても同じ人
    const kana = after({
      parties: [party("party-a", "A党", { title: "代表", name: "架空 いちろう" }), b],
    });
    expect(kana.changes).toEqual([]);
    expect(after({ roles: [role("m1", "委員")] }).changes).toEqual([]);
    // 国会議員でない代表者は氏名で比べる。空白と字体だけの違いは同じ人
    const outsider = (name: string) => [
      party("party-a", "A党"),
      party("party-b", "B党", { title: "党首", name }),
    ];
    expect(
      recordChanges(
        { ...base("0"), ...before, parties: outsider("外の 辺太") },
        {
          ...base("1"),
          ...before,
          parties: outsider("外の邊太"),
          sources: [...base("1").sources, ...partySources("1")],
        },
        DATE,
      ).changes,
    ).toEqual([]);
    expect(brief(after({ parties: outsider("別の人") }).changes)).toEqual([
      "null 別の人 B党 null→党首",
      "null 外の人 B党 党首→null",
    ]);
  });

  it("載らなくなった根拠は、今回の一覧（一覧のページの分け方が変わっても、前回のページを出典にしない）", () => {
    const r = after({
      partyMemberships: [
        pm("m1", "party-a"),
        { ...pm("m2", "party-a", DATE), sourceId: "src-party-a-shugiin" },
      ],
      sources: [
        ...base("1").sources,
        ...partySources("1"),
        source("src-party-a-shugiin", "1", DATE),
      ],
    });
    expect(r.changes.map((c) => c.source.title)).toEqual(["資料 src-party-a-shugiin"]);
  });

  it("同じ党の中では、載った人を先に、載らなくなった人を後に並べる", () => {
    const r = after({
      memberships: [...base("1").memberships, membership("m3")],
      partyMemberships: [pm("m1", "party-a", DATE), pm("m2", "party-a"), pm("m3", "party-a")],
    });
    expect(brief(r.changes)).toEqual(["m3 joined", "m3 A党 listed", "m1 A党 delisted"]);
  });

  it("党のページの中身が前回と同じなのに変わったもの（取り込みの側の変更）は、記録せずに知らせる", () => {
    const withContent = (s: Source): Source =>
      s.raw ? { ...s, raw: { ...s.raw, contentSha256: "a".repeat(64) } } : s;
    const r = run(
      {
        ...before,
        partyMemberships: [pm("m1", "party-a")],
        parties: [
          party("party-a", "A党", { title: "共同代表", name: "架空 一郎" }),
          ...(before.parties ?? []).slice(1),
        ],
        sources: [...base("1").sources, ...partySources("1").map(withContent)],
      },
      { ...before, sources: [...base("0").sources, ...partySources("0").map(withContent)] },
    );
    expect(r.changes).toEqual([]);
    expect(r.notes[0]).toContain("見本 花子：A党の一覧に載らなくなった");
    expect(r.notes[0]).toContain("A党の代表者 架空 一郎：代表 → 共同代表");
  });

  it("運営者が見て登録した党は、見た日が新しくなったときだけ記録する", () => {
    const noRaw = (sources: Source[], retrievedAt: string) =>
      sources.map(({ raw: _, ...s }): Source => ({ ...s, retrievedAt }));
    const at = (seen: string) =>
      run(
        {
          ...before,
          partyMemberships: [pm("m1", "party-a")],
          sources: [...base("1").sources, ...noRaw(partySources("1"), seen)],
        },
        { ...before, sources: [...base("0").sources, ...noRaw(partySources("0"), "2026-12-10")] },
      );
    expect(at("2026-12-10").changes).toEqual([]);
    expect(at("2026-12-10").notes).toHaveLength(1);
    const r = at("2026-12-16");
    expect(brief(r.changes)).toEqual(["m2 A党 delisted"]);
    expect(r.changes[0]).toMatchObject({ date: DATE, source: { retrievedAt: "2026-12-16" } });
  });

  it("院の変更のあとに、党の並びの順（データの順）で並べる", () => {
    const r = after({
      parties: [
        party("party-b", "B党", { title: "党首", name: "外の人" }),
        party("party-a", "A党"),
      ],
      partyMemberships: [
        pm("m1", "party-a", DATE),
        pm("m2", "party-a", DATE),
        pm("m1", "party-b"),
        pm("m2", "party-b"),
      ],
      roles: [...(before.roles ?? []), role("m2", "国務大臣", null, "cabinet")],
    });
    expect(brief(r.changes)).toEqual([
      "m2 cabinet null→国務大臣",
      "m1 B党 listed",
      "m2 B党 listed",
      "m1 A党 delisted",
      "m2 A党 delisted",
    ]);
  });
});

describe("最近の変更のデータ", () => {
  const ds = generateSampleDataset();

  it("書き出して読み直しても同じで、1件を1行に書く。記録がなければファイルを作らない", async () => {
    const dir = tempDir("changes-");
    const withLastmod = { ...ds, pageLastmod: {} };
    await writeDataset(dir, withLastmod);
    const text = readFileSync(join(dir, "changes.json"), "utf8");
    expect(text.split("\n")).toHaveLength(ds.changes.length + 3);
    expect((await loadDataset(dir)).changes).toEqual(ds.changes);
    await writeDataset(dir, { ...withLastmod, changes: [] });
    expect(() => readFileSync(join(dir, "changes.json"))).toThrow();
    expect((await loadDataset(dir)).changes).toEqual([]);
  });

  it("整合性：人と院があり、日付が古い順で、資料の取得日より前でなく、役職の書き方が合う", () => {
    expect(checkIntegrity(ds, SAMPLE_DATE)).toEqual([]);
    const i = ds.changes.findIndex((c) => c.kind === "role" && c.roleKind === "committee");
    const errors = (over: Record<string, unknown>) =>
      checkIntegrity(
        { ...ds, changes: ds.changes.map((c, j) => (j === i ? ({ ...c, ...over } as Change) : c)) },
        SAMPLE_DATE,
      ).join("\n");
    expect(errors({ personId: "m99999" })).toContain("人 m99999 がない");
    expect(errors({ chamberId: "pref-13" })).toContain("院 pref-13 がない");
    expect(errors({ date: "2027-01-01" })).toContain("古い順に並んでいない");
    expect(errors({ date: "2026-11-01" })).toContain("取得日");
    expect(errors({ from: "委員", to: "委員" })).toContain("前と後が同じ");
    expect(errors({ committee: null })).toContain("委員会の役職のときだけ");
    expect(errors({ chamberId: null })).toContain("内閣の役職のときだけ");
    // 政党の変更（決定事項45）。国会議員でない代表者には、人がない
    const errorsOf = (kind: Change["kind"], over: Record<string, unknown>) =>
      checkIntegrity(
        {
          ...ds,
          changes: ds.changes.map((c) => (c.kind === kind ? ({ ...c, ...over } as Change) : c)),
        },
        SAMPLE_DATE,
      ).join("\n");
    expect(errorsOf("party", { personId: "m99999" })).toContain("人 m99999 がない");
    expect(errorsOf("party-leader", { personId: null })).toBe("");
    expect(errorsOf("party-leader", { from: null, to: null })).toContain("肩書きの前と後が同じ");
  });

  it("政党のページには、その党の一覧と代表者の変更を出す", () => {
    const mine = ds.changes.filter((c) => c.kind === "party-leader");
    const id = mine[0]?.kind === "party-leader" ? mine[0].party.id : "";
    expect(changesOfParty(ds.changes, id)).toEqual(
      ds.changes.filter(
        (c) => (c.kind === "party" || c.kind === "party-leader") && c.party.id === id,
      ),
    );
    expect(changesOfParty(mine, "party-x")).toEqual([]);
  });

  it("委員会・会派のページには、新設・廃止も出す", () => {
    const added = ds.changes.filter((c) => c.kind === "org");
    expect(added).toHaveLength(1);
    expect(changesOfCommittee(added, "sangiin-special-3")).toEqual(added);
    expect(changesOfCommittee(added, "sangiin-special-1")).toEqual([]);
    const faction = added.map((c) => ({
      ...c,
      orgKind: "faction" as const,
      org: { id: "shugiin-ko", name: "甲党" },
    }));
    expect(changesOfFaction(faction, "shugiin-ko")).toEqual(faction);
    expect(changesOfCommittee(faction, "shugiin-ko")).toEqual([]);
  });

  it("変更のある議員・会派・委員会・政党のページだけ、中身（更新日のもと）が変わる", () => {
    const before = pageDataEntries({ ...ds, changes: [] }, SAMPLE_DATE);
    const after = pageDataEntries(ds, SAMPLE_DATE);
    const changed = [...after].filter(
      ([k, v]) => JSON.stringify(v) !== JSON.stringify(before.get(k)),
    );
    const expected = new Set(
      ds.changes.flatMap((c) =>
        c.kind === "org"
          ? [`${c.orgKind}:${c.org.id}`]
          : c.kind === "dissolution" || c.kind === "general-election"
            ? []
            : [
                ...(c.personId === null ? [] : [`member:${c.personId}`]),
                ...(c.kind === "party" || c.kind === "party-leader" ? [`party:${c.party.id}`] : []),
                ...(c.kind === "faction" ? [`faction:${c.from.id}`, `faction:${c.to.id}`] : []),
                ...(c.kind === "role" && c.committee ? [`committee:${c.committee.id}`] : []),
              ],
      ),
    );
    expect(new Set(changed.map(([k]) => k))).toEqual(expected);
  });
});
