import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { combineGrids, type GridResult, gridKey, prepareByGrid } from "../src/funds/grid.ts";
import {
  crop,
  crossedOut,
  deskew,
  despeckle,
  type Gray,
  horizontalRules,
  pad,
  parsePgm,
  skewOf,
  smooth,
  squeeze,
  toPng,
  verticalRules,
  withoutRules,
} from "../src/funds/image.ts";
import type { OcrOptions, OcrPage, ReportPdf } from "../src/funds/ocr.ts";
import { gridPage, hasName, readRow, sectionOf, singleRows, totalBand } from "../src/funds/rows.ts";

// 架空のページ：横長の紙（200dpi の A4 の半分の大きさ）に、罫線の表を描く
const W = 1170;
const H = 827;
const blank = (w = W, h = H): Gray => ({ w, h, d: new Uint8Array(w * h).fill(255) });
const box = (g: Gray, x: number, y: number, w: number, h: number) => {
  for (let j = y; j < y + h; j++) g.d.fill(0, j * g.w + x, j * g.w + x + w);
};
/** toPng が書く形（1つの IDAT・フィルターなし）の PNG を読む */
function fromPng(b: Buffer): Gray {
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  let i = 33;
  while (b.toString("latin1", i + 4, i + 8) !== "IDAT") i += b.readUInt32BE(i) + 12;
  const raw = inflateSync(b.subarray(i + 8, i + 8 + b.readUInt32BE(i)));
  const d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) d.set(raw.subarray(y * (w + 1) + 1, (y + 1) * (w + 1)), y * w);
  return { w, h, d };
}
const toPgm = (g: Gray) =>
  Buffer.concat([Buffer.from(`P5\n# 注釈\n${g.w} ${g.h}\n255\n`), Buffer.from(g.d)]);

describe("画像の読み書き", () => {
  it("PGM を読み、PNG にして戻しても同じ", () => {
    const g = blank(20, 10);
    box(g, 3, 2, 5, 4);
    expect(parsePgm(toPgm(g))).toEqual(g);
    expect(fromPng(toPng(g))).toEqual(g);
    expect(() => parsePgm(Buffer.from("P6\n1 1\n255\n0"))).toThrow("PGM");
    expect(() => parsePgm(Buffer.from("P5\n9 9\n255\n0"))).toThrow("画素が足りません");
  });

  it("切り出しは画像の外にはみ出さない。余白を足せる", () => {
    const g = blank(20, 10);
    box(g, 18, 8, 2, 2);
    const c = crop(g, { x: 15, y: 5, w: 50, h: 50 });
    expect([c.w, c.h]).toEqual([5, 5]);
    expect([...c.d].filter((v) => v === 0)).toHaveLength(4);
    expect([pad(c, 3).w, pad(c, 3).d[0]]).toEqual([11, 255]);
  });
});

describe("罫線を見つける", () => {
  /** 行の高さ 40 の表。傾き skew（1画素右へ行くと何画素下がるか） */
  const table = (skew = 0): Gray => {
    const g = blank();
    for (let i = 0; i <= 5; i++)
      for (let x = 100; x < 1070; x++) {
        const y = 200 + i * 40 + Math.round(skew * (x - W / 2));
        for (let k = 0; k < 3; k++) g.d[(y + k) * W + x] = 0;
      }
    return g;
  };

  it("表の横の罫線の位置と端を、上から順に返す。短い線は罫線とみない", () => {
    const g = table();
    box(g, 100, 600, 200, 3);
    const rules = horizontalRules(g, 100);
    expect(rules.map((r) => r.y).every((y, i) => Math.abs(y - (200 + i * 40)) <= 2)).toBe(true);
    expect(rules).toHaveLength(6);
    expect(Math.abs((rules[0]?.x1 ?? 0) - 100)).toBeLessThanOrEqual(2);
    expect(Math.abs((rules[0]?.x2 ?? 0) - 1069)).toBeLessThanOrEqual(2);
  });

  it("スキャンの傾きを測って直すと、傾いた表の罫線も同じ位置に見つかる", () => {
    for (const skew of [0.012, -0.008]) {
      const g = table(skew);
      expect(skewOf(g, 100)).toBeCloseTo(skew, 3);
      const ys = horizontalRules(deskew(g, skewOf(g, 100)), 100).map((r) => r.y);
      expect(ys).toHaveLength(6);
      for (const [i, y] of ys.entries())
        expect(Math.abs(y - (200 + i * 40))).toBeLessThanOrEqual(3);
    }
    expect(skewOf(table(), 100)).toBe(0);
  });

  it("罫線だけを消し、字は残す。縦の罫線の位置も分かる", () => {
    const g = table();
    box(g, 400, 200, 3, 203);
    box(g, 150, 212, 12, 14);
    const t = withoutRules(g, 100);
    expect(horizontalRules(t, 100)).toEqual([]);
    expect(t.d[215 * W + 155]).toBe(0);
    expect(t.d[220 * W + 401]).toBe(255);
    const [v] = verticalRules(g, { x: 110, y: 204, w: 900, h: 34 }, 100);
    expect(Math.abs((v ?? 0) - 400)).toBeLessThanOrEqual(2);
  });
});

