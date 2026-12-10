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
/** 小計の行のうち、「小計」か「この頁」と読めたもの（ゆるい形の「の小」などより先に使う） */
const STRONG_SUBTOTAL = /小計|この頁/;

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
 * ページの上の様式の番号の印（「(その6)」「（その６）」）の番号。なければ null。
 * 「(その13)」「(その10)」のような2けたの番号も読む（収入の項目のページと取り違えないため）
 */
export function pageMarker(text: string): number | null {
  const m = /その\s*([0-9０-９]{1,2})\s*[)）]/.exec(text);
  if (!m?.[1]) return null;
  return Number(m[1].replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)));
}

const INCOME_SECTIONS: readonly IncomeSection[] = [3, 4, 5, 6];
const asIncomeSection = (n: number | null): IncomeSection | null =>
  INCOME_SECTIONS.find((s) => s === n) ?? null;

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

/**
 * 「収支」と「総括」の字だけで その2 とみなしてよいページ（様式では その1 が表紙、その2 が2ページ目）。
 * 表紙（1ページ目）は、代表者・会計責任者の氏名や住所が載るので、含めない
 */
const SUMMARY_PAGES = { from: 2, to: 3 };

/**
 * ページの上の部分（上から4分の1ほど）を読んだ結果から、ページの種類を見分ける。
 * page（何ページ目か）を渡すと、2〜3ページ目では「収支の総括表」の見出しが欠けて読まれても、「収支」と「総括」の字があれば
 * その2 とみなす（その2 は金額だけのページ。その13 より後ろには支出の相手先の名前が載るので、その13 の見分けは緩めない）
 */
export function classifyPage(top: OcrPage, page?: number): PageKind {
  const all = top.lines.map((l) => l.text).join("");
  if (all.includes("収支の総括表")) return { kind: "summary" };
  // 支出の総括表（その13）。見出しの「支出の総括表」が読めなくても、「3 支出項目別金額の内訳」の行で見分ける
  // （「項目別金額の内訳」の見出しは その2（収入）と その13 にしかない。「支出」が欠けて読まれることがある）
  if (
    all.includes("支出の総括表") ||
    top.lines.some((l) => /^[^\p{Script=Han}]{0,4}(支出)?項目別金額の内訳$/u.test(l.text))
  )
    return { kind: "expenditure" };
  if (
    page !== undefined &&
    page >= SUMMARY_PAGES.from &&
    page <= SUMMARY_PAGES.to &&
    /収支/.test(all) &&
    /総括/.test(all)
  )
    return { kind: "summary" };
  // 資産等の総括表（その18）にも「借入金」の行がある
  if (all.includes("資産等")) return { kind: "other" };
  // 収入の項目（その3〜その6）は、ページの上の部分の、項目の見出しと様式の番号の印（「(その6)」）で見分ける（#78 の読み直し）：
  //   - 見出しが読めれば、その項目。印が その3〜その6 で番号だけ違うときも、見出しを使う（印の数字の読み違い）
  //   - 見出しが読めても、印が その3〜その6 でない番号なら使わない（例：その2 の続きのページにある「(4)借入金」の行。
  //     送るページが減る側なので安全）
  //   - 上の部分で見出しが読めなくても（1字の読み違い・見出しが読めない）、印が その3〜その6 なら、その項目のページとして
  //     ページ全体を読む。帯を作るのは、ページ全体の読みでその項目の見出しが読めたときだけ（findTotalBand）なので、
  //     印の読み違いで ほかのページ（寄附の明細など）を取り違えても、見出しがなく、何も送らない
  const marker = top.lines.map((l) => pageMarker(l.text)).find((n) => n !== null) ?? null;
  for (const l of top.lines) {
    const section = incomeHeading(l.text);
    if (section)
      return marker === null || asIncomeSection(marker) !== null
        ? { kind: "income", section }
        : { kind: "other" };
  }
  const bySection = asIncomeSection(marker);
  return bySection ? { kind: "income", section: bySection } : { kind: "other" };
}

/** 切り出す帯（ページ全体を読んだときのピクセル。y から h の高さ、幅はページ全体） */
export interface Band {
  y: number;
  h: number;
}

/** 帯の端に足す余白の上限（ページの高さに対する割合。行の高さの半分ほど。表の1行はページの高さの 2% ほど） */
const PAD_MAX = 0.012;
/** 1行の高さの上限（ページの高さに対する割合）。これより高い行は、罫線や印を字として読んだ縦長の箱と重なっている */
const ROW_MAX = 0.04;
/** 小計の行の上の端から、合計の行の下の端までの範囲の上限（ページの高さに対する割合。小計・10万円未満・合計の3行） */
const TOTAL_SPAN = 0.12;

