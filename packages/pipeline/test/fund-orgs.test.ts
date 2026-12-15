import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { District, Membership, Person, PoliticalOrganization } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { buildFundOrgsOrKeepPrevious, FUND_ORG_SOURCE_ID } from "../src/build/fund-orgs.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import { buildFundOrgs, districtMatches } from "../src/normalize/fund-orgs.ts";
import { generateSampleDataset } from "../src/sample/generate.ts";
import {
  fillUnreadable,
  findFundOrgListLink,
  nameMatcher,
  normalizeName,
  parseFundOrgList,
} from "../src/sources/soumu-fund-orgs.ts";
import { type PdfGlyph, type PdfPage, UNREADABLE } from "../src/util/pdf.ts";

// 名簿の PDF と同じ並び（表の1行が x の位置1つ、行の中の欄は y の方向）の架空のページ
const SIZE = 11.64;
const text = (x: number, y: number, s: string): PdfGlyph[] =>
  [...s].map((ch, i) => ({ text: ch, x, y: y + i * SIZE, width: SIZE, size: SIZE }));
const page = (...glyphs: PdfGlyph[][]): PdfPage => ({
  width: 595,
  height: 842,
  glyphs: glyphs.flat(),
});

const header = [
  text(74, 98, "氏名"),
  text(74, 183, "衆・参"),
  text(74, 244, "選挙区"),
  text(82, 512, "届出先選管"),
];
const notes = page(text(30, 100, "（総務大臣届出：１団体、都道府県選挙管理委員会届出：１団体）"));
const table = page(
  ...header,
  text(99, 99, "【か】"),
  // 都道府県届出（届出上の氏名のかっこ書きが下の行にある）
  text(122, 83, "架空　一郎"),
  text(128, 192, "衆"),
  text(128, 246, "架空１"),
  text(128, 524, "北海道"),
  text(128, 578, "架空会"),
  text(135, 77, "（架空　壱郎）"),
  // 総務大臣届出
  text(157, 89, "見本　花子"),
  text(157, 192, "衆"),
  text(157, 244, "北海道"),
  text(157, 299, "見本政策研究会"),
);

describe("総務省の名簿（現職国会議員の資金管理団体一覧）", () => {
  it("名簿のページから、資金管理団体の一覧の PDF へのリンクを見つける", () => {
    const html = `
      <a href="/main_content/1.pdf">令和8年3月31日時点における現職国会議員に係る資金管理団体<img alt="PDF"></a>
      <a href="/main_content/2.pdf">令和8年3月31日時点における現職国会議員に係る国会議員関係政治団体</a>`;
    expect(findFundOrgListLink(html, "https://www.example.go.jp/a/b.html")).toEqual({
      url: "https://www.example.go.jp/main_content/1.pdf",
      label: "令和8年3月31日時点における現職国会議員に係る資金管理団体",
    });
    expect(() => findFundOrgListLink("<p>なし</p>", "https://www.example.go.jp/")).toThrow();
  });

  it("行と欄を読み、届出上の氏名（かっこ書き）と五十音の見出しは除く。書かれた団体数と照らし合わせる", () => {
    const { rows, problems } = parseFundOrgList([notes, table]);
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      {
        name: "架空　一郎",
        chamber: "衆",
        district: "架空１",
        ministerOrg: null,
        prefectureOrg: { prefecture: "北海道", name: "架空会" },
        page: 2,
      },
      {
        name: "見本　花子",
        chamber: "衆",
        district: "北海道",
        ministerOrg: "見本政策研究会",
        prefectureOrg: null,
        page: 2,
      },
    ]);
  });

  it("見出しの位置が変わったら、読まずに止める（表の形が変わったしるし）", () => {
    const moved = page(
      ...header.map((g) => g.map((x) => ({ ...x, y: x.y + 40 }))),
      text(157, 89, "見本　花子"),
      text(157, 192, "衆"),
      text(157, 299, "見本会"),
    );
    const { problems } = parseFundOrgList([notes, moved]);
    expect(problems.join("\n")).toContain("見出し「氏名」");
  });

  it("読んだ団体の数が、書かれた数と合わなければ止める", () => {
    const one = page(
      ...header,
      text(157, 89, "見本　花子"),
      text(157, 192, "衆"),
      text(157, 299, "見本会"),
    );
    expect(parseFundOrgList([notes, one]).problems.join("\n")).toContain("と合わない");
  });

  it("氏名の照合：空白・互換用の漢字・字体の違いをそろえ、外字はどの1字にも当たる", () => {
    expect(normalizeName("髙橋　﨑子")).toBe("高橋崎子");
    expect(normalizeName("福田（U+FA1B の福）".replace("福", "福"))).toContain("福田");
    expect(normalizeName("三ツ林")).toBe(normalizeName("三ッ林"));
    expect(nameMatcher(`${UNREADABLE}　清人`).test(normalizeName("架 清人"))).toBe(true);
    expect(nameMatcher("●　清人").test(normalizeName("架 清人"))).toBe(true);
    expect(nameMatcher("架空　一郎").test(normalizeName("架空 二郎"))).toBe(false);
  });

  it("団体名の外字を、結び付いた議員の氏名で補う。補えなければ null", () => {
    expect(fillUnreadable(`${UNREADABLE}清人後援会`, `${UNREADABLE}　清人`, "架 清人")).toBe(
      "架清人後援会",
    );
    expect(fillUnreadable(`${UNREADABLE}友会`, `${UNREADABLE}　清人`, "架 清人")).toBeNull();
    expect(fillUnreadable("見本会", "見本　花子", "見本 花子")).toBe("見本会");
  });
});