describe("読みやすくする", () => {
  it("細かい汚れを消し、字のあいだの広い空きだけを詰める", () => {
    const g = blank(400, 40);
    box(g, 20, 10, 20, 20);
    box(g, 300, 10, 20, 20);
    g.d[15 * 400 + 150] = 0;
    const clean = despeckle(g);
    expect(clean.d[15 * 400 + 150]).toBe(255);
    expect(clean.d[15 * 400 + 30]).toBe(0);
    const s = squeeze(g, 200);
    expect(s.h).toBe(40);
    // 2つの字と、左・あいだ・右の 12 画素ずつの空き
    expect(s.w).toBe(40 + 3 * 12);
    expect([...s.d].filter((v) => v === 0)).toHaveLength(2 * 20 * 20);
  });

  it("ぼかしても、大きさと、広い黒の内側は変わらない", () => {
    const g = blank(30, 30);
    box(g, 10, 10, 10, 10);
    const s = smooth(g);
    expect([s.w, s.h, s.d[15 * 30 + 15], s.d[0]]).toEqual([30, 30, 0, 255]);
    expect(s.d[10 * 30 + 10]).toBeGreaterThan(100);
  });
});

/** 表と字のあるページ（200dpi）。lines の線（左上・右下）を引く */
const ruled = (...lines: [number, number, number, number][]): Gray => {
  const g = blank(2340, 1654);
  for (let i = 0; i <= 18; i++) box(g, 150, 250 + i * 65, 2000, 4);
  for (const x of [150, 900, 1400, 2146]) box(g, x, 250, 4, 18 * 65);
  for (let i = 0; i < 18; i++)
    for (let k = 0; k < 40; k++) box(g, 170 + k * 48, 270 + i * 65, 24, 26);
  for (const [x0, y0, x1, y1] of lines)
    for (let y = y0; y < y1; y++)
      box(g, Math.round(x0 + ((x1 - x0) * (y - y0)) / (y1 - y0)), y, 4, 1);
  return g;
};

