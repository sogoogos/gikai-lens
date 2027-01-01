import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkIntegrity } from "@gikai-lens/core";
import { describe, expect, it } from "vitest";
import { generateSampleDataset, SAMPLE_DATE } from "../src/sample/generate.ts";
import {
  isPartial,
  KOKKAI_WORDS_FILE,
  KokkaiWordsFile,
  kokkaiWordsFrom,
  mergeYears,
  missedMonths,
  readingOf,
  settledMonths,
  WORD_RULES_FILE,
  WordRules,
  wordYear,
} from "../src/words/file.ts";
import {
  countMonth,
  excluder,
  fieldOf,
  MONTH_WORDS,
  type SpeechWords,
  selectWords,
} from "../src/words/select.ts";
import { parseWordPage } from "../src/words/speech.ts";

const none = { names: new Set<string>(), surnames: new Set<string>(), parties: new Set<string>() };
const speech = (i: number, runs: string[], m = "環境委員会"): SpeechWords => ({
  i: `kaigi${i}`,
  m,
  st: "member",
  runs,
  seg: [],
});

describe("会議録の読み取り", () => {
  const record = (speech: string, extra: Record<string, unknown> = {}) => ({
    speechID: "1",
    issueID: "kaigi1",
    nameOfMeeting: "環境委員会",
    speaker: "架空　一郎",
    speakerPosition: null,
    speech,
    ...extra,
  });
  const page = (...speechRecord: unknown[]) =>
    parseWordPage({ numberOfRecords: speechRecord.length, speechRecord }, "u");

  it("漢字・カタカナ・英字の続きを、重ねずに取り出し、本文は返さない", () => {
    const p = page(record("○架空委員　架空税と架空税、ＣＯ２とサンプル計画の話です。"));
    expect(p.speeches[0]?.runs).toEqual(["架空税", "CO2", "サンプル計画"]);
    expect(p.names).toEqual(["架空一郎"]);
    expect(JSON.stringify(p)).not.toContain("の話です");
  });

  it("委員長の発言と、出席者の一覧は、数えないものとして分ける", () => {
    const p = page(
      record("○架空委員長　次に、見本君。"),
      record("出席委員　架空一郎", { speaker: "会議録情報" }),
    );
    expect(p.speeches.map((s) => s.st)).toEqual(["presiding", "header"]);
    expect(countMonth(p.speeches)).toMatchObject({ speeches: 0, meetings: 0 });
  });

  it("件数のない応答は止める", () => {
    expect(() => parseWordPage({ message: "x" }, "u")).toThrow("読めません");
  });
});

describe("言葉を外す規則", () => {
  const drop = excluder(
    {
      names: new Set(["架空一郎", "見本花子"]),
      surnames: new Set(["架空"]),
      parties: new Set(["A党"]),
      words: new Set(["質疑"]),
    },
    new Set(["受"]),
  );
  it.each([
    "架空一郎",
    "架空大臣",
    "見本",
    "A党",
    "質疑",
    "環境省",
    "三年",
    "本案",
    "積極的",
    "架空条約",
    "環境法",
  ])("%s は外す", (w) => expect(drop(w)).toBe(true));
  it.each(["原油", "太陽光パネル", "NHK", "憲法"])("%s は残す", (w) => expect(drop(w)).toBe(false));
});

describe("分野は、会議の名前で決める", () => {
  it.each([
    ["外務委員会", "foreign"],
    ["財政金融委員会", "economy"],
    ["法務委員会", "living"],
    ["農林水産委員会", "land"],
    ["総務委員会", "governance"],
    ["沖縄・北方問題及び地方に関する特別委員会", "governance"],
  ])("%s", (m, f) => expect(fieldOf(m)).toBe(f));
});

