import type { CuratedCabinetPosts, CuratedCabinetTurnover, Person } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import { buildCabinetHistory, writtenNames } from "../src/normalize/cabinet-history.ts";
import type { CabinetRow, CabinetsFile } from "../src/sources/kantei-rekidai.ts";
import {
  type CabinetSpeechPostsFile,
  speechPostKind,
  speechPosts,
} from "../src/sources/ndl-cabinet-posts.ts";

const person = (id: string, name: string, kana: string, birth = "1960-01-01") =>
  ({
    id,
    name: { value: name, sourceId: "s" },
    nameKana: { value: kana, sourceId: "s" },
    birthDate: { value: birth, sourceId: "s" },
  }) as unknown as Person;
const cabinets = [
  { id: "cabinet-1-1", no: 1, name: "第1次架空内閣", startedOn: "2008-09-24" },
  { id: "cabinet-2-1", no: 2, name: "第2次架空内閣", startedOn: "2013-01-10" },
];
const row = (name: string, kana: string | null, more: Partial<CabinetRow> = {}): CabinetRow => ({
  cabinet: "cabinet-2-1",
  kind: "minister",
  titles: ["架空大臣"],
  name,
  kana,
  from: null,
  to: null,
  ...more,
});
const file = (rows: CabinetRow[]): CabinetsFile => ({
  publisher: "首相官邸",
  licenseId: "pdl-1.0",
  pages: [1, 2].map((no) => ({
    no,
    url: `https://example.com/${no}.html`,
    title: `第${no}代 架空 一郎`,
    retrievedAt: "2027-01-02",
    sha256: "0".repeat(64),
  })),
  cabinets,
  rows,
});
const held = (title: string) => ({
  url: `https://example.com/${title}`,
  title,
  publisher: "架空の広報",
  retrievedAt: "2027-01-02",
  licenseId: "other" as const,
});
const turnover: CuratedCabinetTurnover = {
  cabinetId: "cabinet-96-1",
  on: "2013-09-30",
  sources: { "vice-minister": held("fuku"), secretary: held("seimu") },
  reason: "テスト",
  checkedAt: "2027-01-02",
};
const build = (
  rows: CabinetRow[],
  people: Person[],
  curated: CuratedCabinetPosts[] = [],
  speech: CabinetSpeechPostsFile | null = null,
) => buildCabinetHistory({ file: file(rows), speech, curated, turnover, people });
const registration = (personId: string, name: string, more: Partial<CuratedCabinetPosts>) => ({
  personId,
  name,
  reason: "テスト",
  checkedAt: "2027-01-02",
  ...more,
});

describe("歴代内閣の名簿と議員の突き合わせ（決定事項90）", () => {
  const ichiro = person("m1", "架空 一郎", "かくう いちろう");

  it("字体をそろえた氏名とふりがなで結び、使ったページだけを出典にする", () => {
    const takahashi = person("m2", "高崎 二郎", "たかさき じろう");
    const out = build(
      [row("髙﨑 二郎", "たかさき じろう"), row("他人 三郎", null)],
      [ichiro, takahashi],
    );
    expect(out.history.posts.map((p) => p.personId)).toEqual(["m2"]);
    expect(out.sources.map((s) => s.id)).toEqual(["src-kantei-rekidai-002"]);
    expect(out.notes).toEqual([]);
  });

  it("名字・名前をひらがなで届け出ていた人も結ぶ", () => {
    expect([...writtenNames(ichiro)].sort()).toEqual(
      ["かくういちろう", "かくう一郎", "架空いちろう", "架空一郎"].sort(),
    );
    const out = build([row("かくう 一郎", "かくう いちろう")], [ichiro]);
    expect(out.history.posts).toHaveLength(1);
  });

  it("ふりがなが違えば結ばずに知らせ、登録があれば結ぶ", () => {
    const rows = [row("架空 一郎", "かくら いちろう")];
    const without = build(rows, [ichiro]);
    expect(without.history.posts).toEqual([]);
    expect(without.notes[0]).toContain("ふりがなが違う");
    const reg = [registration("m1", "架空 一郎", { rosterKana: "かくら いちろう" })];
    expect(build(rows, [ichiro], reg).history.posts).toHaveLength(1);
  });

  it("同じ氏名の人が2人いれば結ばずに知らせ、別の人と登録すれば、もう1人に結ぶ", () => {
    const other = person("m9", "架空 一郎", "かくう いちろう");
    const rows = [row("架空 一郎", "かくう いちろう")];
    const without = build(rows, [ichiro, other]);
    expect(without.history.posts).toEqual([]);
    expect(without.notes[0]).toContain("2人いて決められない");
    const reg = [registration("m9", "架空 一郎", { namesake: true })];
    expect(build(rows, [ichiro, other], reg).history.posts.map((p) => p.personId)).toEqual(["m1"]);
  });

  it("役職に就いた年に25歳にならない人（昔の同じ氏名の人）には結ばない", () => {
    const young = person("m1", "架空 一郎", "かくう いちろう", "1990-04-01");
    const rows = [row("架空 一郎", null, { cabinet: "cabinet-1-1" })];
    expect(build(rows, [young]).history.posts).toEqual([]);
  });

  it("途中で就いた日（年月だけでもよい）の登録は、その出典とともに入れる", () => {
    const reg = [
      registration("m1", "架空 一郎", {
        starts: [
          {
            cabinetId: "cabinet-2-1",
            title: "架空大臣",
            from: "2013-06",
            source: {
              url: "https://kokkai.ndl.go.jp/txt/100000000X00120130601/1",
              title: "国会会議録",
              publisher: "国立国会図書館",
              retrievedAt: "2027-01-02",
              licenseId: "pdl-1.0",
            },
          },
        ],
      }),
    ];
    const out = build([row("架空 一郎", null)], [ichiro], reg);
    expect(out.history.posts[0]).toMatchObject({
      from: "2013-06",
      fromSourceId: "src-ndl-post-100000000x00120130601-1",
      sourceId: "src-kantei-rekidai-002",
    });
    expect(out.sources.map((s) => s.id)).toContain("src-ndl-post-100000000x00120130601-1");
  });

  it("登録の氏名が違えば使わずに知らせる", () => {
    const out = build(
      [row("架空 一郎", "かくら いちろう")],
      [ichiro],
      [registration("m1", "別人 一郎", { rosterKana: "かくら いちろう" })],
    );
    expect(out.history.posts).toEqual([]);
    expect(out.notes[0]).toContain("氏名「別人 一郎」");
  });

  it("いまの内閣の顔ぶれと違えば、名簿を取り直すよう知らせる", () => {
    const args = {
      file: file([row("架空 一郎", null)]),
      speech: null,
      curated: [],
      turnover,
      people: [ichiro],
    };
    const same = buildCabinetHistory({
      ...args,
      cabinetRoles: [{ personId: "m1", title: "架空大臣" }],
    });
    expect(same.notes).toEqual([]);
    const other = buildCabinetHistory({
      ...args,
      cabinetRoles: [{ personId: "m2", title: "架空大臣" }],
    });
    expect(other.notes[0]).toContain("経歴にない人 m2");
  });
});

