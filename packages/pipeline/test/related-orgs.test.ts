import { checkIntegrity } from "@gikai-lens/core";
import type { District, Membership, Person, RelatedOrganization } from "@gikai-lens/schema";
import { describe, expect, it, vi } from "vitest";
import {
  buildRelatedOrgsOrKeepPrevious,
  RELATED_ORG_SOURCE_ID,
} from "../src/build/related-orgs.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import { buildRelatedOrgs, relatedOrgId } from "../src/normalize/related-orgs.ts";
import { generateSampleDataset } from "../src/sample/generate.ts";
import { findFundOrgListLink } from "../src/sources/soumu-fund-orgs.ts";
import { parseRelatedOrgList, RELATED_ORG_LIST } from "../src/sources/soumu-related-orgs.ts";
import { type PdfGlyph, type PdfPage, UNREADABLE } from "../src/util/pdf.ts";
import { tempDir } from "./temp-dir.ts";

// PDF の中身は、テストが決めたページに置きかえる
const fake = vi.hoisted(() => ({ pages: [] as unknown[] }));
vi.mock("../src/util/pdf.ts", async (original) => ({
  ...(await original<typeof import("../src/util/pdf.ts")>()),
  readPdf: () => fake.pages,
}));

// 名簿の PDF と同じ並び（表の1行が x の位置1つ、行の中の欄は y の方向）の架空のページ
const SIZE = 10.2;
const PITCH = 18.47;
const text = (x: number, y: number, s: string): PdfGlyph[] =>
  [...s].map((ch, i) => ({ text: ch, x, y: y + i * SIZE, width: SIZE, size: SIZE }));
const page = (...glyphs: PdfGlyph[][]): PdfPage => ({
  width: 595,
  height: 842,
  glyphs: glyphs.flat(),
});
const header = [
  text(67, 318, "総務大臣届出"),
  text(75, 139, "衆・参"),
  text(76, 87, "氏名"),
  text(76, 174, "選挙区"),
  text(85, 483, "届出先選管"),
];
const notes = (minister: string, prefecture: string) =>
  page(
    text(
      30,
      100,
      `（総務大臣届出：${minister}団体、　都道府県選挙管理委員会届出：${prefecture}団体）`,
    ),
  );
/** 表の n 行目（0から）のまん中の位置 */
const at = (n: number) => 104 + n * PITCH;
const minister = (x: number, name: string, cat: string) => [
  text(x, 218, name),
  // 「３（構）」は 452 から始まり、4文字の届出先（神奈川県）の始まりと重なる
  [...cat].map((ch, i) => ({
    text: ch,
    x,
    y: (cat.length > 1 ? 452 : 462) + i * 10,
    width: 10,
    size: 10,
  })),
];
const prefecture = (x: number, pref: string, name: string, cat: string) => [
  text(x, 503 - (pref.length * SIZE) / 2, pref),
  text(x, 526, name),
  text(x, 768, cat),
];
const member = (x: number, name: string, chamber: string, district: string) => [
  text(x - 6, 74, name),
  text(x, 144, chamber),
  text(x, 175, district),
  text(x + 6, 69, `（${name}）`),
];

/** 1人目は3行（左に2つ、右に3つ）、2人目は1行、五十音の見出しをはさんで、3人目は折り返しのある2行（高さは3行分） */
const table = page(
  ...header,
  text(at(0), 88, "【か】"),
  ...minister(at(1), "架空研究会", "２"),
  ...prefecture(at(1), "北海道", "架空党北海道第一支部", "１"),
  ...member(at(2), "架空　一郎", "衆", "架空１"),
  ...minister(at(2), "見本政策研究会", "３（構）"),
  ...prefecture(at(2), "神奈川県", "架空一郎後援会", "２"),
  ...prefecture(at(3), "北海道", "架空会", "１・２"),
  ...member(at(4), "参院　太郎", "参", "比例"),
  ...minister(at(4), "参院会", "１・２"),
  text(at(5), 88, "【ま】"),
  ...prefecture(at(6), "北海道", "見本会", "２"),
  ...member(at(6) - PITCH / 2 + 1.5 * PITCH, "見本　花子", "衆", "北海道"),
  // 団体名が2行に折り返して、行の高さが倍になった行
  text(at(7) + PITCH / 2 - 5.5, 526, "見本花子とともに歩む"),
  text(at(7) + PITCH / 2 + 5.5, 526, "会"),
  text(at(7) + PITCH / 2, 487, "北海道"),
  text(at(7) + PITCH / 2, 768, "１・２"),
);

