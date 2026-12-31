import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Party } from "@gikai-lens/schema";
import { describe, expect, it } from "vitest";
import {
  joinSubsidyTables,
  PARTY_SUBSIDIES_FILE,
  PARTY_SUBSIDIES_SOURCE,
  PartySubsidiesFile,
  parseSubsidyBreakdown,
  parseSubsidySummary,
  partySubsidiesFrom,
} from "../src/sources/soumu-party-subsidies.ts";
import type { PdfGlyph, PdfPage } from "../src/util/pdf.ts";

const SIZE = 10;
/** 文字を右端（right）か左端（x）で置く。全角は10、半角は5の幅 */
const w = (ch: string) => (/[\x20-\x7e]/.test(ch) ? SIZE / 2 : SIZE);
function put(out: PdfGlyph[], text: string, y: number, at: { x?: number; right?: number }): void {
  let x = at.x ?? (at.right ?? 0) - [...text].reduce((n, c) => n + w(c), 0);
  for (const c of text) {
    out.push({ text: c, x, y, width: w(c), size: SIZE });
    x += w(c);
  }
}
const fmt = (n: number) => n.toLocaleString("en-US");
type Cell = number | string;
const text = (v: Cell) => (typeof v === "number" ? fmt(v) : v);

const SUM_EDGES = [200, 300, 400, 500, 600, 700, 800];
function summaryPage(rows: [string, Cell[]][], o: { head?: string[]; year?: number } = {}) {
  const g: PdfGlyph[] = [];
  const era = o.year ?? 7;
  put(g, "本部及び支部における政党交付金等の状況（純計）", 900, { x: 10 });
  put(g, `令和${era}年分`, 880, { x: 10 });
  put(g, "（単位:千円）", 880, { right: 800 });
  const head = o.head ?? [
    `R${era}年交付`,
    `R${era - 1}年末`,
    "支出の総額",
    "経常経費",
    "政治活動費",
    `R${era}年末`,
    "運用果実",
  ];
  head.forEach((h, i) => {
    if (i === 0) {
      put(g, `R${era}年に`, 865, { right: SUM_EDGES[0] });
      put(g, "交付された", 850, { right: SUM_EDGES[0] });
    } else put(g, h, 850, { right: SUM_EDGES[i] });
  });
  rows.forEach(([name, cells], r) => {
    const y = 820 - r * 20;
    put(g, name, y, { x: 10 });
    cells.forEach((v, i) => {
      // 「不明」は少し上に置かれ、下に「-」が重なっている
      if (v === "不明") put(g, "不明", y + 5, { right: SUM_EDGES[i] });
      put(g, v === "不明" ? "-" : text(v), y, { right: SUM_EDGES[i] });
    });
  });
  return [{ width: 1000, height: 1000, glyphs: g }] satisfies PdfPage[];
}

const ROWS: [string, Cell[]][] = [
  ["架空の党", [1000, 500, 1200, 700, 500, 301, 1]],
  ["見本党", [2000, "-", 1500, 1500, "-", 400, "-"]],
  ["例示の会", ["-", "不明", "不明", "不明", "不明", "不明", "-"]],
  ["合計", [3000, 500, 2700, 2200, 500, 701, 1]],
];
const GAPS = { 見本党: 100 };

