import type { Membership, Person, SpeechStats } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  buildSpeechStatsFromApi,
  MAX_FAILURES_BEFORE_FIRST_SUCCESS,
  MAX_MEMBERS_PER_RUN,
  RUN_BUDGET,
  roleLabelNote,
} from "../src/build/speech-stats.ts";
import { speakerAliases } from "../src/curated/speech-speaker.ts";
import { PoliteFetcher } from "../src/fetch/http.ts";
import { buildSpeechStats } from "../src/normalize/speech-stats.ts";
import { parseSpeechPage, speechQueryUrl, stanceOf } from "../src/sources/ndl-speech.ts";

// 国会会議録の API の応答と同じ形の架空の発言（人名・会議は架空）
const rec = (o: Record<string, unknown>) => ({
  speechID: `${String(o.issueID ?? "X")}_${String(o.speechOrder ?? 1)}`,
  issueID: "X",
  nameOfHouse: "衆議院",
  nameOfMeeting: "甲委員会",
  date: "2026-10-30",
  speechOrder: 1,
  speaker: "架空一郎",
  speakerYomi: "かくういちろう",
  speakerGroup: "甲党",
  speakerPosition: null,
  speakerRole: null,
  speech: "○架空委員　おはようございます。",
  speechURL: `https://kokkai.ndl.go.jp/txt/${String(o.issueID ?? "X")}/${String(o.speechOrder ?? 1)}`,
  ...o,
});

describe("国会会議録の API", () => {
  it("発言者の空白を除いて、期間と100件ずつの条件で URL を作る", () => {
    const u = new URL(
      speechQueryUrl({
        speaker: "かくう いちろう",
        from: "2026-02-08",
        until: "2026-12-07",
        startRecord: 101,
      }),
    );
    expect(u.searchParams.get("speaker")).toBe("かくういちろう");
    expect(u.searchParams.get("maximumRecords")).toBe("100");
    expect(u.searchParams.get("recordPacking")).toBe("json");
    expect(u.searchParams.get("startRecord")).toBe("101");
  });

  it("発言を読み、本文は持たずに冒頭の書き方だけを残す。院・会議名などが欠けていたら止める", () => {
    const p = parseSpeechPage(
      { numberOfRecords: 1, nextRecordPosition: null, speechRecord: [rec({})] },
      "x",
    );
    expect(p.records[0]).toMatchObject({ label: "架空委員", speakerYomi: "かくういちろう" });
    expect(JSON.stringify(p.records[0])).not.toContain("おはようございます");
    expect(() => parseSpeechPage({ message: "error" }, "x")).toThrow("読めません");
    expect(() =>
      parseSpeechPage({ numberOfRecords: 1, speechRecord: [rec({ nameOfMeeting: null })] }, "x"),
    ).toThrow("発言を読めません");
    expect(() =>
      parseSpeechPage({ numberOfRecords: 1, speechRecord: [rec({ issueID: null })] }, "x"),
    ).toThrow("発言を読めません");
  });

  it("立場：委員長・議長などの議事進行、政府の立場、議員として", () => {
    expect(stanceOf({ label: "架空委員長", speakerPosition: null })).toBe("presiding");
    expect(stanceOf({ label: "架空委員長代理", speakerPosition: null })).toBe("presiding");
    expect(stanceOf({ label: "議長（架空一郎君）", speakerPosition: null })).toBe("presiding");
    // 地方で開く公聴会などの座長と、委員長の代わりに議事を進める理事も議事進行
    expect(stanceOf({ label: "架空座長", speakerPosition: null })).toBe("presiding");
    expect(stanceOf({ label: "架空座長代理", speakerPosition: null })).toBe("presiding");
    expect(stanceOf({ label: "理事（架空一郎君）", speakerPosition: null })).toBe("presiding");
    // 「理事」が付いていても、議事を進める書き方でなければ議員としての発言
    expect(stanceOf({ label: "架空理事", speakerPosition: null })).toBe("member");
    expect(stanceOf({ label: "架空国務大臣", speakerPosition: "甲大臣" })).toBe("government");
    expect(stanceOf({ label: "架空副大臣", speakerPosition: null })).toBe("government");
    expect(stanceOf({ label: "架空委員", speakerPosition: null })).toBe("member");
    // 本会議の委員長報告は「○氏名君」で始まるので、議員としての発言に数える
    expect(stanceOf({ label: "架空一郎君", speakerPosition: null })).toBe("member");
    expect(stanceOf({ label: "架空議員", speakerPosition: null })).toBe("member");
    // 議長・副議長は肩書の欄にも「議長」「副議長」と入るが、冒頭の書き方で先に議事進行と決める（#53）
    expect(stanceOf({ label: "議長（架空一郎君）", speakerPosition: "議長" })).toBe("presiding");
    expect(stanceOf({ label: "副議長（架空二郎君）", speakerPosition: "副議長" })).toBe(
      "presiding",
    );
  });
});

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
const M1 = person("m1", "架空 一郎", "かくう いちろう");

