/**
 * 収支報告書のページの見分けと、切り出す帯の位置（#78・決定事項31）。手元の OCR の結果だけを使う純粋な関数。
 *
 * AI に送るのは、区分ごとの合計が載ったページだけ：
 *   その2（収支の総括表・収入項目別金額の内訳の (1) 党費・(2) 寄附）、その13（支出の総括表）：ページ全体
 *   その3〜その6（(3) 事業・(4) 借入金・(5) 交付金・(6) その他の収入）：明細の行と同じページにしか合計がないので、
 *     「この頁の小計」より下の帯（小計・1件10万円未満・合計）だけを切り出す。どの項目かは、ページを見分けた OCR で決める
 * 見分けられないページ、「この頁の小計」の行が見つからないページ、帯にほかの文字の行がかかるページは送らない。
 */
import type { OcrLine, OcrPage } from "./ocr.ts";

/**
 * 同じ高さに並ぶ行を1つにまとめる（表の1行が、欄ごとの別の行として読まれることがある：「の頁の」「小」「計」）。
 * 縦の重なりが、低いほうの行の高さの半分以上なら同じ行とみる
 */
export function rowsOf(lines: readonly OcrLine[]): OcrLine[] {
  const rows: OcrLine[][] = [];
  for (const l of [...lines].sort((a, b) => a.top - b.top)) {
    const row = rows.find((r) =>
      r.some((x) => {
        const overlap = Math.min(x.bottom, l.bottom) - Math.max(x.top, l.top);
        return overlap >= Math.min(x.bottom - x.top, l.bottom - l.top) / 2;
      }),
    );
    if (row) row.push(l);
    else rows.push([l]);
  }
  return rows
    .map((r) => ({
      top: Math.min(...r.map((x) => x.top)),
      bottom: Math.max(...r.map((x) => x.bottom)),
      left: Math.min(...r.map((x) => x.left)),
      right: Math.max(...r.map((x) => x.right)),
      text: [...r]
        .sort((a, b) => a.left - b.left)
        .map((x) => x.text)
        .join(""),
    }))
    .sort((a, b) => a.top - b.top);
}

/** 「この頁の小計」の行（読み違い・欠けを見込む：「の頁の小計」「この小計」「この項の人小計」「の＊の小」） */
const SUBTOTAL = /この[頁項]|[頁項]の|小計|この小|の小/;

export type IncomeSection = 3 | 4 | 5 | 6;

export type PageKind =
  | { kind: "summary" }
  | { kind: "expenditure" }
  | { kind: "income"; section: IncomeSection }
  | { kind: "other" };

const INCOME_HEADINGS: [RegExp, IncomeSection][] = [
  [/機関紙誌の発行その他の事業による収入$/, 3],
  [/借入金$/, 4],
  [/本部又は支部から供与された交付金に係る収入$/, 5],
  [/その他の収入$/, 6],
];

/**
 * 収入の項目の見出しの行（「(3)機関紙誌の発行その他の事業による収入」）なら、その番号。
 * 番号の括弧は読み違えることがある（「(13)」「(@6)」）ので、見出しの前に5字までの文字を許す。
 * 「…による収入のうち特定パーティーの…」（その10）のように続くものは当たらない
 */
export function incomeHeading(text: string): IncomeSection | null {
  for (const [re, n] of INCOME_HEADINGS) {
    const m = re.exec(text);
    if (m && m.index <= 5) return n;
  }
  return null;
}

/** ページの上の部分（上から4分の1ほど）を読んだ結果から、ページの種類を見分ける */
export function classifyPage(top: OcrPage): PageKind {
  const all = top.lines.map((l) => l.text).join("");
  if (all.includes("収支の総括表")) return { kind: "summary" };
  // 支出の総括表（その13）。見出しの「支出の総括表」が読めなくても、「3 支出項目別金額の内訳」の行で見分ける
  // （「項目別金額の内訳」の見出しは その2（収入）と その13 にしかない。「支出」が欠けて読まれることがある）
  if (
    all.includes("支出の総括表") ||
    top.lines.some((l) => /^[^\p{Script=Han}]{0,4}(支出)?項目別金額の内訳$/u.test(l.text))
  )
    return { kind: "expenditure" };
  // 資産等の総括表（その18）にも「借入金」の行がある
  if (all.includes("資産等")) return { kind: "other" };
  for (const l of top.lines) {
    const section = incomeHeading(l.text);
    if (section) return { kind: "income", section };
  }
  return { kind: "other" };
}

/** 切り出す帯（ページ全体を読んだときのピクセル。y から h の高さ、幅はページ全体） */
export interface Band {
  y: number;
  h: number;
}