describe("月と年の言葉を選ぶ", () => {
  // 1か月1,200件・60の会議。「共通税」はどの月も同じくらい、「架空税」は4月だけに多い
  const month = (only: string, extra: (i: number) => string[] = () => []) =>
    countMonth(
      Array.from({ length: 1200 }, (_, i) =>
        speech(i % 60, [
          ...(i % 60 < 20 ? ["共通税"] : []),
          ...(i % 60 < 10 ? [only] : []),
          ...extra(i),
        ]),
      ),
    );
  const counts = new Map([
    ["2026-04", month("架空税", (i) => (i % 60 === 0 ? ["一会議"] : ["全会議"]))],
    ["2026-05", month("見本税")],
    ["2026-06", countMonth([speech(1, ["少数月"])])],
  ]);
  const s = selectWords(counts, { ...none, words: new Set() });

  it("ほかの月より多く出た言葉だけを選び、発言の少ない月は作らない", () => {
    expect(s.months.map((m) => [m.month, m.words.map((w) => w.word)])).toEqual([
      ["2026-04", ["架空税"]],
      ["2026-05", ["見本税"]],
    ]);
    expect(s.months[0]?.words[0]).toEqual({
      word: "架空税",
      speeches: 200,
      meetings: 10,
      field: "living",
    });
    expect(s.whole).toMatchObject({ speeches: 2401, meetings: 121 });
    expect(s.whole.words.map((w) => w.word).sort()).toEqual(["架空税", "見本税"].sort());
  });

  it("手で外した言葉は、選ばない", () => {
    const t = selectWords(counts, { ...none, words: new Set(["架空税"]) });
    expect(t.months[0]?.words).toEqual([]);
  });

  it("読みが登録されていない言葉があれば止める", () => {
    const readOn = new Map([...counts.keys()].map((m) => [m, "2026-06-10"]));
    const rules = { excluded: {}, readings: { 架空税: "かくうぜい" } };
    expect(() => wordYear(2026, s, counts, readOn, rules)).toThrow("見本税");
    const y = wordYear(2026, s, counts, readOn, {
      excluded: {},
      readings: { ...rules.readings, 見本税: "みほんぜい" },
    });
    expect(y.entries[0]).toEqual({
      word: "架空税",
      reading: "かくうぜい",
      // 読んでいない月は null、読んで出なかった月は 0
      monthly: [null, null, null, 200, 0, 0, null, null, null, null, null, null],
    });
    expect(y.months.map((m) => m.partial)).toEqual([false, true]);
  });

  it("月が終わってすぐに読み、まだ少ししか公開されていない月は、数に入れない", () => {
    const at = (june: string) =>
      settledMonths(counts, new Map([...counts.keys()].map((m) => [m, june])));
    // 5月は途中でも、数が多いので入れる。6月は少ないので入れない
    expect([...at("2026-06-10").keys()]).toEqual(["2026-04", "2026-05"]);
    expect([...at("2026-07-28").keys()]).toEqual(["2026-04", "2026-05"]);
    // 出そろったころに読めば、少ない月も入れる（国会が開かれていない月など）
    expect([...at("2026-07-29").keys()]).toEqual(["2026-04", "2026-05", "2026-06"]);
  });

  it("読んだ月のあいだにある、読んでいない月を知らせる", () => {
    const read = new Map([...counts].filter(([m]) => m !== "2026-05"));
    expect(missedMonths(2026, read)).toEqual(["2026-01", "2026-02", "2026-03", "2026-05"]);
    expect(missedMonths(2026, new Map())).toEqual([]);
    // 年をまたいで読んだとき
    expect(missedMonths(2026, new Map([...counts, ["2027-01", month("別年税")]]))).toEqual(
      ["01", "02", "03", "07", "08", "09", "10", "11", "12"].map((m) => `2026-${m}`),
    );
  });

  describe("年ごとの結果を、前の結果と合わせる", () => {
    const rules = {
      excluded: {},
      readings: { 架空税: "かくうぜい", 見本税: "みほんぜい", 別年税: "べつねんぜい" },
    };
    const ex = { ...none, words: new Set<string>() };
    const on = (read: ReadonlyMap<string, unknown>, day: string) =>
      new Map([...read.keys()].map((m) => [m, day]));
    const first = mergeYears(counts, on(counts, "2026-08-01"), null, ex, rules).file;

    it("言葉を選べない年は入れず、出典の取得日も進めない", () => {
      const read = new Map([["2027-01", month("別年税")]]);
      const next = mergeYears(read, on(read, "2027-03-01"), first, ex, rules);
      expect(next.file).toEqual(first);
      expect(next.warnings.at(-1)).toContain("2027年：まだ言葉を選べない");
    });

    it("ほかの月の発言がとても少ない年も、まだ入れない", () => {
      const few = countMonth(Array.from({ length: 70 }, (_, i) => speech(i, ["少数月"])));
      const read = new Map([
        ["2027-01", few],
        ["2027-02", month("別年税")],
      ]);
      const next = mergeYears(read, on(read, "2027-08-01"), first, ex, rules);
      expect(next.file).toEqual(first);
    });

    it("年をまたいで読んだときも、前の年の読み忘れを知らせる", () => {
      const read = new Map([...counts, ["2027-01", month("別年税")]]);
      const next = mergeYears(read, on(read, "2027-08-01"), first, ex, rules);
      expect(next.warnings[0]).toContain("2026-12：まだ読んでいない");
    });

    it("数に入れた月を読んだ日だけを、取得日にする", () => {
      const read = new Map([...counts, ["2026-07", countMonth([speech(1, ["少数月"])])]]);
      const readOn = on(read, "2026-08-02").set("2026-07", "2026-08-03");
      const next = mergeYears(read, readOn, first, ex, rules);
      expect(next.file.retrievedAt).toBe("2026-08-02");
      expect(next.warnings[0]).toContain("2026-07");
      expect(next.file.years[0]?.entries[0]?.monthly[6]).toBeNull();
    });

    it("前に数が入っていた月が手元の記録になければ、止める", () => {
      const read = new Map([...counts].filter(([m]) => m !== "2026-04"));
      expect(() => mergeYears(read, on(read, "2026-08-02"), first, ex, rules)).toThrow(
        /^2026-04：/,
      );
    });
  });
});

