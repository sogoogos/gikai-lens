/**
 * 総務省「政党交付金使途等報告書等の概要」と、その説明資料「政党交付金等による支出の内訳」（決定事項75）。
 *
 * - 取得は運営者が年に1回（9月末の公表のあと）行い（pnpm data:fetch:party-subsidies）、data/reference/party-subsidies.json に置く。
 *   夜間の取り込みでは取得しない
 * - 利用条件：公共データ利用規約（第1.0版）。出典を書き、加工したことを示す
 * - 政党の本部と支部の合計だけを使い、支部ごとの報告書や支出の相手は読まない
 */
import {
  HttpUrl,
  IsoDate,
  type Party,
  PartySubsidies,
  type Source,
  SUBSIDY_ITEMS,
  type SubsidyItem,
  type SubsidySpending,
} from "@gikai-lens/schema";
import { z } from "zod";
import type { PdfGlyph, PdfPage } from "../util/pdf.ts";
import { SOUMU } from "./soumu-election.ts";

const FILE = (id: string) => `https://www.soumu.go.jp/main_content/${id}.pdf`;
export const PARTY_SUBSIDIES_SOURCE = {
  publisher: SOUMU.publisher,
  licenseId: "pdl-1.0",
  year: 2025,
  /** 2つの PDF へのリンクがあるページ（人が読む出典のリンク） */
  pageUrl: "https://www.soumu.go.jp/menu_news/s-news/01gyosei18_02000210.html",
  summary: { title: "令和7年分政党交付金使途等報告書等の概要", fileUrl: FILE("001091774") },
  breakdown: {
    title: "令和7年分政党交付金使途等報告書等の公表に伴う説明資料",
    fileUrl: FILE("001091775"),
  },
  /**
   * 残高が計算と合わないことを、資料の画像で確かめた党と、その差（千円）。資料の凡例に「政党助成法第33条第2項に基づく
   * 政党交付金の返還が行われた場合」などは一致しないことがあるとあり、図の「返還額 29（百万円）」と、この差の合計が合う
   */
  knownGaps: { 日本維新の会: 28_517 },
} as const;
export const PARTY_SUBSIDIES_FILE = "data/reference/party-subsidies.json";
const SOURCE_ID = "src-soumu-party-subsidies";
const BREAKDOWN_SOURCE_ID = "src-soumu-party-subsidies-breakdown";

/**
 * 報告書を出したあとに名前が変わった党（資料の名前 → いまの名前）。
 * 「れいわ新選組」は2026年8月6日に「いのちの党」に名称を変更（同じ資料の注※1）
 */
const RENAMED: ReadonlyMap<string, string> = new Map([["れいわ新選組", "いのちの党"]]);

