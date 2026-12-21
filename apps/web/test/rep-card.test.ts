import { describe, expect, it } from "vitest";
import { PALETTE } from "../src/lib/palette.ts";
import {
  encodePostalAreas,
  type LookupGroup,
  lookupPostal,
  type PostalPayload,
} from "../src/lib/postal-lookup.ts";
import {
  choosable,
  columnsFor,
  defaultChoice,
  drawRepCard,
  type RepCardMeta,
  type RepCardModel,
  repCardModel,
  repCardText,
} from "../src/lib/rep-card.ts";

const meta: RepCardMeta = {
  siteName: "議会レンズ",
  sample: false,
  refDateLine: "基準日：2026年12月20日（データの作成日）。",
  url: "https://example.org/area/",
};

const member = (
  name: string,
  over: Partial<PostalPayload["members"][number]> = {},
): PostalPayload["members"][number] => ({
  name,
  kana: "かくう ぎいん",
  faction: "A会",
  factionName: "A会・無所属の会",
  color: "c1",
  party: "A党",
  times: "3回",
  url: "/m/",
  src: [0, 2],
  ...over,
});

const payload: PostalPayload = {
  v: 5,
  sources: [{ title: "郵便番号の資料", url: "https://example.com/", retrievedAt: "2026-12-01" }],
  districts: [
    { name: "A県第1区", kind: "single-member", chamber: "衆議院", url: "/a1/", members: [0] },
    { name: "A県第2区", kind: "single-member", chamber: "衆議院", url: "/a2/", members: [] },
    { name: "第1ブロック", kind: "pr-block", chamber: "衆議院", url: "/b1/", members: [1, 2] },
    {
      name: "A県選挙区",
      kind: "councillor-prefectural",
      chamber: "参議院",
      url: "/sa/",
      members: [3, 4],
    },
  ],
  members: [
    member("架空 一号", { times: "14回（ほかに参議院議員として2回当選）" }),
    member("架空 二号"),
    member("架空 三号"),
    member("架空 四号", { party: "B党・C党", src: [1, 3, 4] }),
    member("架空 五号", {
      party: "どの政党の所属議員の一覧にも載っていません",
      unlisted: true,
      src: [1],
      kana: "",
    }),
  ],
  memberSources: [
    { publisher: "衆議院", retrievedAt: "2026-12-07" },
    { publisher: "参議院ホームページ", retrievedAt: "2026-12-09" },
    { publisher: "A党", retrievedAt: "2026-12-20", party: true },
    { publisher: "B党", retrievedAt: "2026-12-18", party: true },
    { publisher: "C党", retrievedAt: "2026-12-20", party: true },
  ],
  nationalPr: { chamber: "参議院", members: 100, src: [1] },
  partyCheck: "2026年12月20日に、3党の所属国会議員の一覧で確かめました。",
  ...encodePostalAreas([
    { postal: "0000001", place: "A県 見本市", town: "ひみつ町", districts: [0, 2, 3] },
    {
      postal: "0000002",
      place: "A県 見本市",
      town: "わかれ町",
      districts: [0, 1, 2, 3],
      ambiguity: ["split-by-chome"],
    },
  ]),
};

const groupsOf = (postal: string, p = payload): LookupGroup[] => {
  const r = lookupPostal(p, postal);
  if (r.status !== "found") throw new Error(r.status);
  return r.groups;
};
const one = groupsOf("0000001");
const two = groupsOf("0000002");
const modelOf = (
  groups: LookupGroup[],
  choice = defaultChoice(payload, groups),
  m = meta,
): RepCardModel => {
  const model = repCardModel(payload, groups, choice, m);
  if (!model) throw new Error("選挙区がない");
  return model;
};

