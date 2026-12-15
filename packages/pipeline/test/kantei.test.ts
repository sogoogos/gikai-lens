import type { Membership, Person, Role } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { buildCabinetRoles, joinTitles, primaryTitle } from "../src/normalize/cabinet-roles.ts";
import {
  type CabinetRoster,
  findOtherRosterUrls,
  findRosterIndexUrl,
  parseCabinetRoster,
} from "../src/sources/kantei.ts";

// 首相官邸の名簿と同じ作りの架空のページ（人名・内閣名は架空）
const item = (titles: string, name: string, kana: string, house: string, retired = false) => `
<li class="list-profile__item${retired ? " list-profile__item--retired" : ""}">  <a class="list-profile__link" href="/jp/1/meibo/daijin/x.html"> <div class="list-profile__details"> <div class="list-profile__title">${titles}</div> <div class="list-profile__content"> <p class="list-profile__name"> ${name} <span class="list-profile__name--ruby">（${kana}）</span> </p> ${house ? `<p class="label label--default"> ${house} </p>` : ""} </div> </div> </a> </li>`;

const page = (title: string, items: string) =>
  `<html><head><title>${title} | 首相官邸</title></head><body><ul>${items}</ul></body></html>`;

const ROSTER = page(
  "架空内閣 閣僚等名簿",
  item("内閣総理大臣", "架空 一郎", "かくう いちろう", "衆議院") +
    item(
      "甲大臣<br />内閣府特命担当大臣（乙）<br />丙担当",
      "見本 花子",
      "みほん はなこ",
      "衆議院",
    ) +
    item("丁大臣", "参院 太郎", "さんいん たろう", "参議院") +
    item("内閣法制局長官", "民間 次郎", "みんかん じろう", "") +
    item(
      "内閣官房副長官",
      '<img src="/x.png" alt="（がいじ さぶろう）" class="externalCharacter gaiji">',
      "がいじ さぶろう",
      "衆議院",
    ) +
    item(
      "戊大臣<br />令和８年９月１７日～令和８年１０月１５日",
      "退任 四郎",
      "たいにん しろう",
      "衆議院",
      true,
    ),
);