describe("解像度を変えて見分けた結果を合わせる", () => {
  const band = (page: number, section: 3 | 4 | 5 | 6 = 3) => ({
    page,
    section,
    total: Buffer.from(`${page}`),
  });
  const g = (over: Partial<GridResult>): GridResult => ({
    summary: 2,
    expenditure: 6,
    duplicates: [],
    crossed: [],
    income: [],
    bands: [],
    refused: [],
    conflicts: [],
    ...over,
  });
  const bands = (x: GridResult) => x.bands.map((b) => [b.page, b.section]);
  /** 並べ方をすべて試し、どれでも同じ結果になることを確かめて、その結果を返す（はじめの回は動かさない） */
  const combined = (first: GridResult, ...later: GridResult[]) => {
    const orders = later.length < 2 ? [later] : [later, [...later].reverse()];
    const results = orders.map((o) => combineGrids([first, ...o]));
    for (const x of results) expect(x).toEqual(results[0]);
    return results[0] as GridResult;
  };

  it("はじめの回で見分けられなかったページの帯は、それを見分けた回のものを使う", () => {
    const a = g({ income: [3], bands: [band(3)] });
    const m = combined(a, g({ income: [3, 4, 5], bands: [band(3), band(4, 4), band(5, 6)] }));
    expect([m.summary, m.expenditure, m.income, m.conflicts]).toEqual([2, 6, [3, 4, 5], []]);
    expect(bands(m)).toEqual([
      [3, 3],
      [4, 4],
      [5, 6],
    ]);
    expect(gridKey(m)).not.toBe(gridKey(a));
    expect(gridKey(combineGrids([m, m]))).toBe(gridKey(m));
    // 読み直した画像の数は、全部の回を足す
    expect(combineGrids([g({ ocrRetries: 1 }), g({}), g({ ocrRetries: 2 })]).ocrRetries).toBe(3);
  });

  it("帯を作れなかったページは、ほかの回で帯ができても送らない（歯止めを試し直さない）", () => {
    const a = g({ income: [3, 4], bands: [band(4)] });
    const m = combined(a, g({ income: [3, 4], bands: [band(3), band(4)] }));
    expect([bands(m), m.income]).toEqual([[[4, 3]], [3, 4]]);
  });

  it("送らないとしたページや、項目が食い違うページは、順番によらず送らない", () => {
    const refusedLater = combined(
      g({ income: [3, 4], bands: [band(3), band(4)] }),
      g({ income: [3, 4], bands: [band(4)], refused: [3] }),
    );
    expect([bands(refusedLater), refusedLater.refused]).toEqual([[[4, 3]], [3]]);
    const split = combined(
      g({ income: [3], bands: [band(3, 3)] }),
      g({ income: [3], bands: [band(3, 4)] }),
      g({ income: [3], bands: [band(3, 5)] }),
    );
    expect([bands(split), split.refused]).toEqual([[], [3]]);
    const back = combined(
      g({ income: [3], bands: [band(3, 3)] }),
      g({ income: [3], bands: [band(3, 4)] }),
      g({ income: [3], bands: [band(3, 3)] }),
    );
    expect([bands(back), back.refused]).toEqual([[], [3]]);
  });

  it("総括表があとの回でだけ見つかれば、2回以上でそろったときだけ使う", () => {
    const none = g({ expenditure: 0, income: [3, 7], bands: [band(3), band(7)] });
    expect(combined(none, g({})).expenditure).toBe(0);
    const twice = combined(none, g({}), g({}));
    // 支出の総括表より後ろのページ（7）は、収入のページではない
    expect([twice.expenditure, twice.income, bands(twice)]).toEqual([6, [3], [[3, 3]]]);
    expect(combined(g({ summary: 0, expenditure: 0 }), g({}), g({})).summary).toBe(2);
  });

  it("同じページの判断や、総括表のページが食い違えば conflicts。ほかの回の食い違い・もう1枚の総括表も残す", () => {
    expect(combined(g({ crossed: [2], summary: 3 }), g({})).conflicts).toEqual([2, 3]);
    expect(combined(g({ expenditure: 5 }), g({})).conflicts).toEqual([5, 6]);
    expect(combined(g({ expenditure: 0, income: [6] }), g({})).conflicts).toEqual([6]);
    expect(combined(g({}), g({ conflicts: [4] }), g({})).conflicts).toEqual([4]);
    expect(combined(g({}), g({ duplicates: [9] }), g({})).duplicates).toEqual([9]);
    // 見分けられなかっただけ（0）なら、食い違いではない
    expect(combined(g({ summary: 0, expenditure: 0 }), g({})).conflicts).toEqual([]);
  });
});

// 画像を扱うテストは、CI の実行環境では手元より何倍も遅い（2026-12-18 の夜間の更新で、5秒の上限を超えた）
describe("消されたページ", { timeout: 60_000 }, () => {
  it("ページの全体に引かれた×や斜線を見つける。表と字だけのページや、短い斜線では消されたとみない", () => {
    expect(crossedOut(ruled(), 200)).toBe(false);
    expect(crossedOut(ruled([40, 30, 2300, 1620], [2300, 30, 40, 1620]), 200)).toBe(true);
    expect(crossedOut(ruled([2200, 100, 200, 1600]), 200)).toBe(true);
    // 全面に細かい網がかかったスキャンは、どこも黒くなるが、消されてはいない。網の上の×は見つける
    const mesh = (g: Gray) => {
      for (let y = 0; y < g.h; y += 3)
        for (let x = (y / 3) % 2; x < g.w; x += 4) g.d[y * g.w + x] = 0;
      return g;
    };
    expect(crossedOut(mesh(ruled()), 200)).toBe(false);
    expect(crossedOut(mesh(ruled([40, 30, 2300, 1620], [2300, 30, 40, 1620])), 200)).toBe(true);
    // 空欄の行だけに引いた斜線
    expect(crossedOut(ruled([200, 900, 2100, 1400]), 200)).toBe(false);
  });
});