describe("国会会議録の肩書きから作る役職", () => {
  const url = (n: number) => `https://kokkai.ndl.go.jp/txt/10000000${n}X00120081001/1`;

  it("肩書きの種類を分ける", () => {
    expect(speechPostKind("架空副大臣")).toBe("vice-minister");
    expect(speechPostKind("架空政務次官")).toBe("vice-minister");
    expect(speechPostKind("架空大臣政務官")).toBe("secretary");
    expect(speechPostKind("内閣総理大臣補佐官")).toBe("aide");
    expect(speechPostKind("参考人")).toBeNull();
  });

  it("内閣ごと・肩書きごとに、最初と最後の日をまとめる", () => {
    const out = speechPosts(
      [
        { title: "架空副大臣", date: "2013-02-01", url: url(3) },
        { title: "架空副大臣", date: "2008-10-05", url: url(2) },
        { title: "架空副大臣", date: "2008-10-01", url: url(1) },
        { title: "参考人", date: "2008-10-01", url: url(4) },
        { title: "架空副大臣", date: "2000-01-01", url: url(5) },
      ],
      cabinets,
    );
    expect(out.map((p) => [p.cabinetId, p.firstOn, p.lastOn, p.url])).toEqual([
      ["cabinet-1-1", "2008-10-01", "2008-10-05", url(1)],
      ["cabinet-2-1", "2013-02-01", "2013-02-01", url(3)],
    ]);
  });

  it("「兼」で書かれた肩書きは、「・」の書き方とそろえる", () => {
    const out = speechPosts(
      [
        { title: "甲副大臣兼乙副大臣", date: "2013-02-01", url: url(1) },
        { title: "甲副大臣・乙副大臣", date: "2013-02-02", url: url(2) },
      ],
      cabinets,
    );
    expect(out.map((p) => [p.title, p.firstOn, p.lastOn])).toEqual([
      ["甲副大臣・乙副大臣", "2013-02-01", "2013-02-02"],
    ]);
  });

  it("前の内閣の肩書きのまま、新しい内閣の初めの2週間だけ発言した人は、続けたとみなさない", () => {
    const at = (...dates: string[]) =>
      speechPosts(
        dates.map((date, i) => ({ title: "架空副大臣", date, url: url(i) })),
        cabinets,
      ).map((p) => p.cabinetId);
    expect(at("2012-12-01", "2013-01-20")).toEqual(["cabinet-1-1"]);
    expect(at("2012-12-01", "2013-01-20", "2013-03-01")).toEqual(["cabinet-1-1", "cabinet-2-1"]);
    // 新しく就いた人の、初めの発言は残す
    expect(at("2013-01-20")).toEqual(["cabinet-2-1"]);
  });

  it("名簿の役職と一緒に並べ、まだ調べていない人を知らせる", () => {
    const post = {
      personId: "m1",
      name: "架空 一郎",
      cabinetId: "cabinet-1-1",
      kind: "vice-minister" as const,
      title: "架空副大臣",
      firstOn: "2008-10-01",
      lastOn: "2008-10-05",
      url: url(1),
    };
    const out = build(
      [row("架空 一郎", null)],
      [person("m1", "架空 一郎", "かくう いちろう"), person("m2", "見本 花子", "みほん はなこ")],
      [],
      {
        publisher: "国立国会図書館",
        licenseId: "pdl-1.0",
        from: "1947-05-20",
        until: "2013-09-29",
        searched: { m1: "2027-01-02" },
        posts: [post, { ...post, personId: "m77" }],
      },
    );
    expect(out.history.posts.map((p) => [p.basis, p.from])).toEqual([
      ["speech", "2008-10-01"],
      ["roster", null],
    ]);
    expect(out.history.cabinets.map((c) => c.id)).toEqual(["cabinet-1-1", "cabinet-2-1"]);
    expect(out.notes.join()).toContain("まだ調べていない人が1人いる（m2）");
    expect(out.sources.map((s) => s.title)).toContain(
      "国会会議録の発言者の肩書き（2008年10月1日の会議の発言）",
    );
  });

  it("会議録の役職も、同じ氏名の別の人の登録と、25歳に満たない年の点検を通す", () => {
    const speech: CabinetSpeechPostsFile = {
      publisher: "国立国会図書館",
      licenseId: "pdl-1.0",
      from: "1947-05-20",
      until: "2013-09-29",
      searched: { m1: "2027-01-02" },
      posts: [
        {
          personId: "m1",
          name: "架空 一郎",
          cabinetId: "cabinet-1-1",
          kind: "vice-minister",
          title: "架空副大臣",
          firstOn: "2008-10-01",
          lastOn: "2008-10-05",
          url: url(1),
        },
      ],
    };
    const posts = (birth: string, curated: CuratedCabinetPosts[] = []) =>
      build([], [person("m1", "架空 一郎", "かくう いちろう", birth)], curated, speech).history
        .posts;
    expect(posts("1960-01-01")).toHaveLength(1);
    expect(posts("1990-04-01")).toEqual([]);
    expect(posts("1960-01-01", [registration("m1", "架空 一郎", { namesake: true })])).toEqual([]);
  });

  it("名簿が入れ替えのあとの顔ぶれだけの内閣は、替わった日と、替わる前の役職を補う", () => {
    const people = ["m1", "m2", "m3", "m4"].map((id, i) =>
      person(id, `架空 ${"一二三四"[i]}郎`, `かくう ${["いち", "じ", "さぶ", "し"][i]}ろう`),
    );
    const later = (name: string, more: Partial<CabinetRow>) =>
      row(name, null, { cabinet: "cabinet-96-1", kind: "vice-minister", ...more });
    const spoke = (personId: string, title: string) => ({
      personId,
      name: "架空",
      cabinetId: "cabinet-96-1",
      kind: "vice-minister" as const,
      title,
      firstOn: "2013-02-01",
      lastOn: "2013-06-01",
      url: `https://kokkai.ndl.go.jp/txt/${personId}/1`,
    });
    const out = buildCabinetHistory({
      file: {
        ...file([
          later("架空 一郎", { titles: ["甲副大臣", "内閣府副大臣"] }),
          later("架空 二郎", { titles: ["乙副大臣"] }),
          later("架空 三郎", { titles: ["丙大臣政務官"], kind: "secretary" }),
          later("架空 四郎", { titles: ["丁大臣"], kind: "minister" }),
        ]),
        cabinets: [{ id: "cabinet-96-1", no: 1, name: "架空内閣", startedOn: "2012-12-26" }],
      },
      speech: {
        publisher: "国立国会図書館",
        licenseId: "pdl-1.0",
        from: "1947-05-20",
        until: "2013-09-29",
        searched: Object.fromEntries(people.map((p) => [p.id, "2027-01-02"])),
        posts: [spoke("m1", "内閣府副大臣・甲副大臣"), spoke("m3", "乙副大臣")],
      },
      curated: [],
      turnover,
      people,
    });
    expect(
      out.history.posts.map((p) => [p.personId, p.titles[0], p.basis, p.from, p.fromSourceId]),
    ).toEqual([
      // 替わる前から続けている人は、内閣の始まりから
      ["m1", "甲副大臣", "roster", null, undefined],
      ["m2", "乙副大臣", "roster", "2013-09-30", "src-cabinet-example-com-fuku"],
      ["m3", "乙副大臣", "speech", "2013-02-01", undefined],
      ["m3", "丙大臣政務官", "roster", "2013-09-30", "src-cabinet-example-com-seimu"],
      ["m4", "丁大臣", "roster", null, undefined],
    ]);
  });
});