/**
 * 収入のページ（その3〜その6）の合計の帯（小計・1件10万円未満・合計の行）。
 *   上の端：小計の行の上の端から、行の高さの半分（ページの高さの 1.2% まで）だけ上。前の行が読めていて、もっと近ければ、そのあいだのまん中。
 *           OCR が前の明細の行を読み落としても、端が上へずれて明細の行が入らないようにするため（#93 のレビュー）
 *   下の端：合計の行の下の端から、同じ余白だけ下（次の行が近ければ、そのあいだのまん中）。合計の行が読めなければ、
 *           小計の行から決まった範囲（ページの高さの 12%）の下まで。合計の行より下にある字が入らないようにするため
 * 小計の行が異常に高いとき（罫線や印を字として読んだ縦長の箱と重なったとき）は、端を決められないので null（送らない）。
 * 項目の見出しは送らない（どの項目かは、ページを見分けた OCR で分かっている）。
 * 見出しの行（その項目のもの）か「この頁の小計」の行が見つからなければ null（送らない）。
 * 小計の行は、見出しより下で「小計」か「この頁」と読めた行のうち、いちばん下のもの（なければ、ゆるい形（「の小」など）で読めた行の
 * いちばん下）。表が短い様式では、ページの上半分にある。明細の行が小計の字に似て読まれても、それより下の本当の小計を使う
 */
export function findTotalBand(page: OcrPage, section: IncomeSection): Band | null {
  const H = page.height;
  const rows = rowsOf(page.lines);
  const hi = rows.findIndex((r) => r.top < H * 0.4 && incomeHeading(r.text) === section);
  if (hi < 0) return null;
  const strong = rows.findLastIndex(
    (r, i) => i > hi && SUBTOTAL.test(r.text) && STRONG_SUBTOTAL.test(r.text),
  );
  const si = strong >= 0 ? strong : rows.findLastIndex((r, i) => i > hi && SUBTOTAL.test(r.text));
  const subtotal = rows[si];
  if (!subtotal) return null;
  const tall = (r: { top: number; bottom: number }) => r.bottom - r.top > H * ROW_MAX;
  if (tall(subtotal)) return null;
  const pad = Math.min(Math.ceil((subtotal.bottom - subtotal.top) / 2), Math.floor(H * PAD_MAX));
  const prev = rows
    .slice(0, si)
    .filter((r) => r.bottom < subtotal.top)
    .at(-1);
  const top = Math.max(subtotal.top - pad, prev ? Math.ceil((prev.bottom + subtotal.top) / 2) : 0);

  const limit = Math.min(H, Math.floor(subtotal.top + H * TOTAL_SPAN));
  const total = rows
    .slice(si + 1)
    .filter((r) => r.bottom <= limit && /合計/.test(r.text) && !tall(r))
    .at(-1);
  let bottom = limit;
  if (total) {
    const next = rows.find((r) => r.top > total.bottom);
    bottom = Math.min(total.bottom + pad, next ? Math.floor((total.bottom + next.top) / 2) : H, H);
  }
  return { y: top, h: bottom - top };
}

const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
/** 合計の帯に出てよい字（「この頁の小計」「1件10万円未満のもの」「合計」） */
const TOTAL_CHARS = new Set("この頁の小計件万円未満のもの合計");
/** 合計の帯の行の目印（明細の行には出てこない言葉） */
const TOTAL_ANCHOR = /小計|合計|万円未満|この頁/;
/** 目印の行（と、合計の行とみなす行）で許す、読み違いの字の数。金額の数字が字に読み違えられることがある */
const ANCHOR_TOLERANCE = 3;
/** 目印のない行で許す、読み違いの字の数（印・汚れの分） */
const ROW_TOLERANCE = 1;
/** 合計の行とみなす行と、そのすぐ上の行（小計か目印の行）との隙間の上限（すぐ上の行の高さに対する倍数） */
const TOTAL_ROW_GAP = 2;

/** 帯にかかる行（ページの高さに対する位置）と、その行が送ってよい行か・目印の言葉を含む行か */
export interface BandRow {
  top: number;
  bottom: number;
  ok: boolean;
  /** 「小計」「合計」「万円未満」「この頁」と読めた行 */
  anchor: boolean;
  /** 目印の言葉は読めないが、位置から合計の行とみなした行 */
  totalByPosition: boolean;
  /** 小計・合計の行に出てくる字のほかの日本語の字の数 */
  outliers: number;
}

