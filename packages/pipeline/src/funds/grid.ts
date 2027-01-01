/**
 * 報告書の PDF から、罫線を使って、総括表のページと合計の帯を作る（#78・決定事項43）。
 * 画像と OCR の道具を呼ぶ部分。何をどう見分けるかは image.ts（画像）と rows.ts（文字）。
 *
 * 読んだ文字は、見分けと位置のためだけに使い、保存も出力もしない（明細には個人の名前が載る）。
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  crop,
  crossedOut,
  deskew,
  despeckle,
  type Gray,
  horizontalRules,
  pad,
  parsePgm,
  type Rect,
  type Rule,
  skewOf,
  smooth,
  squeeze,
  toPng,
  verticalRules,
  withoutRules,
} from "./image.ts";
import { ocr, ocrPlain, type ReportPdf, renderGray } from "./ocr.ts";
import type { IncomeSection } from "./pages.ts";
import {
  DETAIL_HEADINGS,
  type GridPage,
  gridPage,
  hasName,
  type RowRead,
  readRow,
  sectionOf,
  singleRows,
  totalBand,
  totalLabel,
} from "./rows.ts";

/**
 * ページを見分けて、行を見つけるときの解像度。ふつうははじめの1つだけを使う。総括表が見つからないとき・照合が合わないとき・
 * OCR の道具が落ちたときだけ、次の解像度でも見分けて、結果を合わせる（combineGrids、build/funds.ts）。
 * 見出しの字が薄いページなどは、画像のわずかな違いや OCR の版の違いで、読めたり読めなかったりするため
 */
export const SURVEY_DPIS = [200, 205, 210] as const;
/** 行の名前を読み直すときの解像度 */
const FINE_DPI = 300;
/** 同時に見分けるページの数（GitHub Actions の実行環境の CPU の数） */
const AT_ONCE = 4;
/** 収支の総括表（その2）は、はじめのほうのページにある（訂正前のページが前に綴じてあることがある） */
const SUMMARY_WITHIN = 4;
/** 合計の帯を探す、表の終わりの行の数 */
const TAIL_ROWS = 4;
/** ページの端（高さに対する割合）にある線は、スキャンの影なので罫線とみない */
const EDGE = 0.02;
/** 表の行とみる高さの下限（インチ）。これより低いのは、二重の罫線のすき間など */
const MIN_ROW = 0.08;

interface Sheet {
  dpi: number;
  /** ×や斜線で全体が消されたページ（訂正前のページ） */
  crossed: boolean;
  /** 傾きを直した画像 */
  image: Gray;
  /** そこから罫線を消した画像（字を読むため） */
  text: Gray;
  rules: Rule[];
}

async function openSheet(pdf: ReportPdf, page: number, dpi: number, dir: string): Promise<Sheet> {
  const file = await renderGray(pdf, page, dpi, join(dir, `sheet-${page}-${dpi}`));
  const raw = parsePgm(await readFile(file));
  await rm(file, { force: true });
  const image = deskew(raw, skewOf(raw, dpi));
  const rules = horizontalRules(image, dpi).filter(
    (r) => r.y > image.h * EDGE && r.y2 < image.h * (1 - EDGE),
  );
  return { dpi, crossed: crossedOut(raw, dpi), image, text: withoutRules(image, dpi), rules };
}

/** 表の行（罫線と罫線のあいだ）。上から順 */
function rowRects(s: Sheet): Rect[] {
  const out: Rect[] = [];
  for (const [i, a] of s.rules.entries()) {
    const b = s.rules[i + 1];
    if (!b || b.y - a.y2 < s.dpi * MIN_ROW) continue;
    const x = Math.min(a.x1, b.x1);
    out.push({ x, y: a.y2, w: Math.max(a.x2, b.x2) - x, h: b.y - a.y2 });
  }
  return out;
}

