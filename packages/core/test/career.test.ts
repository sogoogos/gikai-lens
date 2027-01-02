import type { CabinetHistory, CabinetPost, Dataset } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  cabinetItems,
  chargesOf,
  type ElectionDates,
  electionDates,
  electionItems,
  mergeCareer,
  officeNames,
} from "../src/career.ts";

const cabinets = [
  { id: "c1", name: "第1次架空内閣", startedOn: "2012-12-26" },
  { id: "c2", name: "第2次架空内閣", startedOn: "2014-12-24" },
  { id: "c3", name: "第2次架空改造内閣", startedOn: "2015-10-07" },
  { id: "c4", name: "第3次架空内閣", startedOn: "2017-11-01" },
];
const post = (
  cabinetId: string,
  titles: string[],
  more: Partial<CabinetPost> = {},
): CabinetPost => ({
  personId: "m1",
  cabinetId,
  kind: "minister",
  titles,
  from: null,
  to: null,
  basis: "roster",
  sourceId: `src-${cabinetId}`,
  ...more,
});
const items = (...posts: CabinetPost[]) =>
  cabinetItems({ cabinets, posts } satisfies CabinetHistory, "m1").map((x) => [
    x.when,
    x.text,
    x.sub,
  ]);

describe("内閣での役職（決定事項90）", () => {
  it("続く内閣で同じ役職なら1つにまとめ、始まりは最初の内閣の月にする", () => {
    expect(items(post("c1", ["架空大臣"]), post("c2", ["架空大臣"]))).toEqual([
      ["2012年12月", "架空大臣", "第1次架空内閣、第2次架空内閣"],
    ]);
    expect(
      items(post("c1", ["架空大臣"]), post("c2", ["架空大臣"]), post("c3", ["架空大臣"])),
    ).toEqual([["2012年12月", "架空大臣", "第1次架空内閣〜第2次架空改造内閣"]]);
  });

  it("間の内閣で外れていれば、分ける", () => {
    expect(items(post("c1", ["架空大臣"]), post("c3", ["架空大臣"]))).toHaveLength(2);
  });

  it("途中で退いたあと・途中から就いたときは、分ける", () => {
    expect(
      items(post("c1", ["架空大臣"], { to: "2013-05-01" }), post("c2", ["架空大臣"])),
    ).toHaveLength(2);
    expect(
      items(post("c1", ["架空大臣"]), post("c2", ["架空大臣"], { from: "2015-02-23" })),
    ).toEqual([
      ["2012年12月", "架空大臣", "第1次架空内閣"],
      ["2015年2月", "架空大臣", "第2次架空内閣"],
    ]);
  });

  it("一緒に就いた役職は1行に並べ、途中で加わった役職は分ける", () => {
    expect(items(post("c1", ["甲大臣", "乙担当", "丙委員長"]))).toEqual([
      ["2012年12月", "甲大臣・丙委員長", "第1次架空内閣"],
    ]);
    expect(
      items(post("c1", ["甲大臣"]), post("c1", ["乙大臣"], { from: "2013-07-28" })).map(
        (x) => x[1],
      ),
    ).toEqual(["甲大臣", "乙大臣"]);
  });

  it("特命担当大臣は担当を添え、担当がすべて替われば分ける", () => {
    const out = cabinetItems(
      {
        cabinets,
        posts: [
          post("c1", ["架空再生担当", "内閣府特命担当大臣（金融 経済財政政策）"]),
          post("c2", ["内閣府特命担当大臣（経済財政政策）"]),
          post("c3", ["内閣府特命担当大臣（防災）"]),
        ],
      },
      "m1",
    );
    expect(out.map((x) => [x.text, x.charge, x.sub])).toEqual([
      ["内閣府特命担当大臣", "担当：架空再生、金融、経済財政政策", "第1次架空内閣、第2次架空内閣"],
      ["内閣府特命担当大臣", "担当：防災", "第2次架空改造内閣"],
    ]);
  });

  it("担当は3つまで出し、役職の名前で分かる大臣には添えない", () => {
    expect(chargesOf(["財務大臣", "内閣府特命担当大臣（金融）"])).toEqual([]);
    expect(chargesOf(["内閣府特命担当大臣〔消費者（平成23年8月10日～） 節電啓発等担当〕"])).toEqual(
      ["消費者", "節電啓発"],
    );
    const many = cabinetItems(
      { cabinets, posts: [post("c1", ["内閣府特命担当大臣（甲、乙、丙、丁）"])] },
      "m1",
    );
    expect(many[0]?.charge).toBe("担当：甲、乙、丙など");
  });

  it("法律の指定の行は役職に数えず、担当だけの人は担当をそのまま出す", () => {
    expect(officeNames(["内閣法第九条の第一順位指定大臣（副総理）", "財務大臣"])).toBe("財務大臣");
    expect(officeNames(["架空再生担当"])).toBe("架空再生担当");
  });

  it("会議録で確かめた役職は、間の1つの内閣で発言がなくてもまとめ、確かめた内閣だけを並べる", () => {
    const s = (cabinetId: string, from: string) =>
      post(cabinetId, ["架空副大臣"], { from, basis: "speech" });
    expect(items(s("c1", "2013-02-01"), s("c3", "2016-01-20"))).toEqual([
      ["2013年2月", "架空副大臣", "第1次架空内閣、第2次架空改造内閣"],
    ]);
    expect(items(s("c1", "2013-02-01"), s("c4", "2018-01-20"))).toHaveLength(2);
  });

  it("大臣を続けたまま、兼ねていた特命担当だけを外れたときは、次の内閣とまとめる", () => {
    const charge = (cabinetId: string, name: string, to: string | null) =>
      post(cabinetId, [`内閣府特命担当大臣（${name}）`], { to });
    expect(
      items(
        post("c1", ["架空大臣"]),
        charge("c1", "防災", "2013-05-01"),
        post("c2", ["架空大臣"]),
        charge("c2", "沖縄", null),
      ),
    ).toHaveLength(1);
    // 特命担当だけの人は、その担当を外れたら退いたとみる
    expect(items(charge("c1", "防災", "2013-05-01"), charge("c2", "防災", null))).toHaveLength(2);
  });

  it("まとめたあとの内閣で途中で退いていれば、次の内閣とはまとめない", () => {
    expect(
      items(
        post("c1", ["架空大臣"]),
        post("c2", ["架空大臣"], { to: "2015-02-01" }),
        post("c3", ["架空大臣"]),
      ).map((x) => x[2]),
    ).toEqual(["第1次架空内閣、第2次架空内閣", "第2次架空改造内閣"]);
  });

  it("会議録で確かめた役職は、間の内閣が抜けていれば「〜」でつながず、確かめた内閣だけを並べる", () => {
    const spoken = (cabinetId: string, from: string, title = "架空副大臣") =>
      post(cabinetId, [title], { from, basis: "speech" });
    expect(
      items(spoken("c1", "2013-02-01"), spoken("c3", "2015-11-01"), spoken("c4", "2017-12-01")).map(
        (x) => x[2],
      ),
    ).toEqual(["第1次架空内閣、第2次架空改造内閣、第3次架空内閣"]);
    // 同じ内閣の同じ日でも、会議録の役職は1つずつ
    expect(
      items(spoken("c1", "2013-02-01"), spoken("c1", "2013-02-01", "別の副大臣")).map((x) => x[1]),
    ).toEqual(["架空副大臣", "別の副大臣"]);
    // 名簿の役職と会議録の役職は、確かめ方が違うので、同じ名前でもまとめない
    expect(items(spoken("c1", "2013-02-01"), post("c2", ["架空副大臣"]))).toHaveLength(2);
  });

  it("会議録で確かめた役職は、印を付ける", () => {
    const out = cabinetItems(
      { cabinets, posts: [post("c1", ["架空副大臣"], { from: "2013-02-01", basis: "speech" })] },
      "m1",
    );
    expect(out[0]).toMatchObject({ when: "2013年2月", byRecord: true });
  });
});

