/**
 * 収支報告書のページの見分けと、切り出す帯の位置（#78・決定事項31）。手元の OCR の結果だけを使う純粋な関数。
 *
 * AI に送るのは、区分ごとの合計が載ったページだけ：
 *   その2（収支の総括表・収入項目別金額の内訳の (1) 党費・(2) 寄附）、その13（支出の総括表）：ページ全体
 *   その3〜その6（(3) 事業・(4) 借入金・(5) 交付金・(6) その他の収入）：明細の行と同じページにしか合計がないので、
 *     項目の見出しの帯と、「この頁の小計」より下の帯（小計・1件10万円未満・合計）だけを切り出す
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
 * 収入のページ（その3〜その6）の2つの帯：
 *   見出しの帯：ページの上から、項目の見出しの行と次の行のあいだまで
 *   合計の帯：「この頁の小計」の行とその前の行のあいだから、ページの下まで
 * 見出しか「この頁の小計」の行が見つからなければ null（送らない）
 */
export function findBands(
  page: OcrPage,
  section: IncomeSection,
): { head: Band; total: Band } | null {
  const rows = rowsOf(page.lines);
  const hi = rows.findIndex((r) => r.top < page.height * 0.4 && incomeHeading(r.text) === section);
  const heading = rows[hi];
  if (!heading) return null;
  const next = rows.slice(hi + 1).find((r) => r.top > heading.bottom);
  const headBottom = next ? Math.floor((heading.bottom + next.top) / 2) : heading.bottom + 4;

  const si = rows.findIndex((r) => r.top > page.height * 0.5 && SUBTOTAL.test(r.text));
  const subtotal = rows[si];
  if (!subtotal) return null;
  const prev = rows
    .slice(0, si)
    .filter((r) => r.bottom < subtotal.top)
    .at(-1);
  const totalTop = prev ? Math.ceil((prev.bottom + subtotal.top) / 2) : subtotal.top - 4;
  if (headBottom >= totalTop) return null;
  return {
    head: { y: 0, h: headBottom },
    total: { y: totalTop, h: page.height - totalTop },
  };
}

const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
/** 見出しの帯に出てよい字（「(その3)」と項目の見出し） */
const HEAD_CHARS = new Set(
  "その機関紙誌の発行その他の事業による収入借入金本部又は支部から供与された交付金に係る収入",
);
/** 合計の帯に出てよい字（「この頁の小計」「1件10万円未満のもの」「合計」） */
const TOTAL_CHARS = new Set("この頁の小計件万円未満のもの合計");

/** 合計の帯の行の目印（明細の行には出てこない言葉） */
const TOTAL_ANCHOR = /小計|合計|万円未満|この頁/;

/**
 * 帯の中身が、送ってよい行だけかを確かめる（帯の端がずれて明細の行が入るのを止める。
 * 借入先・摘要などには個人の名前が書かれることがある）。
 * ページ全体を読んだ結果のうち、帯にかかる行（端にまたがる行を含む）を見る。切り出した帯だけを読み直すと、
 * 手がかりが少なく、金額の数字を字に読み違えやすいため。
 * 行ごとに、見出しや小計・合計の行に出てくる字のほかの日本語の字が1字までなら許す（読み違い・印・汚れの分）。
 * 合計の帯で「小計」「合計」「万円未満」「この頁」を含む行は、金額の数字が字に読み違えられることがあるので3字まで。
 * 名前や住所の行は、目印の言葉を含まず、2字以上がはみ出すので止まる。帯の位置を決めるとき（findBands）より厳しくしてある
 */
export function bandIsClean(page: OcrPage, band: Band, which: "head" | "total"): boolean {
  const allowed = which === "head" ? HEAD_CHARS : TOTAL_CHARS;
  const inBand = rowsOf(page.lines).filter((r) =>
    which === "head" ? r.top < band.y + band.h : r.bottom > band.y,
  );
  return inBand.every((r) => {
    const outliers = (r.text.match(JAPANESE) ?? []).filter((c) => !allowed.has(c)).length;
    return outliers <= (which === "total" && TOTAL_ANCHOR.test(r.text) ? 3 : 1);
  });
}