const COLS = [
  "人件費",
  "光熱水費",
  "消耗品費",
  "事務所費",
  "計",
  "組織活動費",
  "選挙関係費",
  "発行事業費",
  "宣伝事業費",
  "開催事業費",
  "事業費",
  "計",
  "調査研究費",
  "寄附金",
  "その他の",
  "計",
  "合計",
];
const EDGES = COLS.map((_, i) => 260 + i * 80);
type Block = { name: string; hq: Cell[]; branch: Cell[]; both: Cell[] };
function breakdownPage(blocks: Block[], cols = COLS, unknownUp = 0) {
  const g: PdfGlyph[] = [];
  put(g, "政党交付金等による支出の内訳", 1900, { x: 10 });
  put(g, "（単位:千円）", 1880, { right: EDGES.at(-1) });
  cols.forEach((c, i) => {
    put(g, c, 1850, { right: EDGES[i] });
  });
  let y = 1800;
  for (const b of blocks) {
    for (const [label, cells] of [
      ["本部", b.hq],
      ["支部計", b.branch],
      ["合計", b.both],
    ] as const) {
      put(g, label, y, { x: 140 });
      if (label === "支部計") put(g, b.name, y, { x: 10 });
      cells.forEach((v, i) => {
        if (v === "不明" && unknownUp > 0) {
          put(g, "不明", y + unknownUp, { right: EDGES[i] });
          put(g, "-", y, { right: EDGES[i] });
        } else if (v !== "") put(g, text(v), y, { right: EDGES[i] });
      });
      y -= 20;
    }
  }
  return [{ width: 1700, height: 2000, glyphs: g }] satisfies PdfPage[];
}
/** 人件費・事務所費・宣伝事業費・調査研究費だけの行（ほかは空欄） */
const line = (a: number, b: number, c: number, d: number): Cell[] =>
  a + b + c + d === 0
    ? COLS.map(() => "")
    : [a, "", "", b, a + b, "", "", "", c, "", "", c, d, "", "", c + d, a + b + c + d];
const full = (xs: Cell[]) => xs.map((x) => (x === "" ? 0 : x));
const UNKNOWN: Cell[] = COLS.map((_, i) => (i === 0 || i === 4 || i >= 15 ? "不明" : ""));
const BLOCKS: Block[] = [
  {
    name: "架空の党",
    hq: line(400, 100, 300, 0),
    branch: line(200, 0, 150, 50),
    both: line(600, 100, 450, 50),
  },
  { name: "見本党", hq: line(1500, 0, 0, 0), branch: line(0, 0, 0, 0), both: line(1500, 0, 0, 0) },
  { name: "例示の会", hq: UNKNOWN, branch: line(0, 0, 0, 0), both: UNKNOWN },
  {
    name: "合　計",
    hq: line(1900, 100, 300, 0),
    branch: line(200, 0, 150, 50),
    both: full(line(2100, 100, 450, 50)),
  },
];

describe("政党交付金の概要の表", () => {
  it("党ごとの数を読む。「-」は0、「不明」は null にし、残高が合わない確かめ済みの党は差を記録する", () => {
    const rows = parseSubsidySummary(summaryPage(ROWS), 2025, GAPS);
    expect(rows.map((r) => r.name)).toEqual(["架空の党", "見本党", "例示の会"]);
    expect(rows[0]).toMatchObject({
      received: 1000,
      fundStart: 500,
      spent: 1200,
      fundEnd: 301,
      gap: 0,
    });
    expect(rows[1]).toMatchObject({ fundStart: 0, activity: 0, gap: 100 });
    expect(rows[2]).toMatchObject({ received: 0, fundStart: null, spent: null, gap: null });
  });

  it("確かめていない残高の差・合わない合計・違う年・入れ替わった列では止める", () => {
    expect(() => parseSubsidySummary(summaryPage(ROWS), 2025)).toThrow("計算と 100 千円違う");
    const wrong = structuredClone(ROWS);
    (wrong[3] as [string, Cell[]])[1][0] = 3100;
    expect(() => parseSubsidySummary(summaryPage(wrong), 2025, GAPS)).toThrow("合わない");
    expect(() => parseSubsidySummary(summaryPage(ROWS), 2024, GAPS)).toThrow("令和6年分");
    const head = ["", "R6年末", "支出の総額", "政治活動費", "経常経費", "R7年末", "運用果実"];
    expect(() => parseSubsidySummary(summaryPage(ROWS, { head }), 2025, GAPS)).toThrow("経常経費");
  });
});

describe("「不明」の字の位置がずれているとき", () => {
  it("黙って 0 にせず、止める", () => {
    expect(() => parseSubsidyBreakdown(breakdownPage(BLOCKS, COLS, 5))).toThrow("「不明」は");
    // 1行目の党の「不明」は、読む範囲の外（見出しの側）に出る
    const first = structuredClone(ROWS);
    (first[0] as [string, Cell[]])[1][6] = "不明";
    expect(() => parseSubsidySummary(summaryPage(first), 2025, GAPS)).toThrow("「不明」は");
  });
});