describe("議員ごとの発言件数", () => {
  it("読みと氏名が同じ発言だけを、重複を除いて立場ごと・会議ごとに数え、会議のいちばん初めの発言へリンクする", () => {
    const records = parseSpeechPage(
      {
        numberOfRecords: 8,
        speechRecord: [
          rec({ issueID: "B", date: "2026-11-02", speechOrder: 9 }),
          rec({ issueID: "B", date: "2026-11-02", speechOrder: 3 }),
          rec({ issueID: "B", date: "2026-11-02", speechOrder: 3 }), // 重複
          rec({ issueID: "B", date: "2026-11-02", speechOrder: 0, speech: "令和八年…" }),
          rec({ issueID: "A", speechOrder: 1, speech: "○架空委員長　これより会議を開きます。" }),
          rec({
            issueID: "A",
            speechOrder: 5,
            speakerPosition: "甲大臣政務官",
            speech: "○架空大臣政務官　お答えします。",
          }),
          rec({ issueID: "C", speaker: "架空壱郎", nameOfMeeting: "乙委員会" }),
          rec({ issueID: "D", speakerYomi: "かくういちろうた" }),
          rec({ issueID: "E", date: "2026-01-10" }),
        ],
      },
      "x",
    ).records;
    const r = buildSpeechStats({
      person: M1,
      membership: membership("m1"),
      records,
      until: "2026-12-07",
    });
    expect(r.stats.counts.value).toEqual({
      total: 4,
      asMember: 2,
      asGovernment: 1,
      presiding: 1,
      meetings: 2,
    });
    expect(r.stats.recent.map((x) => [x.date, x.url])).toEqual([
      ["2026-11-02", "https://kokkai.ndl.go.jp/txt/B/3"],
      ["2026-10-30", "https://kokkai.ndl.go.jp/txt/A/1"],
    ]);
    expect(r.stats.counts.note).toBe("読みが同じで氏名の表記が違う発言（1件）は数えていない");
    expect(r.stats.counts.locator).toBe("発言者の読み「かくう いちろう」、2026-02-08以降");
    expect(r.stats).toMatchObject({
      period: { from: "2026-02-08", to: "2026-12-07" },
      checkedOn: "2026-12-07",
    });
    expect(r.source).toEqual({
      id: "src-ndl-speech-m1",
      url: "https://kokkai.ndl.go.jp/",
      title: "国会会議録検索システム（発言者「架空 一郎」、2026-02-08以降の会議録で検索）",
      publisher: "国立国会図書館",
      retrievedAt: "2026-12-07",
      licenseId: "pdl-1.0",
    });
  });
});