const scale = (r: Rect, k: number): Rect => ({ x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k });
/** 行の名前の欄を、OCR で読みやすくする：細かい汚れを消し、字のあいだの空きを詰め、ぎざぎざをならす */
const legible = (g: Gray, dpi: number): Gray => smooth(squeeze(despeckle(g), dpi));
/** 罫線のふちを除く */
const inner = (r: Rect, dpi: number): Rect => {
  const m = dpi * 0.02;
  return { x: r.x + m, y: r.y, w: r.w - 2 * m, h: r.h };
};

export interface GridBand {
  page: number;
  section: IncomeSection;
  /** 合計の帯の画像（PNG） */
  total: Buffer;
}

export interface GridResult {
  /** 見つからなければ 0 */
  summary: number;
  expenditure: number;
  /** その2 か その13 らしいページがほかにもあるとき、そのページ。どちらを使うか決められないので、読まない */
  duplicates: number[];
  /** ×や斜線で全体が消されていて、使わないページ */
  crossed: number[];
  /** 収入の項目のページ（帯を作れなかったページも含む） */
  income: number[];
  bands: GridBand[];
  /**
   * 帯を送らないと決めたページ：明細の行とつながっているか、名前が載っているおそれがある。合わせた結果（combineGrids）では、
   * 解像度によって収入の項目が食い違ったページも入る
   */
  refused: number[];
  /** 解像度を変えて見分け直すと、判断が食い違ったページ（combineGrids）。どちらが正しいか決められないので、読まない */
  conflicts: number[];
  /** 運営者が使うページを決めた報告書で、見分けた結果と食い違い、読まずに止める理由（funds/confirmed-pages.ts） */
  stop?: string;
  /** tesseract が落ちて、分け方を変えて読み直した画像の数（記録に出す） */
  ocrRetries?: number;
}

/** 見分けた結果のうち、読むページと帯が同じか（同じなら、もう一度読んでも変わらない） */
export const gridKey = (g: GridResult): string =>
  JSON.stringify([g.summary, g.expenditure, g.bands.map((b) => [b.page, b.section])]);

/**
 * 解像度を変えて見分けた結果を合わせる。looks は見分けた順（はじめの解像度から）。はじめの回の判断がいつも先に立ち、
 * あとの回の順番は、はじめの回が見分けなかったページの帯を、どの回から取るかにだけ効く。
 * ほかの解像度は、はじめの見分けで読めなかっただけのページを補うために使い、歯止めを試し直すためには使わない：
 *   - 帯は、そのページをはじめて収入のページと見分けた回のものだけを使う。その回で帯を作れなかったページ（合計の行が分からない）は、
 *     ほかの回で帯ができても送らない（合計の行が分からないことが、名前の載る行を送らない歯止めになっている様式があるため）
 *   - どれかの回で帯を送らないとしたページ（refused）や、回によって収入の項目が食い違うページは、送らない（refused に入れる）
 *   - 総括表（ページごと送る）は、はじめの見分けで見つかればそれを使う。あとの回でだけ見つかったときは、2回以上でそろえば使う
 *   - 同じページの種類（×で消されたページ・総括表・収入のページ）が回によって食い違えば、conflicts（読まずに止める）
 *   - どれかの回で総括表らしいページがほかにもあれば、duplicates（読まずに止める）
 */