/**
 * 収入のページ（その3〜その6）の合計の帯：「この頁の小計」の行のすぐ上から、ページの下まで（小計・1件10万円未満・合計）。
 * 上の端は、小計の行の上の端から行の高さの半分までに限る（前の行が読めていて、もっと近ければ、そのあいだのまん中）。
 * OCR が前の明細の行を読み落としても、端が上へずれて明細の行が入らないようにするため（#93 のレビュー）。
 * 項目の見出しは送らない（どの項目かは、ページを見分けた OCR で分かっている）。
 * 見出しの行（その項目のもの）か「この頁の小計」の行が見つからなければ null（送らない）
 */
export function findTotalBand(page: OcrPage, section: IncomeSection): Band | null {
  const rows = rowsOf(page.lines);
  if (!rows.some((r) => r.top < page.height * 0.4 && incomeHeading(r.text) === section))
    return null;
  const si = rows.findIndex((r) => r.top > page.height * 0.5 && SUBTOTAL.test(r.text));
  const subtotal = rows[si];
  if (!subtotal) return null;
  const half = Math.ceil((subtotal.bottom - subtotal.top) / 2);
  const prev = rows
    .slice(0, si)
    .filter((r) => r.bottom < subtotal.top)
    .at(-1);
  const top = Math.max(subtotal.top - half, prev ? Math.ceil((prev.bottom + subtotal.top) / 2) : 0);
  return { y: top, h: page.height - top };
}

const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
/** 合計の帯に出てよい字（「この頁の小計」「1件10万円未満のもの」「合計」） */
const TOTAL_CHARS = new Set("この頁の小計件万円未満のもの合計");
/** 合計の帯の行の目印（明細の行には出てこない言葉） */
const TOTAL_ANCHOR = /小計|合計|万円未満|この頁/;

/** 帯にかかる行（ページの高さに対する位置）と、その行が送ってよい行か・目印の言葉を含む行か */
export interface BandRow {
  top: number;
  bottom: number;
  ok: boolean;
  anchor: boolean;
}

/**
 * 合計の帯にかかる行（端にまたがる行を含む）を、ページ全体を読んだ結果から取り出し、行ごとに送ってよいかを決める。
 * 切り出した帯だけを読み直すと、手がかりが少なく、金額の数字を字に読み違えやすいため、ページ全体を読んだ結果を使う。
 * 行ごとに、小計・合計の行に出てくる字のほかの日本語の字が1字までなら送ってよい（読み違い・印・汚れの分）。
 * 「小計」「合計」「万円未満」「この頁」を含む行は、金額の数字が字に読み違えられることがあるので3字まで。
 * 名前や住所の行は、目印の言葉を含まず、2字以上がはみ出すので止まる
 */
export function bandRows(page: OcrPage, band: Band): BandRow[] {
  return rowsOf(page.lines)
    .filter((r) => r.bottom > band.y)
    .map((r) => {
      const anchor = TOTAL_ANCHOR.test(r.text);
      const outliers = (r.text.match(JAPANESE) ?? []).filter((c) => !TOTAL_CHARS.has(c)).length;
      return {
        top: r.top / page.height,
        bottom: r.bottom / page.height,
        ok: outliers <= (anchor ? 3 : 1),
        anchor,
      };
    });
}

/** 合計の帯の中身が、送ってよい行だけか（明細の行が入るのを止める。借入先・摘要などには個人の名前が書かれることがある） */
export function bandIsClean(page: OcrPage, band: Band): boolean {
  return bandRows(page, band).every((r) => r.ok);
}

/** 1つの解像度で読んだ合計の帯 */
export interface BandRead {
  /** 帯の上の端（ページの高さに対する位置） */
  top: number;
  rows: BandRow[];
}

const overlaps = (a: { top: number; bottom: number }, b: { top: number; bottom: number }) =>
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >=
  Math.min(a.bottom - a.top, b.bottom - b.top) / 2;

/**
 * 解像度を変えて読んだ合計の帯から、送ってよい読みを選ぶ（添字。なければ null）。
 * 帯の上の端は小計の行のすぐ上に限っているので、どの解像度でも帯の画像はページの同じ部分になる。
 * OCR の読み違いで確かめを通らない解像度があっても、次のときだけ、確かめを通った読みを使う：
 *   - 帯の位置が、どの解像度でも同じ（ページの高さの 1% 以内）
 *   - どの解像度で通らなかった行も、確かめを通った読みの目印の行（小計・合計など）と同じ高さにある（同じ行の読み違い）
 * 明細の行がどれかの解像度で見えていれば、目印の行と同じ高さにはないので止まる
 * （どれか1つの解像度で読み落とせば通る、とならないように）
 */
export function chooseBandRead(reads: readonly BandRead[]): number | null {
  const chosen = reads.findIndex((r) => r.rows.every((x) => x.ok));
  const clean = reads[chosen];
  if (!clean) return null;
  if (reads.some((r) => Math.abs(r.top - clean.top) > 0.01)) return null;
  const anchors = clean.rows.filter((x) => x.anchor);
  const explained = reads.every((r) =>
    r.rows.every((x) => x.ok || anchors.some((a) => overlaps(a, x))),
  );
  return explained ? chosen : null;
}
