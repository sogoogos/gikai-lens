import { describe, expect, it } from "vitest";
import { ageRange, ageText, exactAge } from "../src/age.ts";
import { kanaToRomajiSlug, personSlug, uncertainRomajiWords } from "../src/romaji.ts";

describe("ageText", () => {
  it("満年齢が決まれば1つ、生年だけ・生年月だけで決まらなければ幅、分からなければ null", () => {
    expect(ageText("1954-06-10", "2026-12-07")).toBe("72");
    expect(ageText("1954-06", "2026-12-07")).toBe("72");
    // 生年月が基準日と同じ月だと、その月の誕生日の前か後かで1歳違う
    expect(ageText("1954-12", "2026-12-07")).toBe("71〜72");
    expect(ageText("1960", "2026-12-07")).toBe("65〜66");
    expect(ageText(null, "2026-12-07")).toBeNull();
  });
});

describe("ageRange", () => {
  it("誕生日の前日・当日", () => {
    expect(exactAge("1956-12-06", "2026-12-05")).toBe(69);
    expect(exactAge("1956-12-05", "2026-12-05")).toBe(70);
  });

  it("2月29日生まれ", () => {
    expect(exactAge("1956-02-29", "2026-02-28")).toBe(69);
    expect(exactAge("1956-02-29", "2026-03-01")).toBe(70);
  });

  it("年だけ分かる場合は幅を持つ", () => {
    expect(ageRange("1956", "2026-12-05")).toEqual({ min: 69, max: 70 });
    expect(exactAge("1956", "2026-12-05")).toBeNull();
  });

  it("年月まで分かる場合", () => {
    expect(ageRange("1956-06", "2026-12-05")).toEqual({ min: 70, max: 70 });
    expect(ageRange("1956-12", "2026-12-05")).toEqual({ min: 69, max: 70 });
  });

  it("不明なら null", () => {
    expect(ageRange(null, "2026-12-05")).toBeNull();
  });
});

describe("kanaToRomajiSlug（外務省ヘボン式）", () => {
  it.each([
    ["かくう いちろう", "kaku-ichiro"],
    ["みほん はなこ", "mihon-hanako"],
    ["おおの", "ono"],
    ["さとう", "sato"],
    ["ゆうこ", "yuko"],
    ["いいだ", "iida"],
    ["きっかわ", "kikkawa"],
    ["はっちょう", "hatcho"],
    ["しょうへい", "shohei"],
    ["じゅんいち", "junichi"],
    ["カタカナ タロウ", "katakana-taro"],
    ["ちゅうじょう", "chujo"],
    // 長音のあとに母音が続く形は、まとめる（こう＋いち）
    ["こういち", "koichi"],
    ["ゆういちろう", "yuichiro"],
    // 「o＋う＋え」はまとめない（いの＋うえ）
    ["いのうえ", "inoue"],
    // 長音が取り込むのは1音まで（おお＋おか）
    ["おおおか", "ooka"],
    // 語末の「o＋お」はまとめない（ひろ＋お）。語末の「o＋う」はまとめる
    ["ひろお", "hiroo"],
    ["たろう", "taro"],
  ])("%s → %s", (kana, romaji) => {
    expect(kanaToRomajiSlug(kana)).toBe(romaji);
  });

  it("slug は id で始まる", () => {
    expect(personSlug("m123", "かくう いちろう")).toBe("m123-kaku-ichiro");
  });
});

describe("uncertainRomajiWords（長音の判断が読みの区切りに左右される語）", () => {
  it.each([
    ["こういち", ["こういち"]],
    ["みほん いのうえ", ["いのうえ"]],
    ["おおおか ひろお", ["おおおか", "ひろお"]],
    // 語の途中の「o＋お」「u＋う」「o＋う＋ち」：長音（おお＋の／ゆう＋き／こう＋ち）とも語の切れ目
    // （とよ＋おか／まつ＋うら／ほりの＋うち）とも読める
    ["とよおか まつうら", ["とよおか", "まつうら"]],
    ["ほりのうち", ["ほりのうち"]],
    ["おおの ゆうき", ["おおの", "ゆうき"]],
    // 「o＋う」のあとに子音が続く長音は、よくある形なので印を付けない
    ["さとう たろう", []],
    ["こうじ しょうへい", []],
    ["いいだ はなこ", []],
  ])("%s → %j", (kana, expected) => {
    expect(uncertainRomajiWords(kana)).toEqual(expected);
  });
});