export function combineGrids(looks: readonly GridResult[]): GridResult {
  const [first, ...later] = looks;
  if (!first) throw new Error("見分けた結果がありません");
  const sorted = (xs: Iterable<number>) => [...new Set(xs)].sort((p, q) => p - q);
  const union = (f: (g: GridResult) => readonly number[]) => sorted(looks.flatMap(f));
  const roles = new Map<number, Set<string>>();
  const note = (page: number, role: string) => {
    if (page > 0) roles.set(page, (roles.get(page) ?? new Set()).add(role));
  };
  for (const g of looks) {
    for (const p of g.crossed) note(p, "crossed");
    for (const p of g.income) note(p, "income");
    note(g.summary, "summary");
    note(g.expenditure, "expenditure");
  }
  const conflicts = [...roles].filter(([, r]) => r.size > 1).map(([p]) => p);
  const sheet = (k: "summary" | "expenditure") => {
    const found = sorted(looks.map((g) => g[k]).filter((p) => p > 0));
    if (found.length > 1) conflicts.push(...found);
    if (first[k] > 0) return first[k];
    const p = found[0] ?? 0;
    return later.filter((g) => g[k] === p).length >= 2 ? p : 0;
  };
  const summary = sheet("summary");
  const expenditure = sheet("expenditure");
  // 収入の項目のページは、収支の総括表と支出の総括表のあいだにある（支出の総括表を見つけられなかった回では、後ろのページも入る）
  const between = (p: number) => p > summary && (expenditure === 0 || p < expenditure);
  const income = union((g) => g.income).filter(between);
  const split = income.filter(
    (p) =>
      new Set(looks.flatMap((g) => g.bands.filter((b) => b.page === p).map((b) => b.section)))
        .size > 1,
  );
  const refused = sorted([...union((g) => g.refused), ...split]).filter((p) => income.includes(p));
  const bands = income.flatMap((p) => {
    const band = looks.find((g) => g.income.includes(p))?.bands.find((b) => b.page === p);
    return band && !refused.includes(p) ? [band] : [];
  });
  return {
    summary,
    expenditure,
    duplicates: union((g) => g.duplicates),
    crossed: union((g) => g.crossed),
    income,
    bands,
    refused,
    conflicts: sorted([...union((g) => g.conflicts), ...conflicts]),
    ocrRetries: looks.reduce((n, g) => n + (g.ocrRetries ?? 0), 0),
  };
}