describe("総務省の名簿（現職国会議員に係る国会議員関係政治団体）", () => {
  it("名簿のページから、資金管理団体ではなくこの一覧の PDF を見つける", () => {
    const html = `
      <a href="/main_content/1.pdf">令和8年3月31日時点における現職国会議員に係る資金管理団体</a>
      <a href="/main_content/2.pdf">国会議員関係政治団体</a>
      <a href="/main_content/3.pdf">令和8年3月31日時点における現職国会議員に係る国会議員関係政治団体</a>`;
    expect(
      findFundOrgListLink(
        html,
        "https://www.example.go.jp/a/b.html",
        RELATED_ORG_LIST.linkLabel,
        "一覧",
      ).url,
    ).toBe("https://www.example.go.jp/main_content/3.pdf");
  });

  it("どの行がどの議員のものかを、まん中の氏名の位置から決める（見出しの行・折り返しのある行も）", () => {
    const { members, problems } = parseRelatedOrgList([notes("３", "５"), table]);
    expect(problems).toEqual([]);
    expect(
      members.map((m) => [
        m.name,
        m.chamber,
        m.district,
        m.orgs.map(
          (o) => `${o.prefecture ?? "大臣"}/${o.name}/${o.categories.join("")}${o.role ?? ""}`,
        ),
      ]),
    ).toEqual([
      [
        "架空一郎",
        "衆",
        "架空１",
        [
          "大臣/架空研究会/2",
          "北海道/架空党北海道第一支部/1",
          "大臣/見本政策研究会/3member",
          "神奈川県/架空一郎後援会/2",
          "北海道/架空会/12",
        ],
      ],
      ["参院太郎", "参", "比例", ["大臣/参院会/12"]],
      ["見本花子", "衆", "北海道", ["北海道/見本会/2", "北海道/見本花子とともに歩む会/12"]],
    ]);
  });

  it("団体の数が、名簿に書かれた数と合わなければ止める", () => {
    expect(parseRelatedOrgList([notes("３", "６"), table]).problems.join("\n")).toContain(
      "と合わない",
    );
    expect(parseRelatedOrgList([table]).problems.join("\n")).toContain("団体数");
  });

  it("氏名がまん中にない・行が余る・見出しが動いたときは、読み違えずに止める", () => {
    const off = page(
      ...header,
      ...prefecture(at(0), "北海道", "架空会", "２"),
      ...prefecture(at(1), "北海道", "見本会", "２"),
      ...member(at(0) + 5, "架空　一郎", "衆", "架空１"),
    );
    expect(parseRelatedOrgList([notes("０", "２"), off]).problems.join("\n")).toContain(
      "まん中にない",
    );
    const left = page(
      ...header,
      ...prefecture(at(0), "北海道", "架空会", "２"),
      ...member(at(0), "架空　一郎", "衆", "架空１"),
      ...prefecture(at(1), "北海道", "見本会", "２"),
    );
    expect(parseRelatedOrgList([notes("０", "２"), left]).problems.join("\n")).toContain(
      "どの議員のものか分からない行が 1 ある",
    );
    const moved = page(
      ...header.map((g) => g.map((x) => ({ ...x, y: x.y + 20 }))),
      ...prefecture(at(0), "北海道", "架空会", "２"),
      ...member(at(0), "架空　一郎", "衆", "架空１"),
    );
    expect(parseRelatedOrgList([notes("０", "１"), moved]).problems.join("\n")).toContain("見出し");
  });

  it("離れた行を、1人の議員にまとめない（あいだに五十音の見出しがある）", () => {
    const split = page(
      ...header,
      ...prefecture(at(0), "北海道", "架空会", "２"),
      text(at(1), 88, "【ま】"),
      ...member(at(1), "架空　一郎", "衆", "架空１"),
      ...prefecture(at(2), "北海道", "見本会", "２"),
    );
    expect(parseRelatedOrgList([notes("０", "２"), split]).problems.join("\n")).toContain(
      "まん中にない",
    );
  });
});

const person = (id: string, name: string) =>
  ({ id, slug: id, name: { value: name, sourceId: "src-a" } }) as unknown as Person;
const membership = (personId: string, to: string | null = null) =>
  ({
    id: `ms-${personId}`,
    personId,
    chamberId: "kokkai-shugiin",
    from: "2026-01-01",
    to,
    districtId: { value: "d1", sourceId: "src-a" },
  }) as unknown as Membership;
const districts = [
  { id: "d1", kind: "single-member", name: "架空県第1区", number: 1 },
] as unknown as District[];
const row = (name: string, prefectureName: string | null = "北海道") => ({
  name,
  prefecture: prefectureName,
  categories: ["2" as const],
  role: null,
});
const listed = (name: string, orgs: ReturnType<typeof row>[], chamber: "衆" | "参" = "衆") => ({
  name,
  chamber,
  district: "架空１",
  page: 2,
  orgs,
});