describe("「議員として」に数えた「役（…君）」の書き方", () => {
  it("役の部分ごとに数える（議事進行の役・ふつうの書き方は数えない）。夜間の PR の本文には役と件数だけを出す", () => {
    const records = parseSpeechPage(
      {
        numberOfRecords: 8,
        speechRecord: [
          rec({ issueID: "A", speech: "○架空団長（架空一郎君）　ただいまから…" }),
          rec({ issueID: "B", speech: "○架空団長（架空一郎君）　次に…" }),
          rec({ issueID: "C", speech: "○年長者（架空一郎君）　ただいまから…" }),
          rec({ issueID: "D", speech: "○委員長（架空一郎君）　ただいまから…" }),
          rec({ issueID: "E", speech: "○架空一郎君　質問します。" }),
          // 議事を進める役ではないと分かっているもの、役の部分に議員の氏名が入るものは数えない
          rec({ issueID: "F", speech: "○衆議院議員（架空一郎君）　お答えします。" }),
          rec({ issueID: "G", speech: "○委員以外の議員（架空一郎君）　質問します。" }),
          rec({ issueID: "H", speech: "○架空一郎（かくういちろう君）　…" }),
        ],
      },
      "x",
    ).records;
    const r = buildSpeechStats({
      person: M1,
      membership: membership("m1"),
      records,
      until: "2026-12-07",
    });
    expect(r.roleLabels).toEqual({ 架空団長: 2, 年長者: 1 });
    expect(roleLabelNote(r.roleLabels)).toBe(
      "国会での発言件数：今回数え直した議員の「議員として」に数えた発言に、冒頭が「役（…君）」の書き方のものがある（架空団長 2件、年長者 1件）。議事を進める役なら、ndl-speech.ts の PRESIDING に足す",
    );
    expect(roleLabelNote({})).toBeNull();
  });
});

describe("0件で、読みが同じで氏名の表記が違う発言だけがあるとき", () => {
  it("本人の発言を除いたのかもしれないので、件数をデータなしにする", () => {
    const records = parseSpeechPage(
      {
        numberOfRecords: 2,
        speechRecord: [rec({ speaker: "架空壱郎" }), rec({ issueID: "Y", speaker: "架空壱郎" })],
      },
      "x",
    ).records;
    const r = buildSpeechStats({
      person: M1,
      membership: membership("m1"),
      records,
      until: "2026-12-07",
    });
    expect(r.stats.counts).toEqual({
      value: null,
      sourceId: "src-ndl-speech-m1",
      note: "読みが同じで氏名の表記が違う発言（2件）があり、本人のものか確かめるまで数えていない",
    });
    expect(r.nameMismatches).toBe(2);
  });
});

// ---- 取得の手順（偽の API で確かめる） ----
type Page = {
  numberOfRecords: number;
  nextRecordPosition?: number | null;
  speechRecord: unknown[];
};
function fakeFetcher(answer: (speaker: string, start: number) => Page | Error) {
  const calls: string[] = [];
  const fetcher = new PoliteFetcher({
    hostIntervalsMs: { "kokkai.ndl.go.jp": 5000 },
    sleepImpl: async () => {},
    retries: 0,
    fetchImpl: (async (input: string | URL | Request) => {
      const u = new URL(String(input));
      const speaker = u.searchParams.get("speaker") ?? "";
      calls.push(speaker);
      const a = answer(speaker, Number(u.searchParams.get("startRecord") ?? "1"));
      // Error のメッセージが数字なら、その HTTP の状態で失敗させる（ほかは 404）
      if (a instanceof Error) return new Response("x", { status: Number(a.message) || 404 });
      return new Response(JSON.stringify(a), { status: 200 });
    }) as typeof fetch,
  });
  return { fetcher, calls };
}
const one = (o: Record<string, unknown> = {}): Page => ({
  numberOfRecords: 1,
  nextRecordPosition: null,
  speechRecord: [rec(o)],
});
const stats = (personId: string, checkedOn: string, total: number): SpeechStats => ({
  personId,
  chamberId: "kokkai-shugiin",
  period: { from: "2026-02-08", to: checkedOn },
  counts: {
    value: { total, asMember: total, asGovernment: 0, presiding: 0, meetings: total > 0 ? 1 : 0 },
    sourceId: `src-ndl-speech-${personId}`,
  },
  recent: [],
  checkedOn,
});
const src = (personId: string) => ({
  id: `src-ndl-speech-${personId}`,
  url: "https://kokkai.ndl.go.jp/",
  title: "x",
  publisher: "国立国会図書館",
  retrievedAt: "2026-12-01",
  licenseId: "pdl-1.0" as const,
});