describe("名簿の行を、いまの衆議院議員に結び付ける", () => {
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
  const district = (
    id: string,
    kind: District["kind"],
    name: string,
    n: number | null,
  ): District => ({
    id,
    chamberId: "kokkai-shugiin",
    slug: id,
    kind,
    name,
    prefCodes: ["01"],
    number: n,
    parentId: null,
    seats: { value: 1, sourceId: "src-a" },
    municipalities: { value: [], sourceId: "src-a" },
    validFrom: "2020-01-01",
    validTo: null,
  });
  const membership = (
    personId: string,
    districtId: string,
    to: string | null = null,
  ): Membership => ({
    id: `ms-${personId}-shugiin`,
    personId,
    chamberId: "kokkai-shugiin",
    electionId: null,
    from: "2026-01-01",
    to,
    districtId: { value: districtId, sourceId: "src-a" },
    electedVia: { value: "district", sourceId: "src-a" },
    timesElected: { value: 1, sourceId: "src-a" },
    affiliations: [],
  });
  const districts = [
    district("shugiin-01-1", "single-member", "架空県第1区", 1),
    district("shugiin-block-hokkaido", "pr-block", "北海道ブロック", null),
  ];
  const row = (
    name: string,
    d: string,
    org: { minister?: string; pref?: [string, string] },
    chamber: "衆" | "参" = "衆",
  ) => ({
    name,
    chamber,
    district: d,
    ministerOrg: org.minister ?? null,
    prefectureOrg: org.pref ? { prefecture: org.pref[0], name: org.pref[1] } : null,
    page: 2,
  });

  it("選挙区を確かめる（小選挙区は「架空１」、比例代表はブロック名）", () => {
    expect(districtMatches("架空１", districts[0] as District)).toBe(true);
    expect(districtMatches("架空２", districts[0] as District)).toBe(false);
    expect(districtMatches("北海道", districts[1] as District)).toBe(true);
  });

  it("結び付け・届出先・外字の補い・名簿にない議員・参議院の行", () => {
    const r = buildFundOrgs({
      rows: [
        row("架空　一郎", "架空１", { pref: ["北海道", "架空会"] }),
        row(`${UNREADABLE}　花子`, "北海道", { minister: `${UNREADABLE}花子後援会` }),
        row("例題　次郎", "架空１", { minister: "例題会" }), // いまの議員にいない
        row("参院　太郎", "比例", { minister: "参院会" }, "参"),
      ],
      people: [person("m1", "架空 一郎"), person("m2", "架 花子"), person("m3", "例題 三郎")],
      memberships: [
        membership("m1", "shugiin-01-1"),
        membership("m2", "shugiin-block-hokkaido"),
        membership("m3", "shugiin-01-1"),
      ],
      districts,
      sourceId: "src-soumu-fund-org-list",
    });
    expect(r.problems).toEqual([]);
    expect(r.orgs).toEqual([
      {
        id: "fund-org-m1",
        personId: "m1",
        kind: "fund-management",
        name: "架空会",
        filedWith: { kind: "prefecture", prefCode: "01" },
        sourceId: "src-soumu-fund-org-list",
      },
      {
        id: "fund-org-m2",
        personId: "m2",
        kind: "fund-management",
        name: "架花子後援会",
        filedWith: { kind: "minister" },
        sourceId: "src-soumu-fund-org-list",
        // 外字を補ったことを注記する（決定事項27の例外）
        note: "名簿では団体名の一部が外字。議員の氏名（衆議院のサイトの表記）の字で補った",
      },
    ]);
    expect(r.withoutOrg).toEqual(["m3"]);
    expect(r.skippedSangiin).toBe(1);
    expect(r.warnings.join("\n")).toContain(
      "「例題　次郎」（架空１）：いまの衆議院議員に当たらない",
    );
    expect(r.warnings.join("\n")).toContain("団体名の外字を議員の氏名で補った（架花子後援会）");
  });

  it("名簿の時点のあとに議員でなくなった人の団体も結ぶ。同じ氏名のいまの議員がいれば、いまの議員を優先する（決定事項35）", () => {
    const build = (former: string) =>
      buildFundOrgs({
        rows: [row("架空　一郎", "架空１", { minister: "架空会" })],
        people: [person("m1", former), person("m2", "架空 一郎")],
        memberships: [
          membership("m1", "shugiin-01-1", "2026-12-15"),
          ...(former === "架空 一郎" ? [] : [membership("m2", "shugiin-01-1")]),
        ],
        districts,
        sourceId: "src-soumu-fund-org-list",
      });
    const r = build("架空 一郎");
    expect(r.orgs.map((o) => o.personId)).toEqual(["m1"]);
    expect(r.warnings).toEqual([]);
    expect(r.withoutOrg).toEqual([]);
    expect(build("見本 一郎").orgs.map((o) => o.personId)).toEqual(["m2"]);
  });

  it("選挙区が合わなければ注意を出し、届出先が都道府県名でなければ止める", () => {
    const r = buildFundOrgs({
      rows: [
        row("架空　一郎", "北海道", { minister: "架空会" }),
        row("見本　花子", "北海道", { pref: ["架空州", "見本会"] }),
      ],
      people: [person("m1", "架空 一郎"), person("m2", "見本 花子")],
      memberships: [membership("m1", "shugiin-01-1"), membership("m2", "shugiin-block-hokkaido")],
      districts,
      sourceId: "src-soumu-fund-org-list",
    });
    expect(r.warnings.join("\n")).toContain("m1 の選挙区（架空県第1区）と合わない");
    expect(r.problems.join("\n")).toContain("届出先「架空州」が都道府県名でない");
  });
});