/**
 * 合計の帯にかかる行（端にまたがる行を含む）を、ページ全体を読んだ結果から取り出し、行ごとに送ってよいかを決める。
 * 切り出した帯だけを読み直すと、手がかりが少なく、金額の数字を字に読み違えやすいため、ページ全体を読んだ結果を使う。
 * 行ごとに、小計・合計の行に出てくる字のほかの日本語の字が1字までなら送ってよい（読み違い・印・汚れの分）。
 * 「小計」「合計」「万円未満」「この頁」を含む行は、金額の数字が字に読み違えられることがあるので3字まで。
 * 名前や住所の行は、目印の言葉を含まず、2字以上がはみ出すので止まる。
 *
 * 「合計」は字のあいだが広く、OCR が字として読めずに目印のない行に見えることが多い（#78 の全件の読み取りで、帯を送れなかった
 * ページの3分の1ほど）。様式では、小計の下に来るのは「1件10万円未満のもの」と「合計」の行だけで、名前が載ることのある
 * 明細の行は、いつも小計より上にある。そこで、次の行だけは、目印の言葉が読めなくても合計の行とみなし、3字まで許す：
 *   - 「この頁の小計」と読めた行（目印を含み、3字までのもの）より下で、帯のいちばん下の行
 *   - そのすぐ上が、小計の行か、目印の言葉の読めた行（「1件10万円未満のもの」）で、小計の下にほかの行がない
 *     （小計の下に別の表の見出しや名前の行が続けば、当たらない）
 *   - すぐ上の行との隙間が、すぐ上の行の高さの2倍まで
 * 小計より上の行と、それ以外の目印のない行は、これまでどおり1字まで
 */
export function bandRows(page: OcrPage, band: Band): BandRow[] {
  const rows = rowsOf(page.lines)
    .filter((r) => r.bottom > band.y && r.top < band.y + band.h)
    .map((r) => ({
      top: r.top / page.height,
      bottom: r.bottom / page.height,
      anchor: TOTAL_ANCHOR.test(r.text),
      subtotal: SUBTOTAL.test(r.text),
      outliers: (r.text.match(JAPANESE) ?? []).filter((c) => !TOTAL_CHARS.has(c)).length,
    }));
  const si = rows.findIndex((r) => r.subtotal && r.anchor && r.outliers <= ANCHOR_TOLERANCE);
  let ti = -1;
  if (si >= 0) {
    const last = rows.length - 1;
    const prev = rows[last - 1];
    const row = rows[last];
    const between = rows.slice(si + 1, last);
    if (
      last > si &&
      prev &&
      row &&
      !row.anchor &&
      between.length <= 1 &&
      between.every((r) => r.anchor) &&
      row.top - prev.bottom <= TOTAL_ROW_GAP * (prev.bottom - prev.top)
    )
      ti = last;
  }
  return rows.map((r, i) => ({
    top: r.top,
    bottom: r.bottom,
    ok: r.outliers <= (r.anchor || i === ti ? ANCHOR_TOLERANCE : ROW_TOLERANCE),
    anchor: r.anchor,
    totalByPosition: i === ti,
    outliers: r.outliers,
  }));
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
 *   - どの解像度で通らなかった行も、確かめを通った読みの目印の行（小計・合計など）と同じ高さにある（同じ行の読み違い）。
 *     位置から合計の行とみなした行と同じ高さのときは、その解像度でもはみ出しが3字までのときだけ（ほかの解像度で名前のように
 *     多くの字が読めたら止める）
 * 明細の行がどれかの解像度で見えていれば、目印の行と同じ高さにはないので止まる
 * （どれか1つの解像度で読み落とせば通る、とならないように）
 */
export function chooseBandRead(reads: readonly BandRead[]): number | null {
  const chosen = reads.findIndex((r) => r.rows.every((x) => x.ok));
  const clean = reads[chosen];
  if (!clean) return null;
  if (reads.some((r) => Math.abs(r.top - clean.top) > 0.01)) return null;
  const anchors = clean.rows.filter((x) => x.anchor);
  const totals = clean.rows.filter((x) => x.totalByPosition);
  const explained = reads.every((r) =>
    r.rows.every(
      (x) =>
        x.ok ||
        anchors.some((a) => overlaps(a, x)) ||
        (x.outliers <= ANCHOR_TOLERANCE && totals.some((a) => overlaps(a, x))),
    ),
  );
  return explained ? chosen : null;
}