describe("はじめに選んでおく選挙区", () => {
  it("1つに決まった小選挙区と参議院の選挙区を入れ、人数の多い比例代表のブロックは入れない", () => {
    expect(defaultChoice(payload, one)).toEqual({
      "single-member": 0,
      "pr-block": null,
      "councillor-prefectural": 3,
    });
  });

  it("候補が複数なら、どれかに決めずに、入れない", () => {
    expect(defaultChoice(payload, two)["single-member"]).toBeNull();
  });

  it("議員のデータがない院の選挙区は、選べない", () => {
    const pending: PostalPayload = {
      ...payload,
      districts: payload.districts.map((d) =>
        d.chamber === "参議院" ? { ...d, members: [], pending: true as const } : d,
      ),
    };
    const groups = groupsOf("0000001", pending);
    const sangiin = groups.find((g) => g.kind === "councillor-prefectural") as LookupGroup;
    expect(choosable(pending, sangiin)).toEqual([]);
    expect(defaultChoice(pending, groups)["councillor-prefectural"]).toBeNull();
    const model = repCardModel(pending, groups, { "councillor-prefectural": 3 }, meta);
    expect(model).toBeNull();
    const text = repCardModel(pending, groups, defaultChoice(pending, groups), meta)?.notes;
    expect(text).toContain("参議院 選挙区（A県選挙区）の議員のデータは準備中です。");
  });
});

describe("解散中の院（決定事項47③）", () => {
  const card =
    "衆議院は2026年12月16日に解散したので、衆議院の議員（解散したときの議員）はこの画像に入れていません。";
  const dissolved: PostalPayload = {
    ...payload,
    dissolved: [
      {
        chamber: "衆議院",
        notice:
          "衆議院は2026年12月16日に解散しました。解散したときの議員で、候補者の一覧ではありません。",
        card,
        source: {
          title: "国会会期一覧",
          publisher: "衆議院",
          url: "https://example.com/kaiki",
          retrievedAt: "2026-12-17",
        },
      },
    ],
  };

  it("解散中の院の選挙区は選べず、はじめにも選ばない", () => {
    const groups = groupsOf("0000001", dissolved);
    for (const g of groups.filter((x) => x.kind !== "councillor-prefectural"))
      expect(choosable(dissolved, g)).toEqual([]);
    expect(defaultChoice(dissolved, groups)).toEqual({
      "single-member": null,
      "pr-block": null,
      "councillor-prefectural": 3,
    });
    // 選んだことにしても、画像には入れない
    const m = repCardModel(
      dissolved,
      groups,
      { "single-member": 0, "pr-block": 2, "councillor-prefectural": 3 },
      meta,
    );
    expect(m?.sections.map((s) => s.name)).toEqual(["A県選挙区"]);
  });

  it("入れなかったことを、院ごとに1回だけ書く（区ごとの人数は書かない）", () => {
    for (const postal of ["0000001", "0000002"]) {
      const groups = groupsOf(postal, dissolved);
      const m = repCardModel(dissolved, groups, defaultChoice(dissolved, groups), meta);
      expect(m?.notes.filter((n) => n === card)).toHaveLength(1);
      expect(m?.notes.join("")).not.toMatch(/衆議院 (小選挙区|比例代表ブロック)/);
      // 解散したときの議員の出典は入れず、解散の日の出典（国会会期一覧）だけを入れる
      expect(m?.sources.filter((x) => x.includes("衆議院"))).toEqual([
        "出典：衆議院のウェブサイト（取得日 2026年12月17日）",
        "参議院ホームページ・衆議院のウェブサイトの情報をもとに、議会レンズが整理・整形しています。",
      ]);
    }
  });

  it("参議院の選挙区を入れなければ、画像は作らない", () => {
    const groups = groupsOf("0000001", dissolved);
    expect(repCardModel(dissolved, groups, { "councillor-prefectural": null }, meta)).toBeNull();
  });
});