describe("首相官邸の名簿", () => {
  it("トップページといまの名簿から、各名簿の URL を探す", () => {
    expect(findRosterIndexUrl('<a href="/jp/1/meibo/index.html">閣僚等名簿</a>')).toBe(
      "https://www.kantei.go.jp/jp/1/meibo/index.html",
    );
    expect(() => findRosterIndexUrl("<a href='/x'>名簿</a>")).toThrow("0 個");
    const idx = `<a href="/jp/1/meibo/fukudaijin.html">架空内閣 副大臣名簿</a>
      <a href="/jp/1/meibo/seimukan.html">架空内閣 大臣政務官名簿</a>
      <a href="/jp/1/meibo/sourihosakan.html">架空内閣 内閣総理大臣補佐官名簿</a>`;
    expect(findOtherRosterUrls(idx, "https://www.kantei.go.jp/jp/1/meibo/index.html")).toEqual({
      fukudaijin: "https://www.kantei.go.jp/jp/1/meibo/fukudaijin.html",
      seimukan: "https://www.kantei.go.jp/jp/1/meibo/seimukan.html",
      hosakan: "https://www.kantei.go.jp/jp/1/meibo/sourihosakan.html",
    });
  });

  it("役職の行・氏名・ふりがな・院を読み、外字の氏名は null、退任した人の在任期間は役職に入れない", () => {
    const r = parseCabinetRoster(ROSTER, "x");
    expect(r.title).toBe("架空内閣 閣僚等名簿");
    expect(r.entries).toEqual([
      {
        titles: ["内閣総理大臣"],
        name: "架空 一郎",
        nameKana: "かくう いちろう",
        house: "衆議院",
        retired: false,
      },
      {
        titles: ["甲大臣", "内閣府特命担当大臣（乙）", "丙担当"],
        name: "見本 花子",
        nameKana: "みほん はなこ",
        house: "衆議院",
        retired: false,
      },
      {
        titles: ["丁大臣"],
        name: "参院 太郎",
        nameKana: "さんいん たろう",
        house: "参議院",
        retired: false,
      },
      {
        titles: ["内閣法制局長官"],
        name: "民間 次郎",
        nameKana: "みんかん じろう",
        house: null,
        retired: false,
      },
      {
        titles: ["内閣官房副長官"],
        name: null,
        nameKana: "がいじ さぶろう",
        house: "衆議院",
        retired: false,
      },
      {
        titles: ["戊大臣"],
        name: "退任 四郎",
        nameKana: "たいにん しろう",
        house: "衆議院",
        retired: true,
      },
    ]);
  });

  it("作りが違うページでは止まる", () => {
    expect(() => parseCabinetRoster(page("架空", ""), "x")).toThrow("見出し");
    expect(() => parseCabinetRoster(page("架空内閣 閣僚等名簿", ""), "x")).toThrow("1人もいません");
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
  person("m2", "見本花子", "みほん はなこ"),
  person("m3", "外字 三郎", "がいじ さぶろう"),
  person("m4", "退任 四郎", "たいにん しろう"),
];
const build = (
  roster: CabinetRoster,
  prevRoles: Role[] = [],
  memberships = PEOPLE.map((p) => membership(p.id)),
) =>
  buildCabinetRoles({
    rosters: [
      {
        kind: "daijin",
        page: {
          url: "https://www.kantei.go.jp/jp/1/meibo/index.html",
          parsed: roster,
          raw: RAW,
          retrievedOn: "2026-12-07",
        },
      },
    ],
    people: PEOPLE,
    memberships,
    prevRoles,
  });

describe("内閣の役職を組み立てる", () => {
  it("衆議院の人を照合して役職を作る。参議院の人は数えるだけ、議員でない人・退任した人は入れない", () => {
    const r = build(parseCabinetRoster(ROSTER, "x"));
    expect(r.problems).toEqual([]);
    expect(r.skippedCouncillors).toBe(1);
    expect(r.roles.map((x) => [x.id, x.personId, x.title])).toEqual([
      ["role-cabinet-daijin-m1", "m1", "内閣総理大臣"],
      ["role-cabinet-daijin-m2", "m2", "甲大臣、内閣府特命担当大臣（乙）、丙担当"],
      ["role-cabinet-daijin-m3", "m3", "内閣官房副長官"],
    ]);
    expect(r.roles[0]).toMatchObject({
      kind: "cabinet",
      orgId: null,
      from: "2026-12-07",
      to: null,
      sourceId: "src-kantei-meibo-daijin",
      note: "就任日ではなく、首相官邸の名簿（架空内閣 閣僚等名簿）で確かめた日",
    });
    expect(r.sources.map((s) => [s.id, s.publisher, s.licenseId])).toEqual([
      ["src-kantei-meibo-daijin", "首相官邸", "pdl-1.0"],
    ]);
  });

  it("議員一覧から外れた人が名簿に残っているだけなら、止めずに役職を載せないで知らせる（決定事項35）", () => {
    const memberships = PEOPLE.map((p) => membership(p.id)).map((m) =>
      m.personId === "m2" ? { ...m, to: "2026-12-01" } : m,
    );
    const r = build(parseCabinetRoster(ROSTER, "x"), [], memberships);
    expect(r.problems).toEqual([]);
    expect(r.roles.map((x) => x.personId)).toEqual(["m1", "m3"]);
    expect(r.notes).toEqual([expect.stringContaining("衆議院の議員一覧から外れている")]);
  });

  it("前回と同じ役職は始まりの日を引き継ぐ。衆議院の議員一覧にいない人は止める", () => {
    const first = build(parseCabinetRoster(ROSTER, "x")).roles;
    const prev = first.map((x) => ({ ...x, from: "2026-10-01" }));
    expect(build(parseCabinetRoster(ROSTER, "x"), prev).roles[0]?.from).toBe("2026-10-01");
    const stranger = parseCabinetRoster(
      page("架空内閣 閣僚等名簿", item("甲大臣", "知らない 人", "しらない ひと", "衆議院")),
      "x",
    );
    expect(build(stranger).problems).toEqual([
      expect.stringContaining("「知らない 人（しらない ひと）」が衆議院の議員一覧にいない"),
    ]);
  });

  it("参議院の議員のデータがあれば参議院の人も照合する。氏名は字体の違い（𠮷と吉）をそろえて比べる", () => {
    const roster = parseCabinetRoster(
      page(
        "架空内閣 大臣政務官名簿",
        item("甲大臣政務官", "架空 一郎", "かくう いちろう", "衆議院") +
          item("乙大臣政務官", "\u{20BB7}見 次子", "よしみ つぎこ", "参議院"),
      ),
      "x",
    );
    const councillor = person("m9", "吉見 次子", "よしみ つぎこ");
    const r = buildCabinetRoles({
      rosters: [
        {
          kind: "seimukan",
          page: {
            url: "https://www.kantei.go.jp/jp/1/meibo/seimukan.html",
            parsed: roster,
            raw: RAW,
            retrievedOn: "2026-12-07",
          },
        },
      ],
      people: [...PEOPLE, councillor],
      memberships: [
        ...PEOPLE.map((p) => membership(p.id)),
        { ...membership("m9"), id: "ms-m9-sangiin", chamberId: "kokkai-sangiin" },
      ],
      prevRoles: [],
    });
    expect(r.problems).toEqual([]);
    expect(r.skippedCouncillors).toBe(0);
    expect(r.roles.map((x) => [x.personId, x.title])).toEqual([
      ["m1", "甲大臣政務官"],
      ["m9", "乙大臣政務官"],
    ]);
  });

  it("主な役職が前回と同じなら、兼ねる担当が増減しても始まりの日を引き継ぐ。主な役職が変われば今日", () => {
    const first = build(parseCabinetRoster(ROSTER, "x")).roles;
    const prev = first.map((x) => ({ ...x, from: "2026-10-01" }));
    // 見本 花子（m2）の担当が1つ減り、架空 一郎（m1）は別の大臣になった名簿
    const changed = parseCabinetRoster(
      page(
        "架空内閣 閣僚等名簿",
        item("甲大臣", "架空 一郎", "かくう いちろう", "衆議院") +
          item("甲大臣<br />内閣府特命担当大臣（乙）", "見本 花子", "みほん はなこ", "衆議院"),
      ),
      "x",
    );
    const roles = new Map(build(changed, prev).roles.map((r) => [r.personId, r]));
    expect(roles.get("m2")).toMatchObject({
      title: "甲大臣、内閣府特命担当大臣（乙）",
      from: "2026-10-01",
    });
    expect(roles.get("m1")).toMatchObject({ title: "甲大臣", from: "2026-12-07" });
  });

  it("主な役職は、つないだ役職の先頭", () => {
    expect(primaryTitle("甲大臣、内閣府特命担当大臣（乙）、丙担当")).toBe("甲大臣");
    expect(primaryTitle("内閣総理大臣補佐官（甲担当）")).toBe("内閣総理大臣補佐官（甲担当）");
  });

  it("括弧の行は前の行に続けてつなぐ", () => {
    expect(joinTitles(["内閣総理大臣補佐官", "（甲担当）"])).toBe("内閣総理大臣補佐官（甲担当）");
    expect(joinTitles(["甲副大臣", "兼内閣府副大臣"])).toBe("甲副大臣、兼内閣府副大臣");
  });
});