export async function prepareByGrid(
  pdf: ReportPdf,
  pages: number,
  dir: string,
  dpi: number = SURVEY_DPIS[0],
): Promise<GridResult> {
  let n = 0;
  const save = async (g: Gray) => {
    const file = join(dir, `grid-${dpi}-${n++}.png`);
    await writeFile(file, toPng(pad(g, 12)));
    return file;
  };
  const line = async (g: Gray, psm: "6" | "7") =>
    g.w < 8 || g.h < 8 ? "" : ocrPlain(await save(g), psm, { onRetry });
  /** ページの種類。見出しと、表のはじめの4行を読む */
  const kindOf = async (s: Sheet, rows: Rect[]) => {
    const bottom = Math.max(s.rules[0]?.y ?? 0, Math.round(dpi * 0.2));
    const head = await ocr(
      await save(crop(s.image, { x: 0, y: 0, w: s.image.w, h: bottom })),
      "6",
      { onRetry },
    );
    const names: string[] = [];
    const firsts = rows.slice(0, 4).map((r) => crop(s.text, inner(r, dpi)));
    for (const g of firsts) names.push(await line(g, "7"));
    const kind = gridPage(head, names);
    const known = kind.kind === "income" ? kind.section !== null : kind.kind !== "other";
    if (known || names.some((t) => DETAIL_HEADINGS.test(t))) return kind;
    // 分からなければ、字のあいだの空きを詰めて、もう1回読む。行の名前の右に点線（・・・）が続く様式があるので、左の3割だけも読む
    for (const g of firsts) {
      names.push(await line(legible(g, dpi), "7"));
      names.push(await line(legible(crop(g, { x: 0, y: 0, w: g.w * 0.3, h: g.h }), dpi), "7"));
    }
    return gridPage(head, names);
  };

  const out: GridResult = {
    summary: 0,
    expenditure: 0,
    duplicates: [],
    crossed: [],
    income: [],
    bands: [],
    refused: [],
    conflicts: [],
    ocrRetries: 0,
  };
  // tesseract が落ちて、分け方を変えて読み直した数
  const onRetry = () => {
    out.ocrRetries = (out.ocrRetries ?? 0) + 1;
  };
  // はじめに、全部のページの種類を見分ける。1ページ目は表紙（代表者などの氏名や住所が載る）なので見ない
  const kinds: (GridPage | "crossed")[] = [];
  let next = 2;
  let broken = false;
  const survey = async () => {
    while (next <= pages && !broken) {
      const page = next++;
      try {
        const s = await openSheet(pdf, page, dpi, dir);
        const rows = rowRects(s);
        kinds[page] = s.crossed
          ? "crossed"
          : rows.length < 2
            ? { kind: "other" }
            : await kindOf(s, rows);
      } catch (e) {
        // 1つが失敗したら、ほかの読みも残りのページに進まない
        broken = true;
        throw e;
      }
    }
  };
  // 1つが失敗しても、ほかの読みが終わるのを待ってから失敗にする（この後の読み直しや片付けと重ならないように）
  const done = await Promise.allSettled(Array.from({ length: AT_ONCE }, survey));
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;

  for (let page = 2; page <= pages; page++) {
    const kind = kinds[page] ?? { kind: "other" };
    if (kind === "crossed") {
      out.crossed.push(page);
      continue;
    }
    if (kind.kind === "summary") {
      // はじめのほうのページになければ、収支の総括表とみない。ほかの解像度で見つかったときのために、もう1枚として残す
      if (out.summary > 0 || page > SUMMARY_WITHIN) out.duplicates.push(page);
      else out.summary = page;
      continue;
    }
    if (out.summary === 0) continue;
    if (kind.kind === "expenditure") {
      if (out.expenditure > 0) out.duplicates.push(page);
      else out.expenditure = page;
      continue;
    }
    // 支出の総括表より後ろ（支出の明細・資産等）は、もう1枚の総括表（×を見つけられなかった訂正前のページなど）がないことだけを確かめる
    if (kind.kind !== "income" || out.expenditure > 0) continue;
    out.income.push(page);

    const s = await openSheet(pdf, page, dpi, dir);
    const rows = rowRects(s);
    const tail = rows.slice(-TAIL_ROWS);
    let fine: Sheet | null = null;
    /** いちばん左の広い欄（行の名前） */
    const labelOf = (r: Rect): Rect => {
      const right =
        verticalRules(s.image, r, dpi).find((x) => x - r.x > dpi * 1.2 && x < r.x + r.w - dpi) ??
        r.x + r.w;
      return inner({ ...r, w: right - r.x }, dpi);
    };
    const reads: RowRead[] = [];
    for (const r of tail) {
      const whole = await line(crop(s.text, inner(r, dpi)), "7");
      const labels: string[] = [];
      // 行の名前が読めなければ、いちばん左の広い欄（行の名前）だけを、何通りかに読む
      if (totalLabel(whole) === null) {
        fine ??= await openSheet(pdf, page, FINE_DPI, dir);
        const at = labelOf(r);
        const big = scale(at, FINE_DPI / dpi);
        labels.push(
          await line(legible(crop(s.text, at), dpi), "7"),
          await line(legible(crop(s.text, at), dpi), "6"),
          await line(crop(s.text, at), "7"),
          await line(crop(s.image, at), "7"),
          await line(legible(crop(fine.text, big), FINE_DPI), "7"),
          await line(crop(fine.text, big), "6"),
        );
      }
      reads.push(readRow(whole, labels));
    }
    const band = totalBand(reads);
    const from = band && tail[band.from];
    const to = band && tail[band.to];
    const section = sectionOf(kind.section, band?.under ?? false);
    if (!from || !to || section === null) continue;
    // 明細の行とつながっていないか：行の高さと、行の名前の欄をもう一度読んだ字で確かめる。どちらかがおかしければ送らない
    const picked = tail.slice(band.from, band.to + 1);
    const heights = (rs: readonly Rect[]) => rs.map((r) => r.h);
    if (!singleRows(heights(picked), heights(rows.filter((r) => !picked.includes(r))), dpi)) {
      out.refused.push(page);
      continue;
    }
    let named = false;
    for (const r of picked) {
      const label = crop(s.text, labelOf(r));
      if (hasName([await line(legible(label, dpi), "6"), await line(label, "6")])) named = true;
    }
    if (named) {
      out.refused.push(page);
      continue;
    }
    const rect = { x: from.x, y: from.y, w: Math.max(from.w, to.w), h: to.y + to.h - from.y };
    out.bands.push({ page, section, total: toPng(pad(crop(s.image, rect), 8)) });
  }
  return out;
}