const FilePart = z.strictObject({
  title: z.string().min(1),
  fileUrl: HttpUrl,
  /** 取得した PDF の sha256 */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
const Row = PartySubsidies.shape.parties.element.omit({ partyId: true });
export type SubsidyRow = z.infer<typeof Row>;
export const PartySubsidiesFile = z.strictObject({
  publisher: z.string().min(1),
  licenseId: z.literal(PARTY_SUBSIDIES_SOURCE.licenseId),
  pageUrl: HttpUrl,
  retrievedAt: IsoDate,
  year: PartySubsidies.shape.year,
  summary: FilePart,
  breakdown: FilePart,
  parties: z.array(Row).min(1),
});
export type PartySubsidiesFile = z.infer<typeof PartySubsidiesFile>;

const fail = (message: string): never => {
  throw new Error(`政党交付金：${message}`);
};

// ---------------------------------------------------------------- 表の字の並び

interface Word {
  text: string;
  x: number;
  right: number;
}
interface Line {
  y: number;
  words: Word[];
}

const squash = (s: string) => s.normalize("NFKC").replace(/\s/g, "");

/** 字を行に分け、行の中で、すき間の空いた所で区切る（gap は字の大きさに対する割合） */
function linesOf(page: PdfPage, gap = 0.6): Line[] {
  const glyphs = page.glyphs.filter((g) => squash(g.text) !== "").sort((a, b) => b.y - a.y);
  const rows: PdfGlyph[][] = [];
  for (const g of glyphs) {
    const row = rows.at(-1);
    if (row?.[0] && Math.abs(row[0].y - g.y) < g.size * 0.4) row.push(g);
    else rows.push([g]);
  }
  return rows.map((row) => {
    const words: Word[] = [];
    for (const g of row.sort((a, b) => a.x - b.x)) {
      const last = words.at(-1);
      const right = g.x + g.width;
      if (last && g.x - last.right < g.size * gap) {
        last.text += squash(g.text);
        last.right = right;
      } else words.push({ text: squash(g.text), x: g.x, right });
    }
    return { y: row[0]?.y ?? 0, words };
  });
}

const DASH = /^[-－―ー–—]$/;
/** 「13,162,429」→ 13162429、「-」→ 0、「不明」→ null。ほかの字は止める */
function amount(text: string, where: string): number | null {
  if (DASH.test(text)) return 0;
  if (text === "不明") return null;
  if (!/^\d{1,3}(,\d{3})*$/.test(text)) return fail(`${where}の金額が読めない`);
  return Number(text.replaceAll(",", ""));
}

/** 資料は千円未満を四捨五入しているので、n 個の数の和は n×0.5＋0.5 までずれる */
function same(sum: number, stated: number | null, terms: number, where: string): void {
  if (stated === null) return;
  if (Math.abs(sum - stated) > terms * 0.5 + 0.5)
    fail(`${where}：足した額（${sum}）が、資料の額（${stated}）と合わない`);
}
/** 表の中の「不明」の字の数と、読んだ null の数が同じこと（字の位置がずれた「不明」を、黙って 0 にしない） */
function sameUnknowns(lines: readonly Line[], read: readonly (number | null)[], where: string) {
  const stated = lines.reduce(
    (n, l) =>
      n +
      l.words
        .map((w) => w.text)
        .join("")
        .split("不明").length -
      1,
    0,
  );
  const found = read.filter((x) => x === null).length;
  if (stated !== found)
    fail(`${where}の「不明」は${stated}か所あるのに、読めたのは${found}か所。資料の画像で確かめる`);
}
const add = (xs: readonly (number | null)[]) => xs.reduce<number>((n, x) => n + (x ?? 0), 0);

// ---------------------------------------------------------------- 概要の表（交付額・基金・支出の総額）

const SUMMARY_KEYS = [
  "received",
  "fundStart",
  "spent",
  "running",
  "activity",
  "fundEnd",
  "fundYield",
] as const;
type SummaryRow = Record<(typeof SUMMARY_KEYS)[number], number | null> & {
  name: string;
  gap: number | null;
};

/** 「本部及び支部における政党交付金等の状況（純計）」の、その年分の表（ページの最初の表） */
export function parseSubsidySummary(
  pages: readonly PdfPage[],
  year: number,
  knownGaps: Readonly<Record<string, number>> = {},
): SummaryRow[] {
  const era = year - 2018;
  const page =
    pages.find((p) =>
      linesOf(p).some((l) =>
        squash(l.words.map((w) => w.text).join("")).includes(
          "本部及び支部における政党交付金等の状況(純計)",
        ),
      ),
    ) ?? fail("概要に「本部及び支部における政党交付金等の状況（純計）」の表がない");
  const lines = linesOf(page);
  const text = (l: Line) => l.words.map((w) => w.text).join("");
  const from = lines.findIndex((l) => text(l).startsWith(`令和${era}年分`));
  if (from < 0 || !text(lines[from] as Line).includes("単位:千円"))
    fail(`概要に、令和${era}年分（単位：千円）の表がない`);
  const to = lines.findIndex((l, i) => i > from && text(l).startsWith("合計"));
  const total = lines[to] ?? fail("概要の表に「合計」の行がない");
  const edges = total.words.slice(1).map((w) => w.right);
  if (edges.length !== SUMMARY_KEYS.length) fail(`概要の表の列が7つでない（${edges.length}）`);
  // 見出し：列の順が変わっていないか
  const head = lines.slice(from + 1, to).filter((l) => !/\d,\d{3}/.test(text(l)));
  const headText = edges.map((right, i) =>
    head
      .flatMap((l) => l.words)
      .filter((w) => {
        const mid = (w.x + w.right) / 2;
        return (
          mid < right + 4 && mid > (i === 0 ? (total.words[0]?.right ?? 0) : (edges[i - 1] ?? 0))
        );
      })
      .map((w) => w.text)
      .join(""),
  );
  const expected = [
    `R${era}年に交付された`,
    `R${era - 1}年末`,
    "支出の総額",
    "経常経費",
    "政治活動費",
    `R${era}年末`,
    "運用果実",
  ];
  expected.forEach((x, i) => {
    if (!headText[i]?.includes(x)) fail(`概要の表の${i + 1}列目が「${x}」でない`);
  });
  // 行：名前の字の高さで決める。「不明」の字は、名前より少し上に置かれていて、下に「-」が重なっている
  const nameRight = total.words[0]?.right ?? 0;
  const firstRow = lines.findIndex((l, i) => i > from && /\d,\d{3}/.test(text(l)));
  const nameLines = lines.slice(firstRow, to + 1).filter((l) => (l.words[0]?.x ?? 0) < nameRight);
  const read = (line: Line): Omit<SummaryRow, "gap"> => {
    const name = line.words[0]?.text ?? "";
    const nearest = (y: number) =>
      nameLines.reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a));
    const words = lines
      .slice(firstRow, to + 1)
      .filter((l) => nearest(l.y) === line)
      .flatMap((l) => (l === line ? l.words.slice(1) : l.words));
    const cells = edges.map((right, i) =>
      words
        .filter((w) => w.right <= right + 12 && w.right > (edges[i - 1] ?? nameRight) + 12)
        .sort((a, b) => a.x - b.x)
        .map((w) => w.text)
        .join(""),
    );
    const out = cells.map((t) =>
      amount(t.replace(/^(不明)[-－―ー–—]$/, "$1"), `概要の表の「${name}」`),
    );
    return {
      name,
      ...(Object.fromEntries(SUMMARY_KEYS.map((k, i) => [k, out[i] ?? null])) as Record<
        (typeof SUMMARY_KEYS)[number],
        number | null
      >),
    };
  };
  const rows = nameLines.slice(0, -1).map(read);
  const sum = read(total);
  sameUnknowns(
    lines.slice(from, to + 1),
    [...rows, sum].flatMap((r) => SUMMARY_KEYS.map((k) => r[k])),
    "概要の表",
  );
  for (const k of SUMMARY_KEYS)
    same(add(rows.map((r) => r[k])), sum[k], rows.length, `概要の「合計」（${k}）`);
  const out = rows.map((r) => {
    same(add([r.running, r.activity]), r.spent, 2, `概要の「${r.name}」の支出`);
    if ([r.received, r.fundStart, r.spent, r.fundEnd, r.fundYield].includes(null))
      return { ...r, gap: null };
    // 交付額＋前年末の残高−支出＋運用果実＝年末の残高
    const gap = add([r.received, r.fundStart, r.fundYield]) - (r.spent ?? 0) - (r.fundEnd ?? 0);
    if (Math.abs(gap) <= 2.5) return { ...r, gap: 0 };
    if (knownGaps[r.name] !== gap)
      fail(`概要の「${r.name}」の残高が、計算と ${gap} 千円違う。資料の画像で確かめる`);
    return { ...r, gap };
  });
  return out;
}