describe("行の名前", () => {
  it("合計の行の名前がどれかの読みにあれば、その種類", () => {
    expect(readRow("この頁の小計5,000", []).kind).toBe("subtotal");
    expect(readRow("1件10万円未満のもの26", []).kind).toBe("under");
    expect(readRow("", ["", "合計", "＊"]).kind).toBe("total");
  });

  it("名前らしいかどうかは、行の名前の欄の読みだけで、2通り以上で決める", () => {
    // 金額の読み違いで字が多くても、行の名前の欄が読めなければ分からないとする
    expect(readRow("架空甲乙丙", ["", "計"])).toEqual({ kind: "blank", hint: true });
    expect(readRow("", ["架空一郎", "架空一部", ""]).kind).toBe("other");
    // 「合」は人の名前にも使われるので、手がかりにしない
    expect(readRow("", ["落合", ""])).toEqual({ kind: "blank", hint: false });
  });
});

describe("送る帯", () => {
  const rows = (...kinds: string[]) =>
    kinds.map((k) => ({
      kind: (k === "計?" ? "blank" : k) as "subtotal" | "under" | "total" | "other" | "blank",
      hint: k === "計?",
    }));

  it("合計の行と、すぐ上に続く小計・10万円未満の行だけ", () => {
    expect(totalBand(rows("other", "subtotal", "under", "total"))).toEqual({
      from: 1,
      to: 3,
      under: true,
    });
    expect(totalBand(rows("blank", "blank", "blank", "total"))).toEqual({
      from: 3,
      to: 3,
      under: false,
    });
    // 小計と合計のあいだに別の行があれば、小計は入れない
    expect(totalBand(rows("subtotal", "other", "under", "total"))?.from).toBe(2);
    // 合計の下に別の表があっても、合計の行まで
    expect(totalBand(rows("subtotal", "total", "other", "blank"))).toMatchObject({
      from: 0,
      to: 1,
    });
  });

  it("合計の字が読めなくても、小計か10万円未満の行のすぐ下の、表の最後の行なら合計とみる", () => {
    expect(totalBand(rows("blank", "blank", "subtotal", "blank"))).toMatchObject({
      from: 2,
      to: 3,
    });
    expect(totalBand(rows("blank", "subtotal", "under", "other"))).toMatchObject({
      from: 1,
      to: 3,
    });
    // 最後の行でなければ決めない
    expect(totalBand(rows("subtotal", "blank", "blank", "blank"))).toBeNull();
  });

  it("手がかりが「計」の字だけのときは、名前らしいものが読めていない最後の行だけ", () => {
    expect(totalBand(rows("blank", "blank", "blank", "計?"))).toMatchObject({ from: 3, to: 3 });
    expect(totalBand(rows("blank", "blank", "計?", "blank"))).toBeNull();
    expect(totalBand(rows("blank", "blank", "blank", "other"))).toBeNull();
    expect(totalBand([])).toBeNull();
  });

  it("表の最後の行が小計なら、合計の行のない途中のページとみて、その行までを送る", () => {
    expect(totalBand(rows("other", "other", "blank", "subtotal"))).toMatchObject({
      from: 3,
      to: 3,
      under: false,
    });
    expect(totalBand(rows("other", "other", "subtotal", "under"))).toEqual({
      from: 2,
      to: 3,
      under: true,
    });
  });
});

describe("帯に入れる行の高さ", () => {
  it("1行分の高さなら送ってよい。罫線を見つけられず、上の行とつながった高さなら送らない", () => {
    expect(singleRows([53, 53, 55], [60, 60, 60, 60], 200)).toBe(true);
    expect(singleRows([113, 53], [60, 60, 60, 60], 200)).toBe(false);
    // 明細の行の低い表では、ほかの行との割合で止める
    expect(singleRows([72], [42, 42, 42], 200)).toBe(false);
    // 明細の行の高い表でも、つながれば高すぎる
    expect(singleRows([54], [127, 127], 200)).toBe(true);
    expect(singleRows([127], [127, 127], 200)).toBe(false);
    expect(singleRows([54], [], 200)).toBe(true);
    expect(singleRows([], [60], 200)).toBe(false);
  });

  it("行のとても低い様式で、つながっても 0.38 インチに届かないときも止める", () => {
    expect(singleRows([28, 28, 28], [28, 28, 28, 64], 200)).toBe(true);
    // ほかの行も1行おきにつながっている・明細が1行だけで見出しの行が高い：帯の中の行どうしで比べる
    expect(singleRows([66, 28], [64, 64, 64], 200)).toBe(false);
    expect(singleRows([60, 30], [64], 200)).toBe(false);
    // 帯が1行だけのときは、ほかの行の低いほうと比べる
    expect(singleRows([56], [28, 64], 200)).toBe(false);
  });
});

