import type {
  Change,
  District,
  Faction,
  Membership,
  Party,
  PartyMembership,
  Person,
  PostalTable,
  Role,
  Source,
  SpeechStats,
} from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  changedFields,
  type DiffInput,
  describeFieldChanges,
  diffReport,
  keyedDiff,
} from "../src/report/diff.ts";
import { unrenderedBold } from "./markdown-bold.ts";

// 架空の出典・選挙区・郵便番号だけの小さなデータ
const source = (id: string, sha: string, date: string): Source => ({
  id,
  url: `https://example.com/${id}`,
  title: `架空の資料 ${id}`,
  publisher: "架空の発行者",
  retrievedAt: date,
  raw: { path: `data/raw/example.com/${date}/${id}`, sha256: sha.repeat(64) },
  licenseId: "other",
});
const district = (id: string, name: string, validFrom = "2020-01-01"): District => ({
  id,
  chamberId: "kokkai-shugiin",
  slug: id.replace(/^shugiin-/, "x"),
  kind: "single-member",
  name,
  prefCodes: ["01"],
  number: 1,
  parentId: null,
  seats: { value: 1, sourceId: "src-a" },
  municipalities: { value: [], sourceId: "src-a" },
  validFrom,
  validTo: null,
});
const postal = (areas: [string, string, string[]][]): PostalTable[] => [
  {
    prefCode: "01",
    sourceId: "src-a",
    districtSourceIds: ["src-a"],
    areas: areas.map(([postalCode, townName, districtIds]) => ({
      postalCode,
      municipalityCode: "01999",
      municipalityName: "見本市",
      townName,
      districtIds,
    })),
  },
];
const data = (over: Partial<DiffInput>): DiffInput => ({
  manifest: {
    mode: "real",
    schemaVersion: 1,
    generatedAt: "2026-01-01",
    description: "架空",
    lastPersonNumber: 0,
  },
  sources: [source("src-a", "a", "2026-01-01")],
  chambers: [],
  districts: [district("shugiin-01-1", "架空県第1区"), district("shugiin-01-2", "架空県第2区")],
  postal: postal([
    ["0000001", "本町", ["shugiin-01-1"]],
    ["0000002", "", ["shugiin-01-2"]],
  ]),
  elections: [],
  electionResults: [],
  electionTurnout: [],
  candidateResults: [],
  people: [],
  memberships: [],
  factions: [],
  committees: [],
  roles: [],
  speechStats: [],
  politicalOrganizations: [],
  relatedOrganizations: [],
  parties: [],
  partyMemberships: [],
  changes: [],
  ...over,
});