// ---------------------------------------------------------------- 説明資料の表（支出の内訳）

/** 説明資料の列。計の列（running・business・activity・total）は、読んだ数の確かめに使う */
const COLUMNS = [
  ["personnel", "人件費"],
  ["utilities", "光熱水費"],
  ["supplies", "消耗品費"],
  ["office", "事務所費"],
  ["running", "計"],
  ["organization", "組織活動費"],
  ["election", "選挙関係費"],
  ["publication", "発行事業費"],
  ["publicity", "宣伝事業費"],
  ["fundraising", "開催事業費"],
  ["otherBusiness", "事業費"],
  ["business", "計"],
  ["research", "調査研究費"],
  ["donation", "寄附金"],
  ["other", "その他の"],
  ["activity", "計"],
  ["total", "合計"],
] as const;
type ColumnKey = (typeof COLUMNS)[number][0];
type Cells = Record<ColumnKey, number | null>;
interface Block {
  name: string;
  hq: Cells;
  branch: Cells;
  both: Cells;
}

const RUNNING: readonly SubsidyItem[] = ["personnel", "utilities", "supplies", "office"];
const BUSINESS: readonly SubsidyItem[] = [
  "publication",
  "publicity",
  "fundraising",
  "otherBusiness",
];

export function parseSubsidyBreakdown(pages: readonly PdfPage[]): Block[] {
  const plain = (l: Line) => l.words.map((w) => w.text).join("");
  const page =
    pages.find((p) => {
      const t = linesOf(p).map(plain);
      return t.includes("政党交付金等による支出の内訳") && t.some((x) => x.includes("単位:千円"));
    }) ?? fail("説明資料に「政党交付金等による支出の内訳」（単位：千円）の表がない");
  const lines = linesOf(page);
  // 行の名前（「本部」「支部計」「合計」「構成比」）の列は、「支部計」の字の位置で決める
  const branchWords = lines.flatMap((l) => l.words.filter((w) => w.text.endsWith("支部計")));
  if (branchWords.length === 0) fail("説明資料の表に「支部計」の行がない");
  const labelRight = Math.max(...branchWords.map((w) => w.right)) + 2;
  const labelLeft = Math.min(...branchWords.filter((w) => w.text === "支部計").map((w) => w.x)) - 2;
  const parts = lines.map((l) => ({
    y: l.y,
    name: l.words.filter((w) => w.x < labelLeft),
    label: l.words
      .filter((w) => w.x >= labelLeft && w.right <= labelRight)
      .map((w) => w.text)
      .join(""),
    cells: l.words.filter((w) => w.x > labelRight),
    all: plain(l),
  }));
  // 「合　計」のブロックの「合　計」の行は、17の列の全部に数がある
  const sumLine = parts.findLast((p) => p.label === "合計") ?? fail("説明資料の表に合計の行がない");
  const edges = sumLine.cells.map((w) => w.right);
  if (edges.length !== COLUMNS.length) fail(`説明資料の表の列が17でない（${edges.length}）`);
  const first = parts.findIndex((p) => p.label === "本部");
  // 見出し：列の順が変わっていないか
  const glyphs = page.glyphs.filter((g) => g.y > (parts[first]?.y ?? 0) + g.size * 0.5);
  COLUMNS.forEach(([, label], i) => {
    const left = i === 0 ? labelRight : (edges[i - 1] ?? 0);
    const text = squash(
      glyphs
        .filter((g) => g.x >= left - 2 && g.x + g.width / 2 < (edges[i] ?? 0) + 4)
        .sort((a, b) => (Math.abs(a.y - b.y) > 3 ? b.y - a.y : a.x - b.x))
        .map((g) => g.text)
        .join(""),
    );
    if (!text.includes(label)) fail(`説明資料の表の${i + 1}列目が「${label}」でない`);
  });
  const read = (p: (typeof parts)[number], where: string): Cells => {
    const out = new Map<ColumnKey, number | null>();
    for (const w of p.cells) {
      const i = edges.findIndex((e) => Math.abs(e - w.right) < 8);
      const key = COLUMNS[i]?.[0];
      if (!key || out.has(key)) return fail(`説明資料の${where}の行の列が合わない`);
      out.set(key, amount(w.text, `説明資料の${where}`));
    }
    // 空欄は 0（その項目の支出がない）
    return Object.fromEntries(
      COLUMNS.map(([k]) => [k, out.get(k) ?? (out.has(k) ? null : 0)]),
    ) as Cells;
  };
  const blocks: Block[] = [];
  let at = first;
  while (at >= 0 && at < parts.length) {
    const end = parts.findIndex((p, i) => i > at && p.label === "合計");
    const rows = parts.slice(at, end + 1);
    const branch = rows.filter((p) => p.label === "支部計");
    if (end < 0 || branch.length !== 1 || rows.filter((p) => p.label === "本部").length !== 1)
      return fail("説明資料の表の行の並び（本部・支部計・合計）が違う");
    const name = rows
      .flatMap((p) => p.name)
      .map((w) => w.text)
      .join("")
      .replace(/※\d+/g, "");
    blocks.push({
      name,
      hq: read(rows[0] as (typeof parts)[number], `「${name}」の本部`),
      branch: read(branch[0] as (typeof parts)[number], `「${name}」の支部計`),
      both: read(rows.at(-1) as (typeof parts)[number], `「${name}」の合計`),
    });
    at = parts.findIndex((p, i) => i > end && p.label === "本部");
  }
  const sum = blocks.pop();
  if (sum?.name !== "合計") return fail("説明資料の表の最後が「合計」でない");
  sameUnknowns(
    lines.slice(0, parts.indexOf(sumLine) + 1),
    [...blocks, sum].flatMap((b) => [b.hq, b.branch, b.both].flatMap((c) => Object.values(c))),
    "説明資料の表",
  );
  for (const b of [...blocks, sum])
    for (const [where, c] of [
      [`「${b.name}」の本部`, b.hq],
      [`「${b.name}」の支部計`, b.branch],
      [`「${b.name}」の合計`, b.both],
    ] as const) {
      same(add(RUNNING.map((k) => c[k])), c.running, 4, `${where}の経常経費`);
      same(add(BUSINESS.map((k) => c[k])), c.business, 4, `${where}の事業費`);
      const rest = [c.organization, c.election, c.business, c.research, c.donation, c.other];
      same(add(rest), c.activity, 6, `${where}の政治活動費`);
      same(add([c.running, c.activity]), c.total, 2, `${where}の計`);
    }
  for (const [k] of COLUMNS) {
    for (const b of blocks)
      same(add([b.hq[k], b.branch[k]]), b.both[k], 2, `「${b.name}」の本部と支部（${k}）`);
    same(
      add(blocks.map((b) => b.both[k])),
      sum.both[k],
      blocks.length,
      `説明資料の「合計」（${k}）`,
    );
  }
  return blocks;
}