describe("帯に入れる行の名前", () => {
  it("どの読みでも3字以上か、どれかで5字以上のときだけ、名前とみる", () => {
    expect(hasName(["この頁の小計", "こノ頁の小計"])).toBe(false);
    // 汚れの読み違い
    expect(hasName(["合計", "人一合計ニ"])).toBe(false);
    expect(hasName(["架空花この頁の小計", "架空化この頁の小計"])).toBe(true);
    expect(hasName(["この頁の小計", "架空見本花子この頁の小計"])).toBe(true);
  });
});

describe("ページの見分け", () => {
  const head = (...texts: string[]): OcrPage => ({
    width: 100,
    height: 100,
    lines: texts.map((text, i) => ({ top: i, bottom: i, left: 0, right: 1, text })),
  });

  it("総括表は、見出しか、表のはじめの行の名前で見分ける", () => {
    expect(gridPage(head("1収支の総括表"), []).kind).toBe("summary");
    expect(gridPage(head(), ["収入総額1,000", "(前年からの繰越額)"]).kind).toBe("summary");
    expect(gridPage(head(), ["収入総額1,000"]).kind).toBe("other");
    expect(gridPage(head("(その2)"), ["収入総額1,000"]).kind).toBe("summary");
  });

  it("支出の総括表は、表のはじめの行に見出しがあっても見分ける。費目の名前だけでは決めない", () => {
    expect(gridPage(head("(その13)"), ["支出の総括表", "項目金額"]).kind).toBe("expenditure");
    expect(gridPage(head("3支出項目別金額の内訳"), []).kind).toBe("expenditure");
    expect(gridPage(head("(その13)", "3、、項目別金額の内訳"), []).kind).toBe("expenditure");
    expect(gridPage(head(), ["(1)支出の＊括表"]).kind).toBe("expenditure");
    // 次の、支出の明細のページ（支出の相手先の名前が載る）
    expect(
      gridPage(head("(その14)"), ["経常経費(人件費を除く。)の内訳光熱水費備品・消耗品費"]).kind,
    ).toBe("other");
    expect(gridPage(head("資産等の総括表"), ["支出の総括表"]).kind).toBe("other");
  });

  it("明細のページは、印や見出しが総括表のように読まれても、総括表とみない（ページごと送ってしまうため）", () => {
    // 「(その14)」は「(その13)」と読まれやすい。見出しには「項目別区分」がある
    const rows = ["(2)経常経費(人件費を除く。)の内訳項目別区分4.事務所費", "行番号支出の目的"];
    expect(gridPage(head("(その13)"), rows).kind).toBe("other");
    expect(gridPage(head("(その13)"), rows.slice(0, 1)).kind).toBe("other");
    for (const heading of ["支出を受けた者の氏名", "年月日", "住所"]) {
      expect(gridPage(head("支出項目別金額の内訳"), [heading]).kind).toBe("other");
      expect(gridPage(head("収支の総括表"), [heading]).kind).toBe("other");
    }
  });

  it("(5) 本部又は支部から供与された交付金の見出しは、何字かの読み違いを許す。支出の見出しは当たらない", () => {
    const five = { kind: "income", section: 5 };
    for (const text of [
      "(5)本部又は支部から供与された交付金に係る収入",
      "(5)本部又ほ支部から供与された交付金に係る収人",
      "(5)本部又は文部から供与きれた交付金に係る収入",
    ])
      expect(gridPage(head("(その5)"), [text]), text).toEqual(five);
    expect(gridPage(head("(その5)"), ["本部又は支部に対して供与した交付金に係る支出"])).toEqual({
      kind: "income",
      section: null,
    });
    // その他の収入の表の中に同じ言い回しがあっても、見出しが先に立つ
    const memo = "県支部連合会から供与された交付金の返還";
    const other = (heading: string) => gridPage(head("(その6)"), [heading, memo]);
    expect(other("(6)その他の収入")).toEqual({ kind: "income", section: 6 });
    expect(
      gridPage(head("(その6)"), [
        "(6)その他の収入",
        "(5)本部又は支部から供与された交付金に係る収入",
      ]),
    ).toEqual({ kind: "income", section: 6 });
    // その見出しが読めなくても、摘要だけで (5) とはみない
    expect(other("(6)そのの収")).toEqual({ kind: "income", section: null });
    // 収支の総括表（その2）の続きのページの行の名前には、番号の印が読めなくても当たらない
    for (const row of [
      "5本部又は支部から供与された交付金12,000,000",
      "支部に関する交付金に係る収入",
    ])
      expect(gridPage(head(), [row]).kind, row).toBe("other");
    // 「金」が読めなくても当たる
    expect(gridPage(head(), ["(5)本部又は支部から供与された交付全に係る収入"])).toEqual(five);
  });

  it("収入の項目は、見出しの文字で決める。番号の印は、ほかのページを除くのに使う", () => {
    const loan = { kind: "income", section: 4 };
    expect(gridPage(head("(その4)", "(4)借入金"), [])).toEqual(loan);
    expect(gridPage(head(), ["(6)その他の収入"])).toEqual({ kind: "income", section: 6 });
    // 印の1けたは読み違えやすい（3・6 と 8 など）。見出しが読めれば、見出しを使う
    expect(gridPage(head("(その5)", "(4)借入金"), [])).toEqual(loan);
    expect(gridPage(head("(その8)"), ["(4)借入金"])).toEqual(loan);
    const misread = "(3)機関紙誌の発行をの他の事業にょる収入";
    expect(gridPage(head(), [misread])).toEqual({ kind: "income", section: 3 });
    // 見出しが読めず、印だけなら、どの項目か決めない（10万円未満の行があれば (6) と分かる）
    const unsure = { kind: "income", section: null };
    expect(gridPage(head("(その6)"), ["摘要金額備考"])).toEqual(unsure);
    expect(gridPage(head("(その8)"), ["摘要金額備考"]).kind).toBe("other");
    // その2 の続きのページや、寄附の明細のページ
    expect(gridPage(head("(その2)", "(4)借入金"), []).kind).toBe("other");
    expect(gridPage(head("(その7)", "(4)借入金"), []).kind).toBe("other");
    // (3) のうちの特定パーティーだけを書き出したページ（その10）は、(3) に数えると二重になる
    const party =
      "(9)機関紙誌の発行その他の事業による収入のうち特定パーティーの対価に係る収入の内訳";
    expect(gridPage(head(), [party]).kind).toBe("other");
  });

  it("「1件10万円未満のもの」の行があれば (6)", () => {
    expect(sectionOf(3, true)).toBe(6);
    expect(sectionOf(3, false)).toBe(3);
    expect(sectionOf(null, false)).toBeNull();
  });
});