describe("当選と役職を並べる", () => {
  const dates = {
    byTerm: new Map([
      [45, "2009-08-30"],
      [46, "2012-12-16"],
      [47, "2014-12-14"],
      [48, "2017-10-22"],
    ]),
    byYear: new Map([
      [2019, { date: "2019-07-21", winners: new Set(["m1"]) }],
      [2025, { date: "2025-07-20", winners: null }],
    ]),
  };
  const general = (term: number) => ({ term, via: "general" as const });

  it("新しい順に並べ、続けて当選した総選挙は1行にまとめる", () => {
    const elections = electionItems([45, 46, 47, 48].map(general), "衆議院", dates, "s", "m1");
    expect(mergeCareer(elections).map((x) => [x.when, x.text])).toEqual([
      ["2009年8月", "第45〜48回総選挙で当選"],
    ]);
    const posts = cabinetItems({ cabinets, posts: [post("c2", ["架空大臣"])] }, "m1");
    expect(mergeCareer([...elections, ...posts]).map((x) => x.text)).toEqual([
      "第48回総選挙で当選",
      "架空大臣",
      "第45〜47回総選挙で当選",
    ]);
  });

  it("抜けた回があれば分ける", () => {
    const elections = electionItems([45, 47].map(general), "衆議院", dates, "s", "m1");
    expect(mergeCareer(elections)).toHaveLength(2);
  });

  it("参議院は年から。通常選挙の年でなければ、補欠選挙か繰上当選とする", () => {
    const out = mergeCareer(
      electionItems([{ year: 2019 }, { year: 2021 }], "参議院", dates, "s", "m1"),
    );
    expect(out.map((x) => [x.when, x.text])).toEqual([
      ["2021年", "参議院議員に当選（補欠選挙か繰上当選）"],
      ["2019年7月", "参議院議員に当選"],
    ]);
  });

  it("通常選挙の年でも、その回の当選者に本人がいなければ、補欠選挙か繰上当選とする", () => {
    const of = (year: number, personId: string, d: ElectionDates = dates) =>
      electionItems([{ year }], "参議院", d, "s", personId).map((x) => [x.when, x.text])[0];
    expect(of(2019, "m2")).toEqual(["2019年", "参議院議員に当選（補欠選挙か繰上当選）"]);
    // 候補者ごとの結果がない回は、通常選挙の年かどうかだけで見る
    expect(of(2025, "m2")).toEqual(["2025年7月", "参議院議員に当選"]);
    expect(of(2004, "m2")).toEqual(["2004年", "参議院議員に当選"]);
    // 通常選挙のデータがなければ、決めつけない
    const none = { byTerm: new Map(), byYear: new Map() };
    expect(of(2021, "m2", none)).toEqual(["2021年", "参議院議員に当選"]);
  });

  it("候補者ごとの結果から、回ごとの当選者を引く", () => {
    const chambers = [
      { id: "h", slug: "shugiin", name: "衆議院" },
      { id: "s", slug: "sangiin", name: "参議院" },
    ];
    const elections = [
      { id: "e26", chamberId: "s", name: "第26回", date: "2022-07-10" },
      { id: "e27", chamberId: "s", name: "第27回", date: "2025-07-20" },
    ];
    const result = (personId: string | null, elected: boolean) => ({
      electionId: "e27",
      personId,
      elected,
    });
    const out = electionDates({
      chambers,
      elections,
      candidateResults: [
        result("m1", true),
        result("m2", false),
        result(null, true),
        { ...result(null, true), electionId: "e26" },
      ],
    } as unknown as Dataset);
    expect(out.byYear.get(2025)?.winners).toEqual(new Set(["m1"]));
    // 当選者がだれも議員に結ばれていない回は、確かめられない
    expect(out.byYear.get(2022)?.winners).toBeNull();
  });

  it("月の分からない当選は、その年の7月のところに並べる", () => {
    const elections = electionItems([{ year: 2021 }], "参議院", dates, "s", "m1");
    const at = (from: string) =>
      cabinetItems({ cabinets, posts: [post("c4", ["架空大臣"], { from })] }, "m1");
    const kinds = (from: string) => mergeCareer([...elections, ...at(from)]).map((x) => x.kind);
    expect(kinds("2021-06-30")).toEqual(["election", "post"]);
    expect(kinds("2021-07-02")).toEqual(["post", "election"]);
  });

  it("同じ日なら、役職を当選の上に置く", () => {
    const elections = electionItems([general(48)], "衆議院", dates, "s", "m1");
    const posts = cabinetItems(
      { cabinets, posts: [post("c3", ["架空大臣"], { from: "2017-10-22" })] },
      "m1",
    );
    for (const xs of [
      [...elections, ...posts],
      [...posts, ...elections],
    ])
      expect(mergeCareer(xs).map((x) => x.kind)).toEqual(["post", "election"]);
  });

  it("補欠選挙・繰上当選は、次の総選挙より前に並べ、まとめない", () => {
    const out = mergeCareer(
      electionItems(
        [general(45), { term: 45, via: "replacement" }, general(46)],
        "衆議院",
        dates,
        "s",
        "m1",
      ),
    );
    expect(out.map((x) => [x.when, x.text])).toEqual([
      ["2012年12月", "第46回総選挙で当選"],
      ["2009年より後", "衆議院議員に当選（第45回の後の繰上当選）"],
      ["2009年8月", "第45回総選挙で当選"],
    ]);
  });
});