describe("画像の中身", () => {
  it("どの議員も、同じ項目を同じ順に出す（多い・少ないの印や、ほかの項目は付けない）", () => {
    const people = modelOf(one, { "single-member": 0, "pr-block": 2, "councillor-prefectural": 3 });
    for (const s of people.sections)
      for (const p of s.people)
        expect(p.rows.map((r) => r.label)).toEqual(["会派", "政党", "当選回数"]);
  });

  it("選挙区の議員は、必ず全員を出す", () => {
    const m = modelOf(one);
    expect(m.sections.map((s) => [s.label, s.name, s.people.map((p) => p.name)])).toEqual([
      ["衆議院 小選挙区", "A県第1区", ["架空 一号"]],
      ["参議院 選挙区", "A県選挙区", ["架空 四号", "架空 五号"]],
    ]);
  });

  it("当選回数の注記、2つの党の一覧に載っている人、載っていない人を、そのまま書く", () => {
    const text = repCardText(modelOf(one)).join("\n");
    expect(text).toContain("当選回数：14回（ほかに参議院議員として2回当選）");
    expect(text).toContain("政党：B党・C党");
    expect(text).toContain("政党：どの政党の所属議員の一覧にも載っていません");
    expect(text).toContain(
      "「どの政党の所属議員の一覧にも載っていません」は、2026年12月20日に、3党の所属国会議員の一覧で確かめました。確かめた党は、議会レンズの政党の一覧のページに載せています。",
    );
    expect(text).toContain("架空 五号（ふりがな：データなし）");
  });

  it("一覧に載っていない人を出さないときは、確かめた日の説明も出さない", () => {
    const m = modelOf(one, { "single-member": 0 });
    expect(m.notes.join("")).not.toContain("確かめました");
  });

  it("入れなかった選挙区と、参議院の比例代表（全国）のことを書く", () => {
    expect(modelOf(one).notes).toEqual([
      "衆議院 比例代表ブロック（第1ブロック）の議員2人は、この画像に入れていません。",
      "このほかに、全国を1つの区域として選ばれる参議院 比例代表の議員が100人います。",
      "議員の並びは、同じ選挙区の中で五十音順です。",
      "「どの政党の所属議員の一覧にも載っていません」は、2026年12月20日に、3党の所属国会議員の一覧で確かめました。確かめた党は、議会レンズの政党の一覧のページに載せています。",
    ]);
  });

  it("候補が複数で選んでいないときは、候補の区の名前や人数を書かない", () => {
    const notes = modelOf(two).notes;
    expect(notes[0]).toBe("衆議院 小選挙区の議員は、この画像に入れていません。");
    expect(notes.join("")).not.toContain("A県第");
  });

  it("候補から選んだ区だけを出す。候補にない区は出さない", () => {
    const m = modelOf(two, { "single-member": 1 });
    expect(m.sections.map((s) => s.name)).toEqual(["A県第2区"]);
    expect(repCardModel(payload, one, { "single-member": 1 }, meta)).toBeNull();
  });

  it("欠員の選挙区は、欠員と書く", () => {
    const text = repCardText(modelOf(two, { "single-member": 1 }));
    expect(text).toContain("衆議院 小選挙区：A県第2区");
    expect(text).toContain("現職の議員はいません（欠員）");
  });

  it("欠員の区を外したときは、「議員0人」ではなく欠員と書く", () => {
    const p: PostalPayload = {
      ...payload,
      districts: payload.districts.map((d, i) => (i === 0 ? { ...d, members: [] } : d)),
    };
    const notes = repCardModel(p, one, { "councillor-prefectural": 3 }, meta)?.notes ?? [];
    expect(notes[0]).toBe("衆議院 小選挙区（A県第1区）：現職の議員はいません（欠員）");
    expect(notes.join("")).not.toContain("0人は");
  });

  it("文字で読める中身は、サンプルの断り・題名・基準日・議員・注記・出典・URL の順に、すべて出す", () => {
    const m = modelOf(one, { "single-member": 0 }, { ...meta, sample: true });
    expect(repCardText(m)).toEqual([
      "サンプルデータ（架空）：実在の議員・政党ではありません",
      "わたしの代表｜議会レンズ",
      "基準日：2026年12月20日（データの作成日）。",
      "衆議院 小選挙区：A県第1区",
      "架空 一号（かくう ぎいん）　会派：A会・無所属の会／政党：A党／当選回数：14回（ほかに参議院議員として2回当選）",
      ...m.notes,
      ...m.sources,
      "https://example.org/area/",
    ]);
    expect(repCardText({ ...m, sample: false })[0]).toBe("わたしの代表｜議会レンズ");
  });

  it("1つも選んでいなければ、画像を作らない", () => {
    expect(repCardModel(payload, one, {}, meta)).toBeNull();
  });

  it("出典は、画像に出した議員と、注記に人数を書いた議員の分。政党の一覧は、出した議員の分だけを1行にまとめる", () => {
    const houses = [
      "出典：衆議院のウェブサイト（取得日 2026年12月7日）",
      "出典：参議院ホームページ（取得日 2026年12月9日）",
      "衆議院のウェブサイト・参議院ホームページの情報をもとに、議会レンズが整理・整形しています。",
    ];
    expect(modelOf(one, { "single-member": 0 }).sources).toEqual([
      ...houses,
      "出典：A党の公式サイトの、所属国会議員の一覧（取得日 2026年12月20日）",
    ]);
    expect(modelOf(one, { "councillor-prefectural": 3 }).sources).toEqual([
      ...houses,
      "出典：B党・C党の公式サイトの、所属国会議員の一覧（取得日 2026年12月18日〜2026年12月20日）",
    ]);
  });

  it("全国の比例代表の人数の出典は、参議院の選挙区がなくても入れる", () => {
    const shugiinOnly = one.filter((g) => g.kind === "single-member");
    const m = repCardModel(payload, shugiinOnly, { "single-member": 0 }, meta);
    expect(m?.notes.join("")).toContain("参議院 比例代表の議員が100人");
    expect(m?.sources).toContain("出典：参議院ホームページ（取得日 2026年12月9日）");
  });

  it("人数を書かない選挙区の出典は入れない", () => {
    const p: PostalPayload = { ...payload };
    delete p.nationalPr;
    const sangiinOnly = one.filter((g) => g.kind === "councillor-prefectural");
    expect(repCardModel(p, sangiinOnly, { "councillor-prefectural": 3 }, meta)?.sources).toEqual([
      "出典：参議院ホームページ（取得日 2026年12月9日）",
      "参議院ホームページの情報をもとに、議会レンズが整理・整形しています。",
      "出典：B党・C党の公式サイトの、所属国会議員の一覧（取得日 2026年12月18日〜2026年12月20日）",
    ]);
  });

  it("郵便番号・市区町村・町の名前は入れない", () => {
    for (const [postal, groups] of [
      ["0000001", one],
      ["0000002", two],
    ] as const) {
      const json = JSON.stringify(modelOf(groups));
      for (const word of [postal, "000-000", "見本市", "ひみつ町", "わかれ町"])
        expect(json).not.toContain(word);
    }
  });
});