describe("発言件数の取得の手順：「役（…君）」の書き方の1行", () => {
  it("今回数え直した議員の分を合わせて、件数の多い順に出す", async () => {
    const people = [M1, person("m2", "見本 花子", "みほん はなこ")];
    const { fetcher } = fakeFetcher((speaker) =>
      speaker === "かくういちろう"
        ? {
            numberOfRecords: 2,
            nextRecordPosition: null,
            speechRecord: [
              rec({ issueID: "A", speech: "○架空団長（架空一郎君）　…" }),
              rec({ issueID: "B", speech: "○年長者（架空一郎君）　…" }),
            ],
          }
        : one({
            speaker: "見本花子",
            speakerYomi: "みほんはなこ",
            speech: "○架空団長（見本花子君）　…",
          }),
    );
    const r = await buildSpeechStatsFromApi(fetcher, {
      people,
      memberships: people.map((p) => membership(p.id)),
      prev: { speechStats: [], sources: [] },
      today: "2026-12-07",
    });
    expect(r.refreshed).toBe(2);
    expect(r.roleNote).toContain("（架空団長 2件、年長者 1件）");
  });
});

describe("発言件数の取得の手順", () => {
  it("7日たった議員とまだ数えていない議員だけを数え、ほかは前回の記録を使う。取得に失敗した議員は前回のまま", async () => {
    const people = [
      M1,
      person("m2", "見本 花子", "みほん はなこ"),
      person("m3", "仮置 次郎", "かりおき じろう"),
    ];
    const { fetcher, calls } = fakeFetcher((speaker) =>
      speaker === "かくういちろう" ? one() : speaker === "かりおきじろう" ? new Error("x") : one(),
    );
    const r = await buildSpeechStatsFromApi(fetcher, {
      people,
      memberships: people.map((p) => membership(p.id)),
      prev: {
        speechStats: [
          stats("m1", "2026-11-30", 5),
          stats("m2", "2026-12-05", 2),
          stats("m3", "2026-11-01", 9),
        ],
        sources: [src("m1"), src("m2"), src("m3")],
      },
      today: "2026-12-07",
    });
    // m3（いちばん古い）と m1 を数える。m2 は7日たっていない
    expect([...calls].sort()).toEqual(["かくういちろう", "かりおきじろう"]);
    expect(r.speechStats.map((s) => [s.personId, s.counts.value?.total, s.checkedOn])).toEqual([
      ["m1", 1, "2026-12-07"],
      ["m2", 2, "2026-12-05"],
      ["m3", 9, "2026-11-01"],
    ]);
    expect(r.warnings).toEqual([
      expect.stringContaining("仮置 次郎（m3）：数えられなかったので前回の記録のまま"),
    ]);
  });

  it("件数も出典も前回と同じなら、件数の記録は前回のままで数え直した日だけ進める", async () => {
    const { fetcher } = fakeFetcher(() => ({ numberOfRecords: 0, speechRecord: [] }));
    const realSrc = {
      ...src("m1"),
      title: "国会会議録検索システム（発言者「架空 一郎」、2026-02-08以降の会議録で検索）",
      retrievedAt: "2026-11-30",
    };
    const prev = {
      ...stats("m1", "2026-11-30", 0),
      counts: {
        value: { total: 0, asMember: 0, asGovernment: 0, presiding: 0, meetings: 0 },
        sourceId: "src-ndl-speech-m1",
        locator: "発言者の読み「かくう いちろう」、2026-02-08以降",
      },
    };
    const r = await buildSpeechStatsFromApi(fetcher, {
      people: [M1],
      memberships: [membership("m1")],
      prev: { speechStats: [prev], sources: [realSrc] },
      today: "2026-12-07",
    });
    expect(r.speechStats[0]).toEqual({ ...prev, checkedOn: "2026-12-07" });
    expect(r.sources[0]).toEqual(realSrc);

    // 出典の書き方が前と違う（API の URL だった）ときは、件数が同じでも新しい記録に置き換える
    const old = { ...realSrc, url: "https://kokkai.ndl.go.jp/api/speech?speaker=x" };
    const r2 = await buildSpeechStatsFromApi(
      fakeFetcher(() => ({ numberOfRecords: 0, speechRecord: [] })).fetcher,
      {
        people: [M1],
        memberships: [membership("m1")],
        prev: { speechStats: [prev], sources: [old] },
        today: "2026-12-07",
      },
    );
    expect(r2.sources[0]).toEqual({ ...realSrc, retrievedAt: "2026-12-07" });
    expect(r2.speechStats[0]?.period.to).toBe("2026-12-07");
  });

  it("0件のときは氏名でも検索し、会議録の読みが違えば件数をデータなしにする", async () => {
    const { fetcher, calls } = fakeFetcher((speaker) =>
      speaker === "架空一郎"
        ? one({ speakerYomi: "かくういちろお" })
        : { numberOfRecords: 0, speechRecord: [] },
    );
    const r = await buildSpeechStatsFromApi(fetcher, {
      people: [M1],
      memberships: [membership("m1")],
      prev: { speechStats: [], sources: [] },
      today: "2026-12-07",
    });
    expect(calls).toEqual(["かくういちろう", "架空一郎"]);
    expect(r.speechStats[0]?.counts).toEqual({
      value: null,
      sourceId: "src-ndl-speech-m1",
      note: "会議録の読み「かくういちろお」が、衆議院のサイトのふりがなと違うため、確かめるまで数えていない",
    });
  });

  it("会議録での読みを登録した議員は、その読みでも検索し、読みと氏名が登録と同じ発言も数える。登録した読みでまだ数えていなければ、7日たっていなくても数え直す", async () => {
    const alias = { yomi: "かくういちろお", name: "架空一郎", checkedAt: "2026-12-08" };
    const { fetcher, calls } = fakeFetcher((speaker) =>
      speaker === "かくういちろお"
        ? {
            numberOfRecords: 2,
            nextRecordPosition: null,
            speechRecord: [
              rec({ issueID: "A", speakerYomi: "かくういちろお" }),
              // 読みは同じで氏名の表記が違う発言は数えない
              rec({ issueID: "B", speakerYomi: "かくういちろお", speaker: "架空壱郎" }),
            ],
          }
        : { numberOfRecords: 0, speechRecord: [] },
    );
    const r = await buildSpeechStatsFromApi(fetcher, {
      people: [M1],
      memberships: [membership("m1")],
      // 前回は「データなし」で、2日前に数えたばかり
      prev: {
        speechStats: [
          {
            ...stats("m1", "2026-12-05", 0),
            counts: { value: null, sourceId: "src-ndl-speech-m1" },
          },
        ],
        sources: [src("m1")],
      },
      today: "2026-12-07",
      aliases: new Map([["m1", alias]]),
    });
    expect(calls).toEqual(["かくういちろう", "かくういちろお"]);
    expect(r.speechStats[0]?.counts.value?.total).toBe(1);
    expect(r.speechStats[0]?.counts.locator).toBe(
      "発言者の読み「かくう いちろう」と会議録での読み「かくういちろお」、2026-02-08以降",
    );
    expect(r.speechStats[0]?.counts.note).toBe(
      "会議録での読みの書き方が衆議院のサイトのふりがなと違うため、会議録での読み「かくういちろお」の発言も、運営者が会議録で本人のものと確かめて（2026-12-08）数えている。読みが同じで氏名の表記が違う発言（1件）は数えていない",
    );
    expect(r.sources[0]?.title).toBe(
      "国会会議録検索システム（発言者「架空 一郎」・会議録での読み「かくういちろお」、2026-02-08以降の会議録で検索）",
    );

    // 登録した読みで数えたあとは、7日たつまで数え直さない
    const again = fakeFetcher(() => ({ numberOfRecords: 0, speechRecord: [] }));
    await buildSpeechStatsFromApi(again.fetcher, {
      people: [M1],
      memberships: [membership("m1")],
      prev: { speechStats: r.speechStats, sources: r.sources },
      today: "2026-12-08",
      aliases: new Map([["m1", alias]]),
    });
    expect(again.calls).toEqual([]);
  });

  it("会議録での読みの登録は、氏名がデータと違う・人がいない・ふりがなと同じなら止める", () => {
    const entry = (o: Record<string, unknown>) =>
      ({
        personId: "m1",
        name: "架空 一郎",
        speakerYomi: "かくういちろお",
        evidence: [],
        checkedAt: "2026-12-08",
        ...o,
      }) as Parameters<typeof speakerAliases>[0][number];
    const ok = speakerAliases([entry({})], [M1]);
    expect(ok.problems).toEqual([]);
    expect(ok.aliases.get("m1")).toEqual({
      yomi: "かくういちろお",
      name: "架空 一郎",
      checkedAt: "2026-12-08",
    });
    expect(
      speakerAliases(
        [
          entry({ name: "架空 二郎" }),
          entry({ personId: "m9" }),
          entry({ speakerYomi: "かくういちろう" }),
        ],
        [M1],
      ).problems,
    ).toEqual([
      expect.stringContaining("氏名「架空 二郎」がデータの氏名「架空 一郎」と違う"),
      expect.stringContaining("人 m9 がいない"),
      expect.stringContaining("ふりがなと同じ"),
    ]);
  });

  it("API の件数と集めた件数が合わなければ1回取り直し、それでも合わなければ前回のまま", async () => {
    const { fetcher, calls } = fakeFetcher(() => ({
      numberOfRecords: 2,
      nextRecordPosition: null,
      speechRecord: [rec({})],
    }));
    const r = await buildSpeechStatsFromApi(fetcher, {
      people: [M1],
      memberships: [membership("m1")],
      prev: { speechStats: [stats("m1", "2026-11-01", 3)], sources: [src("m1")] },
      today: "2026-12-07",
    });
    expect(calls).toHaveLength(2);
    expect(r.speechStats[0]?.counts.value?.total).toBe(3);
    expect(r.warnings[0]).toContain("API の件数 2件と合わない");
  });

  it("上限のため次の日以降に回した議員は前回の記録を使うが、任期が変わっていれば使わない", async () => {
    const people = Array.from({ length: MAX_MEMBERS_PER_RUN + 2 }, (_, i) =>
      person(`m${i + 1}`, `架空 ${i + 1}`, "かくう"),
    );
    const { fetcher } = fakeFetcher(() => ({ numberOfRecords: 0, speechRecord: [] }));
    const last = people.length;
    // 最後の2人は、前回の記録が新しい（古い順に数えるので、上限で後回しになる）。片方は任期が変わった
    const prevOf = (i: number, from: string): SpeechStats => ({
      ...stats(`m${i}`, "2026-11-20", 4),
      period: { from, to: "2026-11-20" },
    });
    const r = await buildSpeechStatsFromApi(fetcher, {
      people,
      memberships: people.map((p) => membership(p.id)),
      prev: {
        speechStats: [prevOf(last - 1, "2026-02-08"), prevOf(last, "2024-10-27")],
        sources: [src(`m${last - 1}`), src(`m${last}`)],
      },
      today: "2026-12-07",
    });
    expect(r.deferred).toBe(2);
    expect(r.speechStats.find((s) => s.personId === `m${last - 1}`)?.counts.value?.total).toBe(4);
    expect(r.speechStats.find((s) => s.personId === `m${last}`)).toBeUndefined();
  });

  it("1回に数える人数には上限があり、残りは次の日以降に回す。ほかで問題があるときは取得しない", async () => {
    const people = Array.from({ length: MAX_MEMBERS_PER_RUN + 5 }, (_, i) =>
      person(`m${i + 1}`, `架空 ${i + 1}`, "かくう"),
    );
    const { fetcher, calls } = fakeFetcher(() => ({ numberOfRecords: 0, speechRecord: [] }));
    const ctx = {
      people,
      memberships: people.map((p) => membership(p.id)),
      prev: { speechStats: [], sources: [] },
      today: "2026-12-07",
    };
    const r = await buildSpeechStatsFromApi(fetcher, ctx);
    expect(r.refreshed).toBe(MAX_MEMBERS_PER_RUN);
    expect(r.deferred).toBe(5);
    const before = calls.length;
    const skipped = await buildSpeechStatsFromApi(fetcher, { ...ctx, skip: true });
    expect(calls.length).toBe(before);
    expect(skipped.speechStats).toEqual([]);
  });
  it("取得の失敗（API が止まっている）が続いたら、その晩の残りは取りにいかず前回の記録を使う", async () => {
    const people = [
      M1,
      person("m2", "見本 花子", "みほん はなこ"),
      person("m3", "仮置 次郎", "かりおき じろう"),
    ];
    const { fetcher, calls } = fakeFetcher(() => new Error("503"));
    // 503 は API 全体の障害として数える
    const r = await buildSpeechStatsFromApi(fetcher, {
      people,
      memberships: people.map((p) => membership(p.id)),
      prev: { speechStats: [stats("m3", "2026-11-01", 9)], sources: [src("m3")] },
      today: "2026-12-07",
    });
    expect(calls).toHaveLength(2); // 2人続けて失敗したところで止める
    expect(r.speechStats.map((s) => [s.personId, s.counts.value?.total])).toEqual([["m3", 9]]);
    expect(r.deferred).toBe(1);
    expect(r.warnings[0]).toBe(
      "国会会議録の API の取得に 2人続けて失敗したので、残りの 1人は取りにいかず、前回の記録のまま（次の日以降に数え直す）",
    );
  });

  it("議員だけの事情（件数が合わない）の失敗では止めない", async () => {
    const people = [
      M1,
      person("m2", "見本 花子", "みほん はなこ"),
      person("m3", "仮置 次郎", "かりおき じろう"),
    ];
    const { fetcher, calls } = fakeFetcher(() => ({ numberOfRecords: 2, speechRecord: [rec({})] }));
    const r = await buildSpeechStatsFromApi(fetcher, {
      people,
      memberships: people.map((p) => membership(p.id)),
      prev: { speechStats: [], sources: [] },
      today: "2026-12-07",
    });
    expect(calls).toHaveLength(6); // 3人とも、取り直しを含めて2回ずつ
    expect(r.deferred).toBe(0);
  });

  it("1回の実行の時間の上限を超えたら、残りは次の日以降に回す", async () => {
    // 偽の応答（架空一郎の発言1件）と読み・氏名が合う議員にする（0件だと氏名でも検索して、取得が増える）
    const people = ["m1", "m2", "m3"].map((id) => person(id, "架空 一郎", "かくう いちろう"));
    let t = 0;
    const { fetcher, calls } = fakeFetcher(() => {
      t += RUN_BUDGET.ms / 2; // 1回の取得で上限の半分の時間がかかる
      return { numberOfRecords: 1, speechRecord: [rec({})] };
    });
    const r = await buildSpeechStatsFromApi(fetcher, {
      people,
      memberships: people.map((p) => membership(p.id)),
      prev: { speechStats: [], sources: [] },
      today: "2026-12-07",
      now: () => t,
    });
    expect(calls).toHaveLength(2);
    expect(r.refreshed).toBe(2);
    expect(r.deferred).toBe(1);
    expect(r.warnings[0]).toContain("25分を超えたので、残りの 1人は取りにいかず");
  });
  it("400番台や発言1件の項目の欠けは、その議員だけの事情とみて、続いても止めない", async () => {
    const people = ["m1", "m2", "m3", "m4"].map((id) => person(id, "架空 一郎", "かくう いちろう"));
    let n = 0;
    const { fetcher, calls } = fakeFetcher(() => {
      n++;
      if (n === 1) return new Error("404");
      if (n === 2) return { numberOfRecords: 1, speechRecord: [rec({ nameOfMeeting: null })] };
      return one();
    });
    const r = await buildSpeechStatsFromApi(fetcher, {
      people,
      memberships: people.map((p) => membership(p.id)),
      prev: { speechStats: [], sources: [] },
      today: "2026-12-07",
    });
    expect(calls).toHaveLength(4);
    expect(r.refreshed).toBe(2);
    expect(r.deferred).toBe(0);
    expect(r.warnings).toHaveLength(2);
  });

  it("応答がない・429・500番台・JSON として読めない応答は、API 全体の障害として数える", async () => {
    const people = ["m1", "m2", "m3"].map((id) => person(id, "架空 一郎", "かくう いちろう"));
    const fails: (() => Response)[] = [
      () => {
        throw new TypeError("fetch failed"); // 応答がない（通信の失敗）
      },
      () => new Response("x", { status: 429 }),
      () => new Response("x", { status: 500 }),
      () => new Response("<html>メンテナンス中</html>", { status: 200 }),
    ];
    for (const fail of fails) {
      let calls = 0;
      const fetcher = new PoliteFetcher({
        hostIntervalsMs: { "kokkai.ndl.go.jp": 5000 },
        sleepImpl: async () => {},
        retries: 0,
        fetchImpl: (async () => {
          calls++;
          return fail();
        }) as typeof fetch,
      });
      const r = await buildSpeechStatsFromApi(fetcher, {
        people,
        memberships: people.map((p) => membership(p.id)),
        prev: { speechStats: [], sources: [] },
        today: "2026-12-07",
      });
      expect(calls).toBe(2);
      expect(r.deferred).toBe(1);
    }
  });

  it("まだ1人も数え直せていないうちの失敗が続くときは、種類によらず止める（断られている・API が変わったなど）", async () => {
    const people = Array.from({ length: 8 }, (_, i) =>
      person(`m${i + 1}`, "架空 一郎", "かくう いちろう"),
    );
    const ctx = {
      people,
      memberships: people.map((p) => membership(p.id)),
      prev: { speechStats: [], sources: [] },
      today: "2026-12-07",
    };
    const { fetcher, calls } = fakeFetcher(() => new Error("403"));
    const r = await buildSpeechStatsFromApi(fetcher, ctx);
    expect(calls).toHaveLength(MAX_FAILURES_BEFORE_FIRST_SUCCESS);
    expect(r.deferred).toBe(8 - MAX_FAILURES_BEFORE_FIRST_SUCCESS);
    expect(r.warnings[0]).toBe(
      `その晩まだ1人も数え直せていないうちに、国会会議録の API の取得に ${MAX_FAILURES_BEFORE_FIRST_SUCCESS}人続けて失敗した（断られているか、API が変わったおそれ）ので、残りの 3人は取りにいかず、前回の記録のまま（次の日以降に数え直す）`,
    );

    // 1人でも数え直せた晩は、その議員だけの事情とみて止めない
    let n = 0;
    const later = fakeFetcher(() => (++n === 1 ? one() : new Error("403")));
    const r2 = await buildSpeechStatsFromApi(later.fetcher, ctx);
    expect(later.calls).toHaveLength(8);
    expect(r2.refreshed).toBe(1);
    expect(r2.deferred).toBe(0);
  });
});