describe("名簿の団体を、衆議院議員に結び付ける", () => {
  const build = (members: ReturnType<typeof listed>[]) =>
    buildRelatedOrgs({
      members,
      people: [person("m1", "架空 一郎"), person("m2", "架 花子"), person("m3", "前職 三郎")],
      memberships: [membership("m1"), membership("m2"), membership("m3", "2026-06-01")],
      districts,
      sourceId: "src-x",
    });

  it("いまの議員・在職が終わった人に結ぶ。参議院議員と、当たらない人の団体は入れない", () => {
    const r = build([
      listed("前職三郎", [row("前職会")]),
      listed("架空一郎", [row("架空会"), row("架空会", null)]),
      listed("参院太郎", [row("参院会")], "参"),
      listed("例題次郎", [row("例題会")]),
    ]);
    expect(r.problems).toEqual([]);
    expect(r.orgs.map((o) => [o.personId, o.name, o.filedWith])).toEqual([
      ["m1", "架空会", { kind: "prefecture", prefCode: "01" }],
      ["m1", "架空会", { kind: "minister" }],
      ["m3", "前職会", { kind: "prefecture", prefCode: "01" }],
    ]);
    expect(r).toMatchObject({ matchedMembers: 2, skippedSangiin: 1 });
    expect(r.warnings.join("\n")).toContain("例題次郎");
  });

  it("外字は議員の氏名の字で補い、補えなければ●のまま入れて、そのことを書く", () => {
    const r = build([
      listed(`${UNREADABLE}花子`, [row(`${UNREADABLE}花子後援会`), row(`${UNREADABLE}志会`)]),
    ]);
    expect(r.problems).toEqual([]);
    expect(r.orgs.map((o) => o.name)).toEqual(["架花子後援会", "●志会"]);
    // 補えなかったものだけを、Pull Request の本文に出す
    expect(r.unfilled).toHaveLength(1);
    expect(r.unfilled[0]).toContain("●志会");
    expect(r.orgs.every((o) => o.note?.includes("外字"))).toBe(true);
  });

  it("団体名に書き添えられた代表者の氏名は入れない。書き添えだけが違う2つの団体は、別の団体のまま", () => {
    const r = build([
      listed("架空一郎", [
        row("架空後援会（代表者　見本次郎）"),
        row("架空後援会（代表者：見本三郎）"),
        row("架空会（架空一郎と歩む会）"),
      ]),
    ]);
    expect(r.problems).toEqual([]);
    expect(r.orgs.map((o) => o.name)).toEqual([
      "架空後援会",
      "架空後援会",
      "架空会（架空一郎と歩む会）",
    ]);
    expect(new Set(r.orgs.map((o) => o.id)).size).toBe(3);
    expect(JSON.stringify(r)).not.toContain("見本");
  });

  it("政策研究団体での立場（主宰・構成員）を残す", () => {
    const r = build([
      listed("架空一郎", [
        { ...row("架空研究会"), categories: ["3" as const], role: "member" as const },
      ] as never),
    ]);
    expect(r.orgs[0]).toMatchObject({ categories: ["3"], role: "member" });
  });

  it("1人に決まらない（同じ名前の議員が2人いて、選挙区でも決まらない）ときは、どちらにも付けない", () => {
    const r = buildRelatedOrgs({
      members: [listed("架空一郎", [row("架空会")])],
      people: [person("m1", "架空 一郎"), person("m2", "架空 一郎")],
      memberships: [membership("m1"), membership("m2")],
      districts,
      sourceId: "src-x",
    });
    expect(r.orgs).toEqual([]);
    expect(r.warnings.join("\n")).toContain("2人当たる");
  });

  it("1人の議員に名簿の2人が当たったら止める。選挙区が合わない結び付けは知らせる", () => {
    const twice = build([listed("架空一郎", [row("甲会")]), listed("架空　一郎", [row("乙会")])]);
    expect(twice.problems.join("\n")).toContain("名簿の2人が当たった");
    const other = build([{ ...listed("架空一郎", [row("架空会")]), district: "架空９" }]);
    expect(other.orgs).toHaveLength(1);
    expect(other.mismatches).toHaveLength(1);
  });

  it("届出先と名前が同じ団体が1人に2つあれば止める。届出先が違えば別の団体", () => {
    expect(build([listed("架空一郎", [row("架空会"), row("架空会")])]).problems).toHaveLength(1);
  });

  it("ID は、名簿の順番や字の幅が変わっても同じ。議員・届出先・名前が違えば変わる", () => {
    const hokkaido = { kind: "prefecture", prefCode: "01" } as const;
    const id = relatedOrgId("m1", hokkaido, "架空１会");
    expect(relatedOrgId("m1", hokkaido, "架空1会")).toBe(id);
    const others = [
      relatedOrgId("m2", hokkaido, "架空１会"),
      relatedOrgId("m1", { kind: "minister" }, "架空１会"),
      relatedOrgId("m1", hokkaido, "架空２会"),
    ];
    expect(new Set([id, ...others]).size).toBe(4);
  });
});