describe("取り込みに失敗したら、前回のデータのまま進む", () => {
  const sample = generateSampleDataset();
  const [first] = sample.people;
  if (!first) throw new Error("サンプルに議員がいない");
  const roster = {
    id: FUND_ORG_SOURCE_ID,
    url: "https://example.go.jp/meibo.pdf",
    title: "架空の政治団体名簿",
    publisher: "架空の省",
    retrievedAt: "2026-12-01",
    licenseId: "pdl-1.0" as const,
  };
  const org = (personId: string): PoliticalOrganization => ({
    id: `fund-org-${personId}`,
    personId,
    kind: "fund-management",
    name: "架空会",
    filedWith: { kind: "minister" },
    sourceId: FUND_ORG_SOURCE_ID,
  });
  // 名簿のページの取得が 404 で失敗する。取得した原本の置き場所は一時ディレクトリ
  const failing = () =>
    new PoliteFetcher({
      sleepImpl: async () => {},
      retries: 0,
      fetchImpl: (async () => new Response("x", { status: 404 })) as typeof fetch,
    });
  const ctx = {
    people: sample.people,
    memberships: sample.memberships,
    districts: sample.districts,
  };

  it("前回の団体（いまの議員の分だけ）と前回の名簿の出典を残し、失敗の理由を返す", async () => {
    const out = await buildFundOrgsOrKeepPrevious(
      failing(),
      mkdtempSync(join(tmpdir(), "fund-orgs-")),
      ctx,
      { orgs: [org(first.id), org("m99999")], sources: [roster, ...sample.sources.slice(0, 1)] },
    );
    expect(out.orgs.map((o) => o.personId)).toEqual([first.id]);
    expect(out.sources.map((s) => s.id)).toEqual([FUND_ORG_SOURCE_ID]);
    expect(out.fallback).toMatch(/取り込みに失敗したので、前回のデータのまま（1人）/);
    expect(out.notes).toEqual([out.fallback]);
    expect(out.summary).toBeNull();
  });

  it("前回のデータがなければ、団体も出典もなしで進む", async () => {
    const out = await buildFundOrgsOrKeepPrevious(
      failing(),
      mkdtempSync(join(tmpdir(), "fund-orgs-")),
      ctx,
      null,
    );
    expect(out.orgs).toEqual([]);
    expect(out.sources).toEqual([]);
    expect(out.fallback).toMatch(/前回のデータのまま（0人）/);
  });
});