/** 2つの表を党ごとに合わせる。支出の総額・経常経費・政治活動費が、2つの資料で同じことを確かめる */
export function joinSubsidyTables(summary: SummaryRow[], breakdown: Block[]): SubsidyRow[] {
  const byName = new Map(breakdown.map((b) => [b.name, b]));
  if (byName.size !== summary.length || summary.some((s) => !byName.has(s.name)))
    fail("概要と説明資料で、党の並びが違う");
  const spending = (c: Cells): SubsidySpending => ({
    items: Object.fromEntries(SUBSIDY_ITEMS.map((k) => [k, c[k]])) as SubsidySpending["items"],
    total: c.total,
  });
  return summary.map((s) => {
    const b = byName.get(s.name) as Block;
    if (s.spent !== b.both.total || s.running !== b.both.running || s.activity !== b.both.activity)
      fail(`「${s.name}」の支出が、概要と説明資料で違う`);
    return {
      ...s,
      headquarters: spending(b.hq),
      branches: spending(b.branch),
      both: spending(b.both),
    };
  });
}

/** data/reference/party-subsidies.json から、データセットに入れる分と出典を作る（いまの政党と、名前で結び付ける） */
export function partySubsidiesFrom(
  file: PartySubsidiesFile,
  parties: readonly Party[],
): { partySubsidies: PartySubsidies; sources: Source[] } {
  const idOf = new Map(parties.map((p) => [p.name, p.id]));
  const source = (id: string, part: PartySubsidiesFile["summary"]): Source => ({
    id,
    url: part.fileUrl,
    pageUrl: file.pageUrl,
    title: part.title,
    publisher: file.publisher,
    retrievedAt: file.retrievedAt,
    licenseId: file.licenseId,
  });
  return {
    partySubsidies: {
      year: file.year,
      sourceId: SOURCE_ID,
      breakdownSourceId: BREAKDOWN_SOURCE_ID,
      parties: file.parties.map(({ name, ...rest }) => ({
        name,
        partyId: idOf.get(name) ?? idOf.get(RENAMED.get(name) ?? "") ?? null,
        ...rest,
      })),
    },
    sources: [source(SOURCE_ID, file.summary), source(BREAKDOWN_SOURCE_ID, file.breakdown)],
  };
}