/**
 * 画像から帯までの通し。字の代わりに、行ごとに決まった数の四角を描き、OCR の代わりに四角の数を数えて、決めた文字を返す
 */
const TEXT: Record<number, string> = {
  1: "収入総額",
  2: "前年からの繰越額",
  3: "(3)機関紙誌の発行その他の事業による収入",
  4: "架空甲乙丙丁",
  5: "この頁の小計",
  6: "合計",
  7: "支出の総括表",
  8: "見えてはいけない行",
};
const marks = (g: Gray): number => {
  let n = 0;
  // 四角の左上のかど：黒く、左と上が白い
  for (let y = 1; y < g.h; y++)
    for (let x = 1; x < g.w; x++)
      if (
        g.d[y * g.w + x] === 0 &&
        g.d[y * g.w + x - 1] !== 0 &&
        g.d[(y - 1) * g.w + x] !== 0 &&
        g.d[(y + 5) * g.w + x + 5] === 0
      )
        n++;
  return n;
};
/** true なら、1行の読み（--psm 7）はどれも、tesseract が落ちて読み直したことにする。読み直した数を数える */
const crash7 = { on: false, count: 0 };
vi.mock("../src/funds/ocr.ts", async (original) => {
  const read = async (png: string, psm?: string, options?: OcrOptions) => {
    if (crash7.on && psm === "7") {
      crash7.count++;
      options?.onRetry?.();
    }
    return TEXT[marks(fromPng(await readFile(png)))] ?? "";
  };
  return {
    ...(await original<typeof import("../src/funds/ocr.ts")>()),
    // pdf の代わりに、ページごとの PGM を置いたフォルダの名前を渡す。細かい解像度は、同じ絵を大きくする
    renderGray: async (pdf: ReportPdf, page: number, dpi: number, out: string) => {
      const g = parsePgm(await readFile(join(pdf[0]?.file ?? "", `${page}.pgm`)));
      const k = dpi / 200;
      const w = Math.round(g.w * k);
      const h = Math.round(g.h * k);
      const d = new Uint8Array(w * h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          d[y * w + x] = g.d[Math.floor(y / k) * g.w + Math.floor(x / k)] ?? 255;
      await writeFile(`${out}.pgm`, toPgm({ w, h, d }));
      return `${out}.pgm`;
    },
    ocr: async (png: string, psm?: string, options?: OcrOptions) => {
      const text = await read(png, psm, options);
      return { width: 1, height: 1, lines: [{ top: 0, bottom: 0, left: 0, right: 0, text }] };
    },
    ocrPlain: read,
  };
});

describe("画像から、送る帯まで", { timeout: 60_000 }, () => {
  const ROW = 60;
  /** head：表の上に描く四角の数、rows：行ごとの四角の数（0 は空の行） */
  const draw = (head: number, rows: number[], skew = 0): Gray => {
    const g = blank(2340, 1654);
    const put = (x: number, y: number, w: number, h: number) => {
      for (let i = x; i < x + w; i++) {
        const dy = Math.round(skew * (i - g.w / 2));
        for (let j = y; j < y + h; j++) g.d[(j + dy) * g.w + i] = 0;
      }
    };
    const top = 200;
    for (let i = 0; i < head; i++) put(200 + i * 40, 100, 14, 14);
    for (let i = 0; i <= rows.length; i++) put(150, top + i * ROW, 2000, 3);
    for (const x of [150, 1100, 2147]) put(x, top, 3, rows.length * ROW + 3);
    for (const [i, n] of rows.entries())
      for (let k = 0; k < n; k++) put(200 + k * 40, top + i * ROW + 22, 14, 14);
    return g;
  };
  const prepare = async (pages: Gray[]) => {
    const dir = await mkdtemp(join(tmpdir(), "gikai-grid-test-"));
    try {
      for (const [i, g] of pages.entries()) await writeFile(join(dir, `${i + 1}.pgm`), toPgm(g));
      return await prepareByGrid([{ file: dir, pages: pages.length }], pages.length, dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  /** 大きな×を引く */
  const crossOut = (g: Gray): Gray => {
    const d = { ...g, d: Uint8Array.from(g.d) };
    for (let y = 30; y < g.h - 30; y++) {
      const x = 40 + Math.round(((g.w - 90) * (y - 30)) / (g.h - 60));
      box(d, x, y, 4, 1);
      box(d, g.w - 5 - x, y, 4, 1);
    }
    return d;
  };
  const summary = draw(0, [1, 2, 0, 0, 0]);
  const expenditure = draw(0, [7, 0, 0, 0]);

  it("総括表・収入のページ・支出の総括表を見つけ、合計の行だけを切り出す（傾いたページでも）", async () => {
    for (const skew of [0, 0.006]) {
      const income = draw(3, [4, 4, 4, 8, 8, 5, 6], skew);
      // 1ページ目（表紙）と、支出の総括表より後ろは見ない
      const r = await prepare([summary, summary, income, expenditure, income]);
      expect([r.summary, r.expenditure, r.income, r.duplicates]).toEqual([2, 4, [3], []]);
      expect(r.bands.map((b) => [b.page, b.section])).toEqual([[3, 3]]);
      const band = fromPng(r.bands[0]?.total ?? Buffer.alloc(0));
      // 小計（四角5つ）と合計（6つ）の2行だけ。明細の行の四角は1つも入らない
      expect(marks(band)).toBe(5 + 6);
      expect(band.h).toBeGreaterThan(ROW * 2 - 10);
      expect(band.h).toBeLessThan(ROW * 2 + 30);
    }
  });

  it("合計の行のない途中のページは、小計の行だけを切り出す", async () => {
    const pages = [draw(3, [4, 8, 8, 5]), draw(3, [4, 4, 5, 6])];
    const r = await prepare([summary, summary, ...pages, expenditure]);
    expect(r.bands.map((b) => [b.page, marks(fromPng(b.total))])).toEqual([
      [3, 5],
      [4, 11],
    ]);
  });

  it("合計の行が分からないページは、帯を作らずに残す。総括表が2つあれば、もう1つも知らせる", async () => {
    const r = await prepare([summary, summary, summary, draw(3, [4, 4, 4, 4, 4]), expenditure]);
    expect([r.summary, r.duplicates, r.income, r.bands]).toEqual([2, [3], [4], []]);
    const twice = await prepare([summary, summary, expenditure, expenditure, expenditure]);
    expect([twice.expenditure, twice.duplicates]).toEqual([3, [4, 5]]);
  });

  it("もう1枚の総括表は、離れた最後のページでも知らせる（×を見つけられなかった訂正前のページを、黙って使わない）", async () => {
    const detail = draw(0, [8, 8, 8, 8]);
    const r = await prepare([summary, summary, expenditure, detail, detail, summary]);
    expect([r.summary, r.expenditure, r.duplicates]).toEqual([2, 3, [6]]);
    // はじめのほうのページになければ、収支の総括表とみない（ほかの解像度で見つかったときのために、もう1枚として残す）
    const late = await prepare([detail, detail, detail, detail, summary]);
    expect([late.summary, late.duplicates]).toEqual([0, [5]]);
  });

  it("合計の行の名前の欄に、名前らしいものが一緒に読めれば送らない", async () => {
    const g = draw(3, [4, 4, 4, 4, 6]);
    // 4行目：行の全体では四角5つ（この頁の小計）、名前の欄だけでは4つ（架空の名前）
    box(g, 1300, 200 + 3 * 60 + 22, 14, 14);
    const r = await prepare([summary, summary, g, expenditure]);
    expect([r.income, r.bands, r.refused]).toEqual([[3], [], [3]]);
  });

  it("小計の上の罫線が見つからなければ、明細の行が入るので送らない", async () => {
    const g = draw(3, [4, 4, 4, 8, 5, 6]);
    // 明細の最後の行（四角8つ）と小計の行（5つ）のあいだの罫線を消し、字の四角を1行分にまとめて読ませる
    for (let y = 200 + 4 * 60; y < 200 + 4 * 60 + 3; y++)
      for (let x = 153; x < 2147; x++) if (x < 1100 || x > 1102) g.d[y * g.w + x] = 255;
    for (let k = 0; k < 8; k++)
      for (let y = 0; y < 14; y++)
        for (let x = 0; x < 14; x++) g.d[(200 + 3 * 60 + 22 + y) * g.w + 200 + k * 40 + x] = 255;
    const r = await prepare([summary, summary, g, expenditure]);
    expect([r.income, r.bands, r.refused]).toEqual([[3], [], [3]]);
  });

  it("×で消されたページは使わず、訂正後のページを使う", async () => {
    const income = draw(3, [4, 4, 5, 6]);
    const r = await prepare([
      summary,
      crossOut(summary),
      summary,
      crossOut(income),
      income,
      crossOut(expenditure),
      expenditure,
    ]);
    expect(r).toMatchObject({ summary: 3, expenditure: 7, income: [5], duplicates: [] });
    expect(r.crossed).toEqual([2, 4, 6]);
    expect(r.bands.map((b) => b.page)).toEqual([5]);
  });

  it("ページを画像にできなければ失敗にする（ほかのページの読みが終わってから）", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gikai-grid-test-"));
    try {
      for (const [i, p] of [summary, summary, expenditure].entries())
        await writeFile(join(dir, `${i + 1}.pgm`), toPgm(p));
      // 4ページ目の画像がない
      await expect(prepareByGrid([{ file: dir, pages: 4 }], 4, dir)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("tesseract が落ちて読み直した画像の数を数える", async () => {
    const pages = [summary, summary, draw(3, [4, 4, 5, 6]), expenditure];
    expect((await prepare(pages)).ocrRetries).toBe(0);
    crash7.on = true;
    crash7.count = 0;
    try {
      const r = await prepare(pages);
      expect(crash7.count).toBeGreaterThan(0);
      expect(r.ocrRetries).toBe(crash7.count);
    } finally {
      crash7.on = false;
    }
  });

  it("支出の総括表がなければ 0", async () => {
    const r = await prepare([summary, summary, draw(3, [4, 5, 6])]);
    expect([r.summary, r.expenditure, r.bands.length]).toEqual([2, 0, 1]);
  });
});