describe("差分", () => {
  it("キーで追加・削除・変更を分け、変わった項目の名前を出す", () => {
    const d = keyedDiff(
      [
        { id: "a", v: 1 },
        { id: "b", v: 1 },
      ],
      [
        { id: "b", v: 2 },
        { id: "c", v: 1 },
      ],
      (x) => x.id,
    );
    expect(d.added.map((x) => x.id)).toEqual(["c"]);
    expect(d.removed.map((x) => x.id)).toEqual(["a"]);
    expect(d.changed.map(([, b]) => b.v)).toEqual([2]);
    expect(changedFields({ a: 1, b: { c: 1 } }, { a: 1, b: { c: 2 }, d: 3 })).toEqual(["b", "d"]);
  });

  it("出典・選挙区・郵便番号の変化を Markdown にまとめる", () => {
    const prev = data({});
    const next = data({
      manifest: { ...prev.manifest, generatedAt: "2026-02-01" },
      sources: [source("src-a", "b", "2026-02-01")],
      districts: [
        district("shugiin-01-1", "架空県第1区", "2026-02-01"),
        district("shugiin-01-2", "架空県第2区"),
      ],
      postal: postal([
        ["0000001", "本町", ["shugiin-01-2"]],
        ["0000003", "新町", ["shugiin-01-1"]],
      ]),
    });
    const md = diffReport(prev, next);
    expect(md).toContain("データの日付：2026-01-01 → 2026-02-01");
    expect(md).toContain("| 原本の中身が変わった | 2026-01-01 → 2026-02-01 |");
    expect(md).toContain("- 架空県第1区：validFrom が変わった");
    expect(md).toContain("- 〒000-0001 見本市 本町：小選挙区 架空県第1区 → 架空県第2区");
    expect(md).toContain("- 追加 〒000-0003 見本市 新町：架空県第1区");
    expect(md).toContain("- 削除 〒000-0002 見本市");
    expect(md).toContain("| 01 | 1 | 1 | 1 |");
    expect(md).toContain("自動ではマージしません");
  });

  it("小選挙区が別の1つの区に変わった町域を、ほかの変更より先に出す。候補が決まった・増えた件数も書く", () => {
    const [one, two] = ["shugiin-01-1", "shugiin-01-2"];
    if (!one || !two) throw new Error("区がない");
    const many = Array.from({ length: 40 }, (_, i) => `町${i}`);
    const rows = (ids: (town: string) => string[]) =>
      postal(
        [...many, "本町", "東町"].map((town) => [
          "0000001",
          town,
          [...ids(town), "shugiin-block-a"],
        ]),
      );
    const md = diffReport(
      data({ postal: rows((t) => (t === "本町" || t === "東町" ? [one] : [one, two])) }),
      data({ postal: rows((t) => (t === "本町" ? [two] : t === "東町" ? [two, one] : [two])) }),
    );
    expect(md).toContain("別の1つの区に変わった町域が1件あります");
    expect(md).toContain("- 〒000-0001 見本市 本町：架空県第1区 → 架空県第2区");
    expect(md.indexOf("見本市 本町：")).toBeLessThan(md.indexOf("| 都道府県コード |"));
    expect(md).toContain("複数から1つに決まったもの 40件、1つから複数になったもの 1件");

    // 改定でなくなった区も、ID でなく名前で出す
    const gone = diffReport(
      data({ postal: rows(() => [one]) }),
      data({ districts: [district(two, "架空県第2区")], postal: rows(() => [two]) }),
    );
    expect(gone).toContain("- 〒000-0001 見本市 町0：架空県第1区 → 架空県第2区");

    // 候補が決まっただけのときと、小選挙区でない区だけが変わったときは、確かめてほしいと書かない
    const settled = diffReport(
      data({ postal: rows(() => [one, two]) }),
      data({ postal: rows(() => [two]) }),
    );
    expect(settled).not.toContain("別の1つの区に変わった");
    const block = diffReport(
      data({ postal: rows(() => [one, "shugiin-block-a"]) }),
      data({ postal: rows(() => [one, "shugiin-block-b"]) }),
    );
    expect(block).toContain("## 郵便番号");
    expect(block).not.toContain("別の1つの区に変わった");
  });

  it("「最近の変更」に載る分を、種類ごとの件数で出す（前からの分は数えない）", () => {
    const change = (kind: "member" | "faction"): Change => {
      const base = {
        date: "2026-12-16",
        source: {
          url: "https://example.com/",
          title: "一覧",
          publisher: "架空の院",
          retrievedAt: "2026-12-16",
          licenseId: "other" as const,
        },
        chamberId: "kokkai-shugiin",
        personId: "m1",
      };
      return kind === "member"
        ? { kind, ...base, change: "joined" }
        : { kind, ...base, from: { id: "a", name: "甲" }, to: { id: "b", name: "乙" } };
    };
    const old = change("member");
    const prev = data({ changes: [old] });
    const md = diffReport(prev, data({ changes: [old, change("faction"), change("faction")] }));
    expect(md).toContain("## 「最近の変更」に載る分");
    expect(md).toContain("2件（会派の異動 2）。");
    expect(diffReport(prev, data({ changes: [old] }))).not.toContain("「最近の変更」に載る分");
  });

  it("人口の表が入ったとき・新しくなったときだけ、いつ現在のものかを書く", () => {
    const at = (asOf: string) =>
      data({
        population: {
          asOf,
          sourceId: "src-a",
          ages: Array.from({ length: 101 }, (_, age) => ({ age, total: 10, women: 5 })),
        },
      });
    expect(diffReport(data({}), at("2025-10-01"))).toContain("- 2025-10-01 現在の人口が入った");
    expect(diffReport(at("2025-10-01"), at("2026-10-01"))).toContain("前回：2025-10-01 現在");
    expect(diffReport(at("2025-10-01"), at("2025-10-01"))).not.toContain("## 人口");
  });

  it("選挙区ごとの有権者の数が入った・変わった・載せなくなったことを書く", () => {
    const at = (asOf: string) =>
      data({
        electors: { asOf, sourceId: "src-a", districts: [{ districtId: "d1", electors: 300_000 }] },
      });
    expect(diffReport(data({}), at("2025-09-01"))).toContain("2025-09-01 現在・1区が入った");
    expect(diffReport(at("2025-09-01"), at("2026-09-01"))).toContain("前回：2025-09-01 現在・1区");
    expect(diffReport(at("2025-09-01"), data({}))).toContain("載せなくなった");
    expect(diffReport(at("2025-09-01"), at("2025-09-01"))).not.toContain("有権者の数");
  });

  it("古い総選挙の表が入った・変わったことを書く", () => {
    const at = (seats: number) =>
      data({
        pastElections: {
          sourceId: "src-a",
          chamberId: "c",
          rounds: [
            {
              name: "第1回",
              date: "1990-01-01",
              total: seats,
              parties: [{ party: "甲党", seats }],
            },
          ],
        },
      });
    expect(diffReport(data({}), at(3))).toContain("第1回から第1回まで・1回分が入った");
    expect(diffReport(at(3), at(4))).toContain("1回分に変わった");
    expect(diffReport(at(3), at(3))).not.toContain("古い総選挙");
  });

  it("歴代の内閣での役職の追加・変更・削除を書く", () => {
    const at = (...posts: [string, string | null][]) =>
      data({
        cabinetHistory: {
          cabinets: [{ id: "cabinet-1", name: "第1次架空内閣", startedOn: "2013-01-01" }],
          posts: posts.map(([title, to]) => ({
            personId: "m1",
            cabinetId: "cabinet-1",
            kind: "minister",
            titles: [title],
            from: null,
            to,
            basis: "roster",
            sourceId: "src-a",
          })),
        },
      });
    expect(diffReport(data({}), at(["架空大臣", null]))).toContain(
      "追加：m1：第1次架空内閣 架空大臣",
    );
    expect(diffReport(at(["架空大臣", null]), at(["架空大臣", "2013-05-01"]))).toContain(
      "変更：m1：第1次架空内閣 架空大臣",
    );
    expect(diffReport(at(["架空大臣", null]), at())).toContain("削除：m1：第1次架空内閣 架空大臣");
    expect(diffReport(at(["架空大臣", null]), at(["架空大臣", null]))).not.toContain(
      "歴代の内閣での役職",
    );
  });

  it("変化がなければそう書く。前回のデータがなければすべて新しいものとして出す", () => {
    expect(diffReport(data({}), data({}))).toContain("（データの中身の変化はありません）");
    expect(diffReport(null, data({}))).toContain("（前回のデータなし）");
  });

  it("議員の資金管理団体の追加・変更・削除をまとめる", () => {
    const person = (id: string, name: string): Person => ({
      id,
      slug: id,
      name: { value: name, sourceId: "src-a" },
      nameKana: { value: "みほん", sourceId: "src-a" },
      birthDate: { value: null, sourceId: "src-a" },
      gender: { value: null, sourceId: "src-a" },
      career: [],
      hereditary: { value: null, sourceId: "src-a" },
      exBureaucrat: { value: null, sourceId: "src-a" },
      photo: null,
      selfReportedTags: [],
    });
    const org = (personId: string, name: string, prefCode: string | null) => ({
      id: `fund-org-${personId}`,
      personId,
      kind: "fund-management" as const,
      name,
      filedWith: prefCode
        ? { kind: "prefecture" as const, prefCode }
        : { kind: "minister" as const },
      sourceId: "src-a",
    });
    const people = [
      person("m1", "架空 一郎"),
      person("m2", "見本 花子"),
      person("m3", "例題 太郎"),
    ];
    const prev = data({
      people,
      politicalOrganizations: [org("m1", "甲会", null), org("m2", "乙会", "01")],
    });
    const next = data({
      people,
      politicalOrganizations: [
        org("m1", "甲会", null),
        org("m2", "丙会", "01"),
        org("m3", "丁会", null),
      ],
    });
    const md = diffReport(prev, next);
    expect(md).toContain("## 議員の資金管理団体");
    expect(md).toContain("- 追加：例題 太郎：丁会（総務大臣届出）");
    expect(md).toContain(
      "- 見本 花子：乙会（北海道選挙管理委員会届出） → 丙会（北海道選挙管理委員会届出）",
    );
  });

  it("取り込みが書き出した注意を、結びの文の前の節に出す", () => {
    const md = diffReport(data({}), data({}), undefined, undefined, ["- 架空の注意"]);
    expect(md).toContain("## 取り込みで確かめてほしいこと\n\n- 架空の注意");
    expect(md.indexOf("取り込みで確かめてほしいこと")).toBeLessThan(
      md.indexOf("この Pull Request は"),
    );
    expect(diffReport(data({}), data({}))).not.toContain("取り込みで確かめてほしいこと");
  });

  it("発番済みの人の ID の番号が減ったら、注意を出す（手で直したときだけ起きる）", () => {
    const withNumber = (n: number) => {
      const d = data({});
      return { ...d, manifest: { ...d.manifest, lastPersonNumber: n } };
    };
    const md = diffReport(withNumber(5), withNumber(3));
    expect(md).toContain("**注意：発番済みの人の ID の番号が m5 から m3 に減りました**。");
    expect(unrenderedBold(md)).toEqual([]);
    expect(diffReport(withNumber(5), withNumber(6))).not.toContain("注意：発番済み");
    expect(diffReport(null, withNumber(3))).not.toContain("注意：発番済み");
  });

  it("政治資金を公開した年分が増えたら、マージで数値が出ると書く。減ったら注意を出す", () => {
    const withYears = (years: number[] | undefined) => {
      const d = data({});
      return {
        ...d,
        manifest: { ...d.manifest, ...(years ? { fundsPublishedYears: years } : {}) },
      };
    };
    const added = diffReport(withYears(undefined), withYears([2025]));
    // 政治資金の取り込みの報告と同じ文
    expect(added).toContain(
      "**この Pull Request をマージすると、2025年分の政治資金が議員ページに出ます**。",
    );
    expect(unrenderedBold(added)).toEqual([]);
    expect(diffReport(withYears([2025]), withYears([2025]))).not.toContain("議員ページに出ます");
    const removed = diffReport(withYears([2024, 2025]), withYears([2024]));
    expect(removed).toContain("**注意：政治資金を公開した年分の記録から 2025年分 が消えました**。");
    expect(unrenderedBold(removed)).toEqual([]);
    expect(diffReport(null, withYears([2025]))).not.toContain("議員ページに出ます");
  });

  it("議員と会派の変化（新しい議員・会派の移動）をまとめる", () => {
    const person = (id: string, name: string): Person => ({
      id,
      slug: id,
      name: { value: name, sourceId: "src-a" },
      nameKana: { value: "みほん", sourceId: "src-a" },
      birthDate: { value: null, sourceId: "src-a" },
      gender: { value: null, sourceId: "src-a" },
      career: [],
      hereditary: { value: null, sourceId: "src-a" },
      exBureaucrat: { value: null, sourceId: "src-a" },
      photo: null,
      selfReportedTags: [],
    });
    const membership = (personId: string, factionId: string): Membership => ({
      id: `ms-${personId}-shugiin`,
      personId,
      chamberId: "kokkai-shugiin",
      electionId: null,
      from: "2026-01-01",
      to: null,
      districtId: { value: "shugiin-01-1", sourceId: "src-a" },
      electedVia: { value: "district", sourceId: "src-a" },
      timesElected: { value: 1, sourceId: "src-a" },
      affiliations: [{ value: { factionId, from: "2026-01-01", to: null }, sourceId: "src-a" }],
    });
    const faction = (id: string, name: string): Faction => ({
      id,
      chamberId: "kokkai-shugiin",
      slug: id,
      name,
      shortName: name,
      partyIds: [],
      colorToken: "c1",
      validFrom: null,
      validTo: null,
    });
    const factions = [faction("shugiin-a", "甲"), faction("shugiin-b", "乙")];
    const prev = data({
      people: [person("m1", "架空 一郎")],
      memberships: [membership("m1", "shugiin-a")],
      factions,
    });
    const next = data({
      people: [person("m1", "架空 一郎"), person("m2", "見本 花子")],
      memberships: [membership("m1", "shugiin-b"), membership("m2", "shugiin-a")],
      factions,
    });
    const md = diffReport(prev, next);
    expect(md).toContain("人：追加 1・削除 0・変更 0、在職：追加 1・削除 0・変更 1");
    expect(md).toContain("- 新しい議員：見本 花子（m2、架空県第1区）URL `m2`");
    expect(md).toContain("- 架空 一郎：在職の affiliations が変わった（会派 甲 → 乙）");
    // 長音を読みの区切りで決めた URL はない（みほん）
    expect(md).not.toContain("かなの形だけで決めたもの");

    // 在職が終わった人（決定事項35）：出典が載っていたときの一覧に替わっただけなら、人の変更とは書かない
    const left = membership("m1", "shugiin-a");
    const ended = {
      ...left,
      to: "2026-12-15",
      end: { sourceId: "src-a", note: "一覧で確かめた日の前日" },
    };
    const moved = person("m1", "架空 一郎");
    const before = data({ people: [moved], memberships: [left], factions });
    const after = data({
      people: [{ ...moved, name: { ...moved.name, sourceId: "src-b" } }],
      memberships: [ended],
      factions,
    });
    const md2 = diffReport(before, after);
    expect(md2).toContain("人：追加 0・削除 0・変更 0、在職：追加 0・削除 0・変更 1");
    expect(md2).toContain(
      "- 在職が終わった：架空 一郎（m1）kokkai-shugiin議員、架空県第1区。2026-12-15 まで（一覧で確かめた日の前日）",
    );
    expect(md2).not.toContain("name が変わった");
    // すでにいる人に新しい在職が付いた（院を移った・議員に戻った）
    const back = { ...membership("m1", "shugiin-a"), id: "ms-m1-shugiin-2" };
    const md3 = diffReport(after, { ...after, memberships: [ended, back] });
    expect(md3).toContain("- 新しい在職：架空 一郎（m1）kokkai-shugiin議員、架空県第1区。");
    // 新しい人の在職は「新しい議員」に出るので、重ねて書かない
    expect(md).not.toContain("新しい在職");
    // 氏名も変わっていれば、それは出す
    const renamed = diffReport(before, {
      ...after,
      people: [{ ...moved, name: { value: "架空 壱郎", sourceId: "src-b" } }],
    });
    expect(renamed).toContain("架空 壱郎（m1）：name が変わった");
    // 当選した回（決定事項39）を取り込んだだけの在職は1行にまとめる。あとで変わったら、1人ずつ出す
    const people = [person("m1", "架空 一郎"), person("m2", "見本 花子")];
    const two = ["m1", "m2"].map((id) => membership(id, "shugiin-a"));
    const withTerms = (term: number) =>
      two.map((m) => ({
        ...m,
        electedIn: { value: [{ term, via: "general" as const }], sourceId: "src-a" },
      }));
    const terms = data({ people, memberships: withTerms(51), factions });
    const md4 = diffReport(data({ people, memberships: two, factions }), terms);
    expect(md4).toContain("- 当選した回を取り込んだ：2人");
    expect(md4).not.toContain("electedIn");
    const md5 = diffReport(terms, { ...terms, memberships: withTerms(50) });
    expect(md5).toContain("- 架空 一郎：在職の electedIn が変わった");
    expect(md5).not.toContain("当選した回を取り込んだ");
    // 当選した回が入った晩に、ほかの項目も変わった人は、まとめずに出す
    const moved2 = withTerms(51).map((m, i) =>
      i === 0 ? { ...m, affiliations: membership("m1", "shugiin-b").affiliations } : m,
    );
    const md6 = diffReport(
      data({ people, memberships: two, factions }),
      data({ people, memberships: moved2, factions }),
    );
    expect(md6).toContain("- 当選した回を取り込んだ：1人");
    expect(md6).toContain("- 架空 一郎：在職の affiliations・electedIn が変わった（会派 甲 → 乙）");
    // 終わりの日を登録して直した晩
    const fixed = { ...ended, to: "2026-12-12", end: { sourceId: "src-a", note: "登録" } };
    expect(diffReport(after, { ...after, memberships: [fixed] })).toContain(
      "- 架空 一郎（m1）：kokkai-shugiinの在職の終わりの日 2026-12-15 → 2026-12-12（登録）",
    );
  });

  it("新しい議員の URL のうち、長音を読みの区切りで決めたものを並べる。URL が変わったら転送を促す", () => {
    const person = (id: string, slug: string, kana: string): Person => ({
      id,
      slug,
      name: { value: `架空 ${id}`, sourceId: "src-a" },
      nameKana: { value: kana, sourceId: "src-a" },
      birthDate: { value: null, sourceId: "src-a" },
      gender: { value: null, sourceId: "src-a" },
      career: [],
      hereditary: { value: null, sourceId: "src-a" },
      exBureaucrat: { value: null, sourceId: "src-a" },
      photo: null,
      selfReportedTags: [],
    });
    const prev = data({ people: [person("m1", "m1-kaku-ichiro", "かくう いちろう")] });
    const next = data({
      people: [
        person("m1", "m1-kakuu-ichiro", "かくう いちろう"),
        person("m2", "m2-mihon-koichi", "みほん こういち"),
        person("m3", "m3-mihon-hanako", "みほん はなこ"),
      ],
    });
    const md = diffReport(prev, next);
    expect(md).toContain("- 新しい議員：架空 m2（m2）URL `m2-mihon-koichi`");
    expect(md).toContain("かなの形だけで決めたもの");
    expect(md).toContain("- `m2-mihon-koichi`（こういち）");
    expect(md).not.toContain("- `m3-mihon-hanako`（");
    expect(md).toContain(
      "URL が `m1-kaku-ichiro` → `m1-kakuu-ichiro`。apps/web/public/_redirects に 301 の転送を足す",
    );
  });

  it("委員会と役職の変化（役職の変更・委員の入れ替え）をまとめる", () => {
    const committee = {
      id: "shugiin-ko",
      chamberId: "kokkai-shugiin",
      slug: "ko",
      name: "甲委員会",
      kind: "standing" as const,
    };
    const role = (personId: string, title: string): Role => ({
      id: `role-shugiin-ko-${personId}`,
      personId,
      kind: "committee",
      title,
      orgId: "shugiin-ko",
      from: "2026-11-02",
      to: null,
      sourceId: "src-a",
    });
    const prev = data({ committees: [committee], roles: [role("m1", "委員"), role("m2", "委員")] });
    const next = data({ committees: [committee], roles: [role("m1", "理事"), role("m3", "委員")] });
    const md = diffReport(prev, next);
    expect(md).toContain("委員会：追加 0・削除 0・変更 0、役職：追加 1・削除 1・変更 1");
    expect(md).toContain("- 追加 m3：甲委員会 委員");
    expect(md).toContain("- m1：甲委員会 理事（委員 から）");
    expect(md).toContain("- 削除 m2：甲委員会 委員");
  });

  it("政党の代表者は、内部の ID ではなく党の名前で出す（一覧から外れた党も、前のデータの名前で出す）", () => {
    const party = (id: string, name: string) =>
      ({ id, slug: id, name, shortName: `${name}の略称` }) as Party;
    const role = (personId: string, orgId: string): Role => ({
      id: `role-${orgId}-${personId}`,
      personId,
      kind: "party",
      title: "代表",
      orgId,
      from: "2026-12-20",
      to: null,
      sourceId: "src-a",
    });
    const md = diffReport(
      data({ parties: [party("party-a", "A党")], roles: [role("m1", "party-a")] }),
      data({ parties: [party("party-b", "B党")], roles: [role("m2", "party-b")] }),
    );
    expect(md).toContain("- 追加 m2：B党 代表");
    expect(md).toContain("- 削除 m1：A党 代表");
    expect(md).not.toContain("：party-");
  });

  it("発言件数：数え直した日だけが進んだ議員は、件数が変わったものに数えない", () => {
    const st = (personId: string, total: number, checkedOn: string): SpeechStats => ({
      personId,
      chamberId: "kokkai-shugiin",
      period: { from: "2026-02-08", to: "2026-11-30" },
      counts: {
        value: {
          total,
          asMember: total,
          asGovernment: 0,
          presiding: 0,
          meetings: total > 0 ? 1 : 0,
        },
        sourceId: "src-a",
      },
      recent: [],
      checkedOn,
    });
    const prev = data({ speechStats: [st("m1", 3, "2026-11-30"), st("m2", 5, "2026-11-30")] });
    const same = diffReport(
      prev,
      data({ speechStats: [st("m1", 3, "2026-12-07"), st("m2", 5, "2026-11-30")] }),
    );
    expect(same).toContain("件数の変化なし（数え直した 1人）");
    const changed = diffReport(
      prev,
      data({
        speechStats: [
          st("m1", 3, "2026-12-07"),
          { ...st("m2", 6, "2026-12-07"), period: { from: "2026-02-08", to: "2026-12-07" } },
        ],
      }),
    );
    expect(changed).toContain("追加 0・削除 0・件数が変わった 1（数え直した 2人）");
    expect(changed).toContain("5 → 6件（2026-12-07時点の会議録で）");
  });

  it("発言件数：数え直してから21日を超えた議員と、データなしの議員を出す", () => {
    const st = (
      personId: string,
      checkedOn: string,
      value: SpeechStats["counts"]["value"],
      note?: string,
    ): SpeechStats => ({
      personId,
      chamberId: "kokkai-shugiin",
      period: { from: "2026-02-08", to: checkedOn },
      counts: { value, sourceId: "src-a", ...(note ? { note } : {}) },
      recent: [],
      checkedOn,
    });
    const zero = { total: 0, asMember: 0, asGovernment: 0, presiding: 0, meetings: 0 };
    const prev = data({});
    const next = data({
      manifest: { ...prev.manifest, generatedAt: "2026-12-30" },
      speechStats: [
        st("m1", "2026-12-09", zero),
        st("m2", "2026-12-08", zero),
        st("m3", "2026-12-28", null, "会議録の読みが違う"),
      ],
    });
    const md = diffReport(prev, next);
    expect(md).toContain("## 発言件数で確かめてほしいこと");
    expect(md).toContain("最後に数え直してから21日を超えた議員 1人");
    expect(md).toContain("m2（2026-12-08）");
    expect(md).not.toContain("m1（2026-12-09）");
    expect(md).toContain("- 件数がデータなし：m3（会議録の読みが違う）");
  });

  it("発言件数：日数は実行した日から数える（データの日付は、出典が変わらない間は進まない）", () => {
    const zero = { total: 0, asMember: 0, asGovernment: 0, presiding: 0, meetings: 0 };
    const st = (personId: string, checkedOn: string): SpeechStats => ({
      personId,
      chamberId: "kokkai-shugiin",
      period: { from: "2026-02-08", to: checkedOn },
      counts: { value: zero, sourceId: "src-a" },
      recent: [],
      checkedOn,
    });
    const prev = data({});
    // データの日付は古いまま、半分は60日前に数えたまま、残りは今夜数え直した
    const next = data({
      manifest: { ...prev.manifest, generatedAt: "2026-12-01" },
      speechStats: [st("m1", "2026-12-01"), st("m2", "2027-01-30")],
    });
    // 実行した日を渡したとき
    expect(diffReport(prev, next, undefined, "2027-01-30")).toContain("21日を超えた議員 1人");
    // 渡さないときは、数え直した日のうち最も新しい日を使う
    expect(diffReport(prev, next)).toContain("21日を超えた議員 1人");
    expect(diffReport(prev, next)).toContain("m1（2026-12-01）");
  });

  it("政党の所属：だれが載った・載らなくなったかを、氏名と党名で出す。初めての取り込みは党ごとの人数だけ", () => {
    const person = (id: string, name: string) =>
      ({ id, slug: id, name: { value: name, sourceId: "src-a" } }) as Person;
    const party = (id: string, name: string) => ({ id, slug: id, name, shortName: name }) as Party;
    const pm = (personId: string, partyId: string, from: string, to: string | null = null) =>
      ({ personId, partyId, from, to, sourceId: "src-a" }) as PartyMembership;
    const people = [
      person("m1", "架空 一郎"),
      person("m2", "見本 花子"),
      person("m3", "試作 次郎"),
    ];
    const parties = [party("party-a", "A党"), party("party-b", "B党")];
    const first = diffReport(
      data({ people }),
      data({
        people,
        parties,
        partyMemberships: [
          pm("m1", "party-a", "2026-12-01"),
          pm("m2", "party-a", "2026-12-01"),
          pm("m3", "party-b", "2026-12-01"),
        ],
      }),
    );
    expect(first).toContain("## 政党の所属");
    expect(first).toContain("- 政党の追加：A党（party-a）");
    expect(first).toContain("- 初めて取り込んだ所属の記録：A党 2人、B党 1人");
    expect(first).not.toContain("- 載った：");
    const prev = data({
      people,
      parties,
      partyMemberships: [pm("m1", "party-a", "2026-12-01"), pm("m2", "party-a", "2026-12-01")],
    });
    const next = data({
      people,
      parties,
      partyMemberships: [
        pm("m1", "party-a", "2026-12-01"),
        pm("m2", "party-a", "2026-12-01", "2026-12-10"),
        pm("m2", "party-b", "2026-12-10"),
        pm("m3", "party-b", "2026-12-10"),
      ],
    });
    const md = diffReport(prev, next);
    expect(md).toContain("政党：追加 0・削除 0・変更 0、所属の記録：追加 2・削除 0・変更 1");
    expect(md).toContain(
      "- 載らなくなった：見本 花子（A党）（2026-12-10に載っていないことを確認）",
    );
    expect(md).toContain("- 載った：見本 花子（B党）");
    expect(md).toContain("- 載った：試作 次郎（B党）");
    expect(diffReport(prev, prev)).not.toContain("## 政党の所属");
  });

  it("会派：注記（〇日現在）だけが変わったときは、値が変わったように書かない。同じ変わり方の会派はまとめる", () => {
    const faction = (id: string, name: string, women: number, note: string): Faction => ({
      id,
      chamberId: "kokkai-sangiin",
      slug: id,
      name,
      shortName: name,
      partyIds: [],
      colorToken: "c1",
      womenCount: { value: women, sourceId: "src-a", note },
      validFrom: null,
      validTo: null,
    });
    const names = ["甲", "乙", "丙", "丁"];
    const before = names.map((n, i) => faction(`f${i}`, n, 2, "2026-12-09現在"));
    const after = names.map((n, i) => faction(`f${i}`, n, 2, "2026-12-10現在"));
    const md = diffReport(data({ factions: before }), data({ factions: after }));
    expect(md).toContain(
      "- kokkai-sangiinの4会派（甲、乙、丙、丁）：女性の数の注記が「2026-12-09現在」→「2026-12-10現在」（女性の数は変わらない）",
    );
    expect(md).not.toContain("womenCount");
    // 値が変わったときは、値の変化を書く（まとめずに会派ごと）
    const changed = diffReport(
      data({ factions: [before[0] as Faction] }),
      data({ factions: [faction("f0", "甲", 3, "2026-12-10現在")] }),
    );
    // 値と注記の両方が変わったら、新しい注記も添える
    expect(changed).toContain("- kokkai-sangiinの甲：女性の数が 2 → 3（2026-12-10現在）");
    // 前回はなかった項目、値がオブジェクトのとき
    expect(
      describeFieldChanges(
        { leader: { value: { title: "代表", name: "架空 一郎" }, sourceId: "s" } },
        {
          leader: { value: { title: "代表", name: "見本 花子" }, sourceId: "s" },
          womenCount: { value: 2, sourceId: "s" },
        },
        { leader: "代表者", womenCount: "女性の数" },
      ),
    ).toEqual([
      '代表者が {"title":"代表","name":"架空 一郎"} → {"title":"代表","name":"見本 花子"}',
      "女性の数が なし → 2",
    ]);
    expect(
      describeFieldChanges(
        { name: "甲", validTo: null },
        { name: "甲改", validTo: "2026-12-01" },
        {
          name: "名前",
          validTo: "なくなった日",
        },
      ),
    ).toEqual(["名前が 甲 → 甲改", "なくなった日が なし → 2026-12-01"]);
  });
});