it("カタカナの言葉の読みは、そのままひらがなにする", () => {
  const rules = { excluded: {}, readings: {} };
  expect(readingOf("ホルムズ", rules)).toBe("ほるむず");
  expect(readingOf("サンプル計画", rules)).toBeNull();
});

it("月の終わりから4週間たつまでは「途中」とする", () => {
  expect(isPartial("2026-12", "2027-01-28")).toBe(true);
  expect(isPartial("2026-12", "2027-01-29")).toBe(false);
});

it("整合性の検証：数に入れていない月は、どの言葉でも同じでなければならない", () => {
  const ds = generateSampleDataset();
  const words = ds.kokkaiWords;
  if (!words) throw new Error("サンプルに言葉のデータがない");
  const problems = (d: typeof ds) =>
    checkIntegrity(d, SAMPLE_DATE).filter((x) => x.includes("まだ読んでいない月"));
  expect(problems(ds)).toEqual([]);
  // 1つの言葉だけ、読んでいない月（null）を 0 にする。合計は変わらない
  const broken = structuredClone(words);
  const first = broken.years[0]?.entries[0];
  if (!first) throw new Error("言葉がない");
  first.monthly = first.monthly.map((n) => n ?? 0);
  expect(problems({ ...ds, kokkaiWords: broken })).toHaveLength(1);
});

describe("置いてある表（data/reference/kokkai-words.json）", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const read = (p: string) => JSON.parse(readFileSync(resolve(root, p), "utf8"));
  const file = KokkaiWordsFile.parse(read(KOKKAI_WORDS_FILE));
  const rules = WordRules.parse(read(WORD_RULES_FILE));

  it("登録した外す言葉・読みと同じで、外した言葉が入っていない", () => {
    expect(file.excluded).toEqual(
      Object.entries(rules.excluded).map(([reason, words]) => ({ reason, words })),
    );
    const excluded = new Set(file.excluded.flatMap((g) => g.words));
    for (const y of file.years)
      for (const e of y.entries) {
        expect(excluded.has(e.word), e.word).toBe(false);
        expect(e.reading, e.word).toBe(readingOf(e.word, rules));
      }
  });

  it("月ごとの言葉は決まった数までで、多い順に並び、月ごとの数と合う", () => {
    for (const y of file.years) {
      const monthly = new Map(y.entries.map((e) => [e.word, e.monthly]));
      expect(y.months.reduce((n, m) => n + m.speeches, 0)).toBeLessThanOrEqual(y.whole.speeches);
      for (const m of y.months) {
        expect(m.words.length).toBeLessThanOrEqual(MONTH_WORDS);
        const at = Number(m.month.slice(5)) - 1;
        for (const w of m.words) expect(monthly.get(w.word)?.[at], w.word).toBe(w.speeches);
        const n = m.words.map((w) => w.speeches);
        expect(n).toEqual([...n].sort((a, b) => b - a));
      }
    }
  });

  it("出典は、読んだ日と年が入る", () => {
    const { source } = kokkaiWordsFrom(file);
    expect(source.retrievedAt).toBe(file.retrievedAt);
    expect(source.title).toContain("2026年");
  });
});
