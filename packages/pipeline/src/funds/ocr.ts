/**
 * 収支報告書の PDF（紙をスキャンした画像）を、手元の道具で画像にして読む（#78・決定事項31）。
 *   pdftoppm（poppler-utils）：ページを PNG にする。切り出しもここで行う
 *   tesseract（jpn）：文字の行と位置を読む。ページの見分けと、切り出す帯の位置を決めるためだけに使う
 *
 * 読んだ文字は、見分けと位置のためだけに使い、保存も出力もしない（明細には個人の名前が載る）。
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface OcrLine {
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** NFKC でそろえ、空白を除いた文字 */
  text: string;
}

export interface OcrPage {
  width: number;
  height: number;
  /** 上から順 */
  lines: OcrLine[];
}

/** tesseract の tsv 出力を、行ごとにまとめる */
export function parseTesseractTsv(tsv: string): OcrPage {
  let width = 0;
  let height = 0;
  const lines = new Map<string, { words: { left: number; text: string }[]; box: OcrLine }>();
  for (const [i, raw] of tsv.split("\n").entries()) {
    if (i === 0 || raw.trim() === "") continue;
    const c = raw.split("\t");
    if (c.length < 12) continue;
    const [level, , block, par, line, , l, t, w, h] = c.map(Number);
    if (level === 1) {
      width = w ?? 0;
      height = h ?? 0;
    }
    const word = (c[11] ?? "").trim();
    if (level !== 5 || word === "") continue;
    const left = l ?? 0;
    const top = t ?? 0;
    const key = `${block}:${par}:${line}`;
    const cur = lines.get(key);
    const box = { top, bottom: top + (h ?? 0), left, right: left + (w ?? 0), text: "" };
    if (!cur) lines.set(key, { words: [{ left, text: word }], box });
    else {
      cur.words.push({ left, text: word });
      cur.box.top = Math.min(cur.box.top, box.top);
      cur.box.bottom = Math.max(cur.box.bottom, box.bottom);
      cur.box.left = Math.min(cur.box.left, box.left);
      cur.box.right = Math.max(cur.box.right, box.right);
    }
  }
  const out = [...lines.values()].map(({ words, box }) => ({
    ...box,
    text: words
      .sort((a, b) => a.left - b.left)
      .map((w) => w.text)
      .join("")
      .normalize("NFKC")
      .replace(/\s/g, ""),
  }));
  return { width, height, lines: out.sort((a, b) => a.top - b.top || a.left - b.left) };
}

/** 1つの PDF のページ数（pdfinfo） */
export async function pageCount(file: string): Promise<number> {
  const { stdout } = await run("pdfinfo", [file]);
  const n = /^Pages:\s+(\d+)/m.exec(stdout)?.[1];
  if (!n) throw new Error("PDF のページ数が分かりません");
  return Number(n);
}

/**
 * 読む報告書。いくつかの PDF に分かれていることがあり、ページは通し番号で数える。
 * PDF はつながずに、それぞれをそのまま開く（編集を制限した PDF があり、その制限は外さない）
 */
export type ReportPdf = readonly { file: string; pages: number }[];

export async function openReport(files: readonly string[]): Promise<ReportPdf> {
  return Promise.all(files.map(async (file) => ({ file, pages: await pageCount(file) })));
}

export const totalPages = (pdf: ReportPdf) => pdf.reduce((n, p) => n + p.pages, 0);

/** 通し番号のページが、どの PDF の何ページ目か */
export function pageIn(pdf: ReportPdf, page: number): { file: string; page: number } {
  let left = page;
  for (const p of pdf) {
    if (left >= 1 && left <= p.pages) return { file: p.file, page: left };
    left -= p.pages;
  }
  throw new Error(`報告書に ${page} ページはありません（${totalPages(pdf)}ページ）`);
}

/** 切り出す範囲（その解像度でのピクセル） */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 1ページを PNG にする（crop があればその範囲だけ）。書き出したファイルの名前を返す */
export async function renderPage(
  pdf: ReportPdf,
  page: number,
  dpi: number,
  outPrefix: string,
  crop?: Crop,
): Promise<string> {
  const at = pageIn(pdf, page);
  const args = [
    "-f",
    String(at.page),
    "-l",
    String(at.page),
    "-r",
    String(dpi),
    "-png",
    "-singlefile",
  ];
  if (crop)
    args.push(
      "-x",
      String(Math.round(crop.x)),
      "-y",
      String(Math.round(crop.y)),
      "-W",
      String(Math.round(crop.w)),
      "-H",
      String(Math.round(crop.h)),
    );
  await run("pdftoppm", [...args, at.file, outPrefix]);
  return `${outPrefix}.png`;
}

