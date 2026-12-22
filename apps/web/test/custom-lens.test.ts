import { describe, expect, it } from "vitest";
import {
  type Conditions,
  countTexts,
  EMPTY_CONDITIONS,
  formatConditions,
  hasConditions,
  type MemberAttrs,
  matchMember,
  parseConditions,
  pendingFor,
  timesBucketOf,
} from "../src/lib/custom-lens.ts";

// 架空の議員の値
const member = (over: Partial<MemberAttrs> = {}): MemberAttrs => ({
  faction: "kakuu",
  age: [55, 55],
  times: 1,
  via: "district",
  region: "p13",
  committees: ["yosan"],
  exBureaucrat: false,
  ...over,
});
const cond = (over: Partial<Conditions>): Conditions => ({ ...EMPTY_CONDITIONS, ...over });

describe("条件を掛け合わせるレンズの判定", () => {
  it("条件がなければ、全員が該当", () => {
    expect(hasConditions(EMPTY_CONDITIONS)).toBe(false);
    expect(matchMember(member(), EMPTY_CONDITIONS)).toBe(true);
  });

  it("同じ項目の中は「または」、項目どうしは「かつ」", () => {
    const m = member();
    expect(matchMember(m, cond({ faction: ["mihon", "kakuu"] }))).toBe(true);
    expect(matchMember(m, cond({ faction: ["mihon"] }))).toBe(false);
    expect(matchMember(m, cond({ faction: ["kakuu"], times: ["2"] }))).toBe(false);
    expect(matchMember(m, cond({ faction: ["kakuu"], times: ["1"], via: ["district"] }))).toBe(
      true,
    );
    expect(matchMember(m, cond({ committee: ["kessan", "yosan"] }))).toBe(true);
    expect(matchMember(m, cond({ committee: ["kessan"] }))).toBe(false);
  });

  it("値がない項目はデータなし。どれかが非該当なら非該当", () => {
    const m = member({ times: null, exBureaucrat: null });
    expect(matchMember(m, cond({ times: ["1"] }))).toBeNull();
    expect(matchMember(m, cond({ exBureaucrat: ["yes"] }))).toBeNull();
    // 非該当の項目があれば、ほかがデータなしでも非該当
    expect(matchMember(m, cond({ times: ["1"], faction: ["mihon"] }))).toBe(false);
  });

  it("年代：年齢の幅がまたぐ年代がすべて選ばれていれば該当、どれもなければ非該当、ほかはデータなし", () => {
    const straddle = member({ age: [69, 70] });
    expect(matchMember(straddle, cond({ decade: [60, 70] }))).toBe(true);
    expect(matchMember(straddle, cond({ decade: [70] }))).toBeNull();
    expect(matchMember(straddle, cond({ decade: [50] }))).toBe(false);
    expect(matchMember(member({ age: null }), cond({ decade: [50] }))).toBeNull();
    expect(matchMember(member(), cond({ decade: [50] }))).toBe(true);
  });

  it("当選回数の区分（1回は固定のレンズ「当選1回」と同じ）", () => {
    expect([1, 5, 6, 9, 10, 18].map(timesBucketOf)).toEqual([
      "1",
      "5",
      "6-9",
      "6-9",
      "10plus",
      "10plus",
    ]);
    expect(matchMember(member({ times: 12 }), cond({ times: ["10plus"] }))).toBe(true);
  });

  it("元官僚：該当・非該当", () => {
    expect(matchMember(member({ exBureaucrat: true }), cond({ exBureaucrat: ["yes"] }))).toBe(true);
    expect(matchMember(member({ exBureaucrat: true }), cond({ exBureaucrat: ["no"] }))).toBe(false);
  });
});