describe("名簿の取り込みに失敗したとき", () => {
  const prevOrg = (personId: string): RelatedOrganization => ({
    id: relatedOrgId(personId, { kind: "minister" }, "前の会"),
    personId,
    name: "前の会",
    filedWith: { kind: "minister" },
    categories: ["2"],
    sourceId: RELATED_ORG_SOURCE_ID,
  });
  it("止めずに、前回のデータ（いる人の分だけ）と前回の出典のまま進み、理由を返す", async () => {
    const source = {
      id: RELATED_ORG_SOURCE_ID,
      url: "https://www.example.go.jp/1.pdf",
      title: "名簿",
      publisher: "総務省",
      retrievedAt: "2026-12-01",
      licenseId: "pdl-1.0" as const,
    };
    const out = await buildRelatedOrgsOrKeepPrevious(
      new PoliteFetcher({
        minIntervalMs: 0,
        retries: 0,
        fetchImpl: (async () => new Response("<p>リンクがない</p>")) as typeof fetch,
      }),
      await tempDir("related-orgs-"),
      { people: [person("m1", "架空 一郎")], memberships: [membership("m1")], districts },
      { orgs: [prevOrg("m1"), prevOrg("m9")], sources: [source] },
    );
    expect(out.orgs.map((o) => o.personId)).toEqual(["m1"]);
    expect(out.sources).toEqual([source]);
    expect(out.fallback).toContain("国会議員関係政治団体の一覧");
    expect(out.notes).toEqual([out.fallback]);
  });

  /** 名簿のページと PDF（中身は fake.pages）が取れたとき */
  const run = async (pages: PdfPage[], prevIds: string[], district = 1) => {
    fake.pages = pages;
    const html = `<meta charset="utf-8"><a href="/main_content/3.pdf">令和8年3月31日時点における現職国会議員に係る国会議員関係政治団体</a>`;
    return buildRelatedOrgsOrKeepPrevious(
      new PoliteFetcher({
        minIntervalMs: 0,
        retries: 0,
        fetchImpl: (async (u: string | URL | Request) =>
          new Response(String(u).endsWith(".pdf") ? "%PDF-1.4" : html)) as typeof fetch,
      }),
      await tempDir("related-orgs-"),
      {
        people: [person("m1", "架空 一郎")],
        memberships: [membership("m1")],
        districts: [{ ...districts[0], number: district }] as District[],
      },
      { orgs: prevIds.map(prevOrg), sources: [] },
    );
  };

  it("読めたら新しいデータにする。選挙区が合わない結び付けは、Pull Request の本文に出す", async () => {
    const ok = await run([notes("３", "５"), table], ["m1"]);
    expect(ok.fallback).toBeNull();
    expect(ok.orgs).toHaveLength(5);
    expect(ok.sources.map((s) => s.id)).toEqual([RELATED_ORG_SOURCE_ID]);
    expect(ok.notes).toEqual([]);
    const other = await run([notes("３", "５"), table], ["m1"], 9);
    expect(other.notes.join("\n")).toContain("選挙区");
  });

  it("団体の数が名簿に書かれた数と合わないとき・議員が半分より少なくなったときは、前回のまま", async () => {
    const wrong = await run([notes("３", "６"), table], ["m1"]);
    expect(wrong.orgs.map((o) => o.name)).toEqual(["前の会"]);
    expect(wrong.fallback).toContain("と合わない");
    const fewer = await run([notes("３", "５"), table], ["m1", "m2", "m3"]);
    expect(fewer.orgs.map((o) => o.name)).toEqual(["前の会"]);
    expect(fewer.fallback).toContain("3人から 1人に減った");
  });
});

describe("整合性の検証", () => {
  it("いない人・ない都道府県の団体と、立場のない政策研究団体を見つける", () => {
    const base = generateSampleDataset();
    const org = (id: string, over: Partial<RelatedOrganization>): RelatedOrganization => ({
      id,
      personId: base.people[0]?.id ?? "",
      name: "架空会",
      filedWith: { kind: "minister" },
      categories: ["2"],
      sourceId: base.sources[0]?.id ?? "",
      ...over,
    });
    const check = (o: RelatedOrganization) =>
      JSON.stringify(
        checkIntegrity({ ...base, relatedOrganizations: [o] }, base.manifest.generatedAt),
      ).includes(o.id);
    expect(check(org("related-org-ok", {}))).toBe(false);
    expect(check(org("related-org-a", { personId: "m99999" }))).toBe(true);
    expect(check(org("related-org-b", { filedWith: { kind: "prefecture", prefCode: "99" } }))).toBe(
      true,
    );
    expect(check(org("related-org-c", { categories: ["3"] }))).toBe(true);
  });
});