/** 1ページを、濃淡の画像（PGM）にする。書き出したファイルの名前を返す */
export async function renderGray(
  pdf: ReportPdf,
  page: number,
  dpi: number,
  outPrefix: string,
): Promise<string> {
  const at = pageIn(pdf, page);
  const args = [
    "-f",
    String(at.page),
    "-l",
    String(at.page),
    "-r",
    String(dpi),
    "-gray",
    "-singlefile",
  ];
  await run("pdftoppm", [...args, at.file, outPrefix]);
  return `${outPrefix}.pgm`;
}

/** ページの分け方（tesseract の --psm）：3 はページ全体、6 はひとまとまりの文、7 は1行 */
export type Psm = "3" | "6" | "7";

/** tesseract を動かし、tsv を返す */
async function runTesseract(png: string, psm: Psm): Promise<string> {
  const { stdout } = await run("tesseract", [png, "stdout", "-l", "jpn", "--psm", psm, "tsv"], {
    maxBuffer: 64 * 1024 * 1024,
    // 表の1行のような小さな画像では、tesseract の中の並列処理はかえって遅い
    env: { ...process.env, OMP_THREAD_LIMIT: "1" },
  });
  return stdout;
}

/** tesseract の失敗のようす（終了コードかシグナル） */
const how = (e: unknown) => {
  const { code, signal } = e as { code?: unknown; signal?: unknown };
  return signal ? `シグナル ${String(signal)}` : `終了コード ${String(code)}`;
};
const crashed = (e: unknown, note: string) =>
  new Error(`${e instanceof Error ? e.message.trim() : String(e)}（${note}）`, { cause: e });

export interface OcrOptions {
  /** 落ちて、分け方を変えて読み直したとき（記録に出すため） */
  onRetry?: () => void;
  /** tesseract の代わり（テスト用） */
  read?: (png: string, psm: Psm) => Promise<string>;
}

/**
 * tesseract で読み、tsv を返す。1行（--psm 7）で読んで tesseract が何も出さずに落ちたら（GitHub Actions の版で、表の1行の
 * 画像で起きる。2026-12-18 に、ある報告書では3つの解像度のどれでも落ちた）、ひとまとまりの文（--psm 6）としてもう1回だけ読む。
 * それでも落ちれば失敗にする（読まずに止める）。ほかの分け方で落ちたときは読み直さない（落ちると分かっているのは 7 だけで、
 * 6 を 7 で読むと、見分けの結果が変わりやすい）。道具がないなど、起動できない失敗は、そのまま失敗にする
 */
export async function tesseractTsv(
  png: string,
  psm: Psm,
  { onRetry, read = runTesseract }: OcrOptions = {},
): Promise<string> {
  try {
    return await read(png, psm);
  } catch (e) {
    // 起動できない（ENOENT・maxBuffer 超えなど）ときは、code が文字列になる。落ちたときは、終了コードの数か、シグナル
    if (typeof (e as { code?: unknown }).code === "string") throw e;
    if (psm !== "7") throw crashed(e, `tesseract が落ちた：--psm ${psm}・${how(e)}`);
    onRetry?.();
    try {
      return await read(png, "6");
    } catch (again) {
      throw crashed(
        again,
        `tesseract が落ちた：--psm 7・${how(e)}、読み直した --psm 6 でも ${how(again)}`,
      );
    }
  }
}

/** 画像の文字の行を読む（tesseract jpn） */
export async function ocr(png: string, psm: Psm = "3", options: OcrOptions = {}): Promise<OcrPage> {
  return parseTesseractTsv(await tesseractTsv(png, psm, options));
}

/** 小さな画像（表の1行など）の文字を、つなげて読む */
export async function ocrPlain(png: string, psm: Psm, options: OcrOptions = {}): Promise<string> {
  return (await ocr(png, psm, options)).lines.map((l) => l.text).join("");
}