describe("準備中（#162）", () => {
  it("判定できないのが、選んだ条件の値が準備中のためか", () => {
    const m = member({
      age: null,
      agePending: true,
      exBureaucrat: null,
      exBureaucratPending: true,
    });
    const decade = cond({ decade: [50] });
    expect(matchMember(m, decade)).toBeNull();
    expect(pendingFor(m, decade)).toBe(true);
    expect(pendingFor(m, cond({ exBureaucrat: ["yes"] }))).toBe(true);
    // 準備中の値を使わない条件だけなら、準備中ではない
    expect(pendingFor(m, cond({ faction: ["kakuu"] }))).toBe(false);
    // ほかの条件で非該当なら、準備中でも非該当で、準備中には数えない
    const judged = cond({ decade: [50], faction: ["other"] });
    expect(matchMember(m, judged)).toBe(false);
    expect(pendingFor(m, judged)).toBe(false);
  });

  it("生年だけが準備中なら、年代の条件だけが準備中", () => {
    const m = member({ age: null, agePending: true });
    expect(pendingFor(m, cond({ decade: [50] }))).toBe(true);
    // 元官僚の値はあるので判定できる
    expect(matchMember(m, cond({ exBureaucrat: ["no"] }))).toBe(true);
    expect(pendingFor(m, cond({ exBureaucrat: ["no"] }))).toBe(false);
    // 元官僚だけが準備中なら、年代の条件では準備中ではない
    const x = member({ exBureaucrat: null, exBureaucratPending: true });
    expect(pendingFor(x, cond({ decade: [50] }))).toBe(false);
    expect(pendingFor(x, cond({ exBureaucrat: ["yes"] }))).toBe(true);
  });

  it("準備中のほかにも判定できない条件があれば、準備中ではなくデータなし", () => {
    // 生年は準備中、選出方法は資料に記載がない
    const m = member({ age: null, agePending: true, via: null });
    const c = cond({ decade: [50], via: ["district"] });
    expect(matchMember(m, c)).toBeNull();
    expect(pendingFor(m, c)).toBe(false);
    // 生年と元官僚がどちらも準備中なら、両方を選んでも準備中
    const both = member({
      age: null,
      agePending: true,
      exBureaucrat: null,
      exBureaucratPending: true,
    });
    expect(pendingFor(both, cond({ decade: [50], exBureaucrat: ["yes"] }))).toBe(true);
  });

  it("資料に記載がないだけの値は、準備中ではない", () => {
    const m = member({ age: null });
    expect(matchMember(m, cond({ decade: [50] }))).toBeNull();
    expect(pendingFor(m, cond({ decade: [50] }))).toBe(false);
  });
});

describe("人数の文", () => {
  it("準備中の人がいなければ、判定できた人のうちの割合を出す", () => {
    const t = countTexts({ matched: 10, unknown: 2, pending: 0, total: 42 }, true);
    expect(t.summary).toBe("該当 10人（判定できた40人のうち25.0%）、データなし 2人");
    expect(t.center).toBe("25.0%（40人中）");
  });

  it("準備中の人がいるあいだは、割合を出さず人数だけにする（#162。2026-12-22 決定）", () => {
    const t = countTexts({ matched: 10, unknown: 2, pending: 1, total: 42 }, true);
    expect(t.summary).toBe(
      "該当 10人（判定できた40人中）、データなし 2人（うち準備中 1人）。準備中の議員がいるあいだは、割合を出していません（値のある議員だけで計算すると偏るため）",
    );
    expect(t.center).toBe("判定できた40人中");
    expect(t.summary).not.toContain("%");
    expect(t.center).not.toContain("%");
  });

  it("条件がなければ、議員全員", () => {
    expect(countTexts({ matched: 42, unknown: 0, pending: 0, total: 42 }, false)).toEqual({
      summary: "条件なし：議員全員（42人）",
      center: "人",
    });
  });
});

describe("条件と URL", () => {
  const allowed = {
    faction: ["kakuu", "mihon"],
    decade: ["40", "50", "60"],
    times: ["1", "2", "10plus"],
    via: ["district", "pr"],
    region: ["p13", "tokyo"],
    committee: ["yosan", "kessan"],
    exBureaucrat: ["yes", "no"],
  };

  it("URL に書き、読み直すと同じ条件になる（並びは選べる値の順）", () => {
    const c = cond({
      faction: ["mihon", "kakuu"],
      decade: [60, 40],
      times: ["10plus"],
      committee: ["kessan"],
    });
    const search = formatConditions(c);
    expect(search).toBe("?kaiha=mihon,kakuu&nendai=60,40&kaisu=10plus&iinkai=kessan");
    expect(parseConditions(search, allowed)).toEqual(
      cond({
        faction: ["kakuu", "mihon"],
        decade: [40, 60],
        times: ["10plus"],
        committee: ["kessan"],
      }),
    );
  });

  it("知らない値・空・重なりは捨てる。条件がなければ空の検索部分", () => {
    expect(parseConditions("?kaiha=kakuu,xxx,kakuu,&kanryo=maybe", allowed)).toEqual(
      cond({ faction: ["kakuu"] }),
    );
    expect(formatConditions(EMPTY_CONDITIONS)).toBe("");
  });
});
