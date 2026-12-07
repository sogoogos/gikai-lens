import type { Membership, Person } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { buildSpeechStats } from "../src/normalize/speech-stats.ts";
import { parseSpeechPage, speechQueryUrl, stanceOf } from "../src/sources/ndl-speech.ts";

// 国会会議録の API の応答と同じ形の架空の発言（人名・会議は架空）
const rec = (o: Record<string, unknown>) => ({
  speechID: "X_001",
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
  speechURL: "https://kokkai.ndl.go.jp/txt/X/1",
  ...o,
});

describe("国会会議録の API", () => {
  it("読みの空白を除いて、期間と100件ずつの条件で URL を作る", () => {
    const u = new URL(
      speechQueryUrl({
        speakerKana: "かくう いちろう",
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

  it("発言を読み、本文は持たずに冒頭の書き方だけを残す", () => {
    const p = parseSpeechPage(
      { numberOfRecords: 1, nextRecordPosition: null, speechRecord: [rec({})] },
      "x",
    );
    expect(p.records[0]).toMatchObject({ label: "架空委員", speakerYomi: "かくういちろう" });
    expect(JSON.stringify(p.records[0])).not.toContain("おはようございます");
    expect(() => parseSpeechPage({ message: "error" }, "x")).toThrow("読めません");
  });

  it("立場：委員長・議長などの議事進行、政府の立場、議員として", () => {
    expect(stanceOf({ label: "架空委員長", speakerPosition: null })).toBe("presiding");
    expect(stanceOf({ label: "架空委員長代理", speakerPosition: null })).toBe("presiding");
    expect(stanceOf({ label: "議長（架空一郎君）", speakerPosition: null })).toBe("presiding");
    expect(stanceOf({ label: "甲委員長（架空一郎君）", speakerPosition: null })).toBe("presiding");
    expect(stanceOf({ label: "架空国務大臣", speakerPosition: "甲大臣" })).toBe("government");
    expect(stanceOf({ label: "架空副大臣", speakerPosition: null })).toBe("government");
    expect(stanceOf({ label: "架空委員", speakerPosition: null })).toBe("member");
    expect(stanceOf({ label: "架空一郎君", speakerPosition: null })).toBe("member");
    expect(stanceOf({ label: "架空議員", speakerPosition: null })).toBe("member");
  });
});

const person: Person = {
  id: "m1",
  slug: "m1",
  name: { value: "架空 一郎", sourceId: "src-x" },
  nameKana: { value: "かくう いちろう", sourceId: "src-x" },
  birthDate: { value: null, sourceId: "src-x" },
  gender: { value: null, sourceId: "src-x" },
  career: [],
  hereditary: { value: null, sourceId: "src-x" },
  exBureaucrat: { value: null, sourceId: "src-x" },
  photo: null,
  selfReportedTags: [],
};
const membership: Membership = {
  id: "ms-m1-shugiin",
  personId: "m1",
  chamberId: "kokkai-shugiin",
  electionId: null,
  from: "2026-02-08",
  to: null,
  districtId: { value: null, sourceId: "src-x" },
  electedVia: { value: null, sourceId: "src-x" },
  timesElected: { value: 1, sourceId: "src-x" },
  affiliations: [],
};
const RAW = { path: "data/raw/x", sha256: "0".repeat(64) };

describe("議員ごとの発言件数", () => {
  it("読みと氏名が同じ発言だけを、立場ごと・会議ごとに数え、最近の会議を新しい順に並べる", () => {
    const records = parseSpeechPage(
      {
        numberOfRecords: 7,
        speechRecord: [
          rec({
            issueID: "B",
            date: "2026-11-02",
            speechOrder: 3,
            speechURL: "https://kokkai.ndl.go.jp/txt/B/3",
          }),
          rec({ issueID: "B", date: "2026-11-02", speechOrder: 0, speech: "令和八年…" }),
          rec({
            issueID: "A",
            speech: "○架空委員長　これより会議を開きます。",
            speechURL: "https://kokkai.ndl.go.jp/txt/A/1",
          }),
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
      person,
      membership,
      records,
      firstPage: {
        url: "https://kokkai.ndl.go.jp/api/speech?speaker=x",
        raw: RAW,
        retrievedOn: "2026-12-07",
      },
      until: "2026-12-07",
    });
    expect(r.stats.counts.value).toEqual({
      total: 3,
      asMember: 1,
      asGovernment: 1,
      presiding: 1,
      meetings: 2,
    });
    expect(r.stats.recent.map((x) => [x.date, x.url])).toEqual([
      ["2026-11-02", "https://kokkai.ndl.go.jp/txt/B/3"],
      ["2026-10-30", "https://kokkai.ndl.go.jp/txt/X/1"],
    ]);
    expect(r.stats.period).toEqual({ from: "2026-02-08", to: "2026-12-07" });
    expect(r.nameMismatches).toBe(1);
    expect(r.source).toMatchObject({
      id: "src-ndl-speech-m1",
      publisher: "国立国会図書館",
      licenseId: "pdl-1.0",
      retrievedAt: "2026-12-07",
    });
  });
});