describe("支出の内訳の表", () => {
  it("空欄をとばさずに、数を列の位置で項目に入れる", () => {
    const blocks = parseSubsidyBreakdown(breakdownPage(BLOCKS));
    expect(blocks.map((b) => b.name)).toEqual(["架空の党", "見本党", "例示の会"]);
    expect(blocks[0]?.both).toMatchObject({
      personnel: 600,
      supplies: 0,
      office: 100,
      publicity: 450,
      research: 50,
    });
    expect(blocks[1]?.branch.total).toBe(0);
    expect(blocks[2]?.both).toMatchObject({ personnel: null, total: null, utilities: 0 });
  });

  it("本部と支部の計が合わない・見出しの列が入れ替わったときは止める", () => {
    const wrong = structuredClone(BLOCKS);
    (wrong[0] as Block).branch = line(210, 0, 150, 40);
    expect(() => parseSubsidyBreakdown(breakdownPage(wrong))).toThrow("合わない");
    const cols = [...COLS];
    [cols[5], cols[6]] = [cols[6] as string, cols[5] as string];
    expect(() => parseSubsidyBreakdown(breakdownPage(BLOCKS, cols))).toThrow("組織活動費");
  });

  it("2つの資料の支出が違うときは止める", () => {
    const summary = parseSubsidySummary(summaryPage(ROWS), 2025, GAPS);
    const blocks = parseSubsidyBreakdown(breakdownPage(BLOCKS));
    expect(joinSubsidyTables(summary, blocks)).toHaveLength(3);
    const [first, ...rest] = summary;
    if (!first) throw new Error("行がない");
    expect(() => joinSubsidyTables([{ ...first, spent: 1201 }, ...rest], blocks)).toThrow("違う");
    expect(() => joinSubsidyTables(rest, blocks)).toThrow("党の並び");
  });
});

describe("置いてある表（data/reference/party-subsidies.json）", () => {
  const file = PartySubsidiesFile.parse(
    JSON.parse(readFileSync(join(import.meta.dirname, "../../..", PARTY_SUBSIDIES_FILE), "utf8")),
  );

  it("内訳・本部と支部・繰り越しの計算が、丸めの範囲で合う", () => {
    const n = (x: number | null) => x ?? 0;
    for (const p of file.parties) {
      for (const s of [p.headquarters, p.branches, p.both]) {
        const sum = Object.values(s.items).reduce<number>((a, x) => a + n(x), 0);
        if (s.total !== null) expect(Math.abs(sum - s.total), p.name).toBeLessThanOrEqual(7);
      }
      expect(p.both.total, p.name).toBe(p.spent);
      if (p.both.total !== null)
        expect(
          Math.abs(n(p.headquarters.total) + n(p.branches.total) - p.both.total),
          p.name,
        ).toBeLessThanOrEqual(1.5);
      if (p.gap === null) continue;
      const left = n(p.received) + n(p.fundStart) + n(p.fundYield) - n(p.spent) - n(p.fundEnd);
      expect(Math.abs(left - p.gap), p.name).toBeLessThanOrEqual(2.5);
    }
  });

  it("いまの設定の資料で、いまの政党と名前で結び付く（名前が変わった党も）", () => {
    expect(file.year).toBe(PARTY_SUBSIDIES_SOURCE.year);
    expect(file.summary.fileUrl).toBe(PARTY_SUBSIDIES_SOURCE.summary.fileUrl);
    const renamed = file.parties.find((p) => p.name === "れいわ新選組");
    const parties = [{ id: "party-x", name: "いのちの党" }] as Party[];
    const { partySubsidies, sources } = partySubsidiesFrom(file, parties);
    expect(partySubsidies.parties.filter((p) => p.partyId !== null)).toEqual([
      { ...renamed, partyId: "party-x" },
    ]);
    expect(sources.map((s) => s.id)).toEqual([
      partySubsidies.sourceId,
      partySubsidies.breakdownSourceId,
    ]);
  });
});
