import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  changesOfCommittee,
  changesOfFaction,
  checkIntegrity,
  pageDataEntries,
} from "@gikai-lens/core";
import { loadDataset, writeDataset } from "@gikai-lens/core/node";
import { Change, type Dataset, type Source } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { type ChangeInput, recordChanges } from "../src/normalize/changes.ts";
import { generateSampleDataset, SAMPLE_DATE } from "../src/sample/generate.ts";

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
    { id: "shugiin-ko", chamberId: SHU, name: "甲党", sourceId: "src-factions" },
    { id: "shugiin-otsu", chamberId: SHU, name: "乙党", sourceId: "src-factions" },
  ] as Dataset["factions"],
  committees: [committee("shugiin-naikaku", "内閣委員会")],
  roles: [role("m1", "委員")],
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
          : `${c.personId} ${c.committee?.name ?? c.roleKind} ${c.from}→${c.to}`,
  );

describe("最近の変更を記録する（決定事項36）", () => {
  it("変わっていなければ、資料が新しくなっても記録しない", () => {
    expect(run({})).toEqual({ changes: [], notes: [] });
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

  it("院・内閣の役職も記録する。党の役職は記録しない（政党の所属を載せるまで）", () => {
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
      "m3 総務委員会 null→委員",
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

describe("最近の変更のデータ", () => {
  const ds = generateSampleDataset();

  it("書き出して読み直しても同じで、1件を1行に書く。記録がなければファイルを作らない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "changes-"));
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

  it("変更のある議員・会派・委員会のページだけ、中身（更新日のもと）が変わる", () => {
    const before = pageDataEntries({ ...ds, changes: [] }, SAMPLE_DATE);
    const after = pageDataEntries(ds, SAMPLE_DATE);
    const changed = [...after].filter(
      ([k, v]) => JSON.stringify(v) !== JSON.stringify(before.get(k)),
    );
    const expected = new Set(
      ds.changes.flatMap((c) =>
        c.kind === "org"
          ? [`${c.orgKind}:${c.org.id}`]
          : [
              `member:${c.personId}`,
              ...(c.kind === "faction" ? [`faction:${c.from.id}`, `faction:${c.to.id}`] : []),
              ...(c.kind === "role" && c.committee ? [`committee:${c.committee.id}`] : []),
            ],
      ),
    );
    expect(new Set(changed.map(([k]) => k))).toEqual(expected);
  });
});