describe("描いた画像", () => {
  /** 字の幅を「字の数 × 大きさ」とみなす、にせの canvas。描いた字と枠を記録する */
  const fakeCanvas = () => {
    const texts: { s: string; x: number; y: number; w: number; font: string }[] = [];
    const dots: string[] = [];
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    const ctx = {
      font: "",
      measureText: (s: string) => ({
        width: [...s].length * Number(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? 0),
      }),
      fillText: (s: string, x: number, y: number) =>
        texts.push({ s, x, y, w: ctx.measureText(s).width, font: ctx.font }),
      fillStyle: "",
      roundRect: (x: number, y: number, w: number, h: number) => boxes.push({ x, y, w, h }),
      fillRect: () => {},
      beginPath: () => {},
      arc: () => dots.push(ctx.fillStyle),
      // 円を塗る色は、円の形を作ったあとに決まる
      fill: () => {
        dots[dots.length - 1] = ctx.fillStyle;
      },
      stroke: () => {},
    };
    const canvas = { width: 0, height: 0, getContext: () => ctx };
    return { canvas: canvas as unknown as HTMLCanvasElement, ctx, texts, boxes, dots };
  };
  const drawn = (m: RepCardModel) => {
    const f = fakeCanvas();
    drawRepCard(f.canvas, m, "sans-serif");
    return f;
  };
  const all = { "single-member": 0, "pr-block": 2, "councillor-prefectural": 3 };

  it("文字で読める中身（名前・項目の値・注記・出典・URL）を、すべて描く", () => {
    for (const choice of [{ "single-member": 0 }, all]) {
      const m = modelOf(one, choice);
      const s = drawn(m)
        .texts.map((t) => t.s)
        .join("");
      for (const word of [
        m.siteName,
        m.title,
        m.refDateLine,
        ...m.sections.flatMap((x) => [
          x.label,
          x.name,
          ...x.people.flatMap((p) => [
            p.name,
            p.kana,
            ...p.rows.flatMap((r) => [r.label, r.value]),
          ]),
        ]),
        ...m.notes,
        ...m.sources,
        m.url,
      ])
        expect(s).toContain(word);
    }
  });

  it("字が画像の外や、議員の枠の外にはみ出さない", () => {
    for (const choice of [{ "single-member": 0 }, all]) {
      const { canvas, texts, boxes } = drawn(modelOf(one, choice));
      for (const t of texts) {
        expect(t.x).toBeGreaterThanOrEqual(0);
        // 行の頭に来てはいけない字（句読点・閉じ括弧）は、行の終わりから1字だけ出てよい
        expect(t.x + t.w).toBeLessThanOrEqual(canvas.width);
        expect(t.y).toBeLessThanOrEqual(canvas.height);
      }
      for (const b of boxes) {
        const inside = texts.filter(
          (t) => t.x > b.x && t.x < b.x + b.w && t.y > b.y && t.y < b.y + b.h,
        );
        expect(inside.length).toBeGreaterThanOrEqual(8);
        for (const t of inside) expect(t.x + t.w).toBeLessThanOrEqual(b.x + b.w);
      }
    }
  });

  it("4人までは1列、5人からは2列。枠の幅はどの選挙区でも同じにし、重ねない", () => {
    expect([1, 4, 5].map(columnsFor)).toEqual([1, 1, 2]);
    const { boxes } = drawn(modelOf(one, all));
    expect(boxes).toHaveLength(5);
    expect(new Set(boxes.map((b) => Math.round(b.w))).size).toBe(1);
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1))
        expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(
          true,
        );
  });

  it("4人までは縦に1列、5人からは横に2つ並べる", () => {
    const xs = (choice: Parameters<typeof repCardModel>[2]) =>
      new Set(drawn(modelOf(one, choice)).boxes.map((b) => b.x)).size;
    expect(xs({ "single-member": 0, "councillor-prefectural": 3 })).toBe(1);
    expect(xs(all)).toBe(2);
  });

  it("名前の字の大きさと太さは、どの議員も同じにする", () => {
    for (const choice of [{ "single-member": 0, "councillor-prefectural": 3 }, all]) {
      const names = drawn(modelOf(one, choice)).texts.filter((t) => /^架空 .号$/.test(t.s));
      expect(names.length).toBeGreaterThanOrEqual(3);
      expect(new Set(names.map((t) => t.font)).size).toBe(1);
    }
  });

  it("会派の印は、その会派の色で塗る", () => {
    const p: PostalPayload = {
      ...payload,
      members: payload.members.map((m, i) => ({ ...m, color: i === 3 ? "c2" : "c1" })),
    };
    const m = repCardModel(p, one, { "councillor-prefectural": 3 }, meta) as RepCardModel;
    expect(drawn(m).dots).toEqual([PALETTE.c2.fill, PALETTE.c1.fill]);
  });

  it("欠員の選挙区には、欠員と描く", () => {
    const { texts, boxes } = drawn(modelOf(two, { "single-member": 1 }));
    expect(texts.map((t) => t.s)).toContain("現職の議員はいません（欠員）");
    expect(boxes).toHaveLength(0);
  });

  it("角の丸い四角を描けないブラウザでも、画像を作る", () => {
    const f = fakeCanvas();
    const rects: number[] = [];
    Object.assign(f.ctx, { roundRect: undefined, rect: (x: number) => rects.push(x) });
    drawRepCard(f.canvas, modelOf(one), "sans-serif");
    expect(rects).toHaveLength(3);
  });

  it("サンプルデータのときだけ、架空と書く", () => {
    const words = (sample: boolean) =>
      drawn(modelOf(one, undefined, { ...meta, sample }))
        .texts.map((t) => t.s)
        .join("");
    expect(words(true)).toContain("サンプルデータ（架空）：実在の議員・政党ではありません");
    expect(words(false)).not.toContain("架空）");
  });
});
