import { describe, expect, it } from "vitest";
import {
  type CommitteeTitleInput,
  committeeDescription,
  committeeTitle,
  type MemberTitleInput,
  memberDescription,
  memberTitle,
} from "../src/lib/page-titles.ts";

const member: MemberTitleInput = {
  name: "架空 一郎",
  kana: "かくう いちろう",
  label: "参議院議員",
  district: "A県選挙区",
  current: true,
  age: "61",
  funds: false,
};
const facts = "A会、A県選挙区、当選3回";

describe("議員のページの題名と説明文", () => {
  it("年齢のデータがあれば、題名に「年齢」、説明文に年齢を入れる", () => {
    expect(memberTitle(member, "議会レンズ")).toBe(
      "架空 一郎（かくう いちろう）参議院議員・A県選挙区｜年齢・経歴・委員会｜議会レンズ",
    );
    expect(memberDescription({ ...member, facts })).toBe(
      "架空 一郎（かくう いちろう）は参議院議員（A会、A県選挙区、当選3回、61歳）。経歴・役職・所属委員会を出典付きで掲載しています。",
    );
  });

  it("生まれた年しか分からない人は、年齢を幅で書く", () => {
    expect(memberDescription({ ...member, age: "65〜66", facts })).toContain("、65〜66歳）。");
  });

  it("年齢のデータがなければ、題名にも説明文にも年齢を書かない", () => {
    const m = { ...member, age: null };
    expect(memberTitle(m, "議会レンズ")).toBe(
      "架空 一郎（かくう いちろう）参議院議員・A県選挙区｜経歴・委員会｜議会レンズ",
    );
    expect(memberDescription({ ...m, facts })).toContain("（A会、A県選挙区、当選3回）。");
  });

  it("政治資金は、数値を載せている議員だけに入れる", () => {
    const m = { ...member, funds: true };
    expect(memberTitle(m, "議会レンズ")).toContain("｜年齢・経歴・政治資金・委員会｜");
    expect(memberDescription({ ...m, facts })).toContain(
      "経歴・役職・所属委員会・政治資金（資金管理団体の収支）を出典付きで",
    );
  });

  it("元議員は、在職当時の所属と書き、いまの委員会は書かない", () => {
    const m = { ...member, label: "元参議院議員", current: false, age: null };
    expect(memberTitle(m, "議会レンズ")).toBe(
      "架空 一郎（かくう いちろう）元参議院議員・A県選挙区｜経歴・選挙の結果｜議会レンズ",
    );
    expect(memberDescription({ ...m, facts })).toBe(
      "架空 一郎（かくう いちろう）は元参議院議員（A会、A県選挙区、当選3回。在職当時）。経歴・選挙の結果を出典付きで掲載しています。",
    );
  });

  it("所属などが1つも分からなければ、空のかっこを出さない", () => {
    expect(memberDescription({ ...member, age: null, facts: "" })).toContain("は参議院議員。経歴");
    expect(memberDescription({ ...member, facts: "" })).toContain("は参議院議員（61歳）。経歴");
  });
});

describe("委員会のページの題名と説明文", () => {
  const committee: CommitteeTitleInput = {
    chamber: "参議院",
    committee: "見本委員会",
    members: [
      { title: "委員長", name: "架空 一郎", faction: "A会" },
      { title: "理事", name: "架空 二郎", faction: "B会" },
      { title: "理事", name: "架空 三郎", faction: "A会" },
      { title: "委員", name: "架空 四郎", faction: null },
    ],
    retrievedAt: ["2026-12-07", "2026-12-19", "2026-12-08"],
  };

  it("人数・委員長・役職の種類・名簿の取得日（新しいほう）を入れる", () => {
    expect(committeeTitle(committee, "議会レンズ")).toBe(
      "参議院 見本委員会の委員名簿（4人）｜議会レンズ",
    );
    expect(committeeDescription(committee)).toBe(
      "参議院の見本委員会の委員4人の一覧（参議院の委員名簿をもとに作成。2026年12月19日取得）。委員長は架空 一郎（A会）。委員長・理事・委員の氏名と会派を、出典付きで掲載しています。",
    );
  });

  it("院の解散中は、解散したときの委員と書く（決定事項47②）", () => {
    const dissolved = { ...committee, chamber: "衆議院", dissolved: true };
    expect(committeeTitle(dissolved, "議会レンズ")).toBe(
      "衆議院 見本委員会の委員名簿（解散したときの4人）｜議会レンズ",
    );
    expect(committeeDescription(dissolved)).toMatch(
      /^衆議院の見本委員会の、解散したときの委員4人の一覧（衆議院の委員名簿をもとに作成。/,
    );
  });

  it("会長・幹事の会は、その役職の名前で書く", () => {
    const members = [
      { title: "会長", name: "架空 一郎", faction: null },
      { title: "幹事", name: "架空 二郎", faction: "B会" },
      { title: "委員", name: "架空 三郎", faction: "A会" },
    ];
    expect(committeeDescription({ ...committee, members })).toContain(
      "。会長は架空 一郎。会長・幹事・委員の氏名と会派を",
    );
  });

  it("委員長が空席のとき、1人に決まらないときは、委員長を書かない", () => {
    const rest = committee.members.slice(1);
    expect(committeeDescription({ ...committee, members: rest })).toBe(
      "参議院の見本委員会の委員3人の一覧（参議院の委員名簿をもとに作成。2026年12月19日取得）。理事・委員の氏名と会派を、出典付きで掲載しています。",
    );
    const two = [...committee.members, { title: "委員長", name: "架空 五郎", faction: "B会" }];
    expect(committeeDescription({ ...committee, members: two })).not.toContain("委員長は");
  });

  it("委員のデータがないときは、人数も一覧も書かない", () => {
    const none = { ...committee, members: [], retrievedAt: [] };
    expect(committeeTitle(none, "議会レンズ")).toBe("参議院 見本委員会の委員名簿｜議会レンズ");
    expect(committeeDescription(none)).toBe("参議院の見本委員会。委員のデータはありません。");
  });

  it("名簿の取得日が分からないときは、日付を書かない", () => {
    expect(committeeDescription({ ...committee, retrievedAt: [] })).toContain(
      "の一覧（参議院の委員名簿をもとに作成）。委員長は",
    );
  });
});
