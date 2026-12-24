/**
 * 表の行の名前から、ページの種類と、合計の行を見分ける（#78・決定事項43）。手元の OCR の文字だけを使う純粋な関数。
 *
 * 表を罫線で1行ずつ切り出して読むので、行の名前が読み取りやすく、送る範囲（合計の帯）も罫線でぴったり決まる。
 * 様式では、収入の項目のページ（その3〜その6）の表の終わりは、次の並びになる（この頁の小計の行がない様式もある）：
 *   明細の行 … ／ この頁の小計 ／ 1件10万円未満のもの（その6 だけ） ／ 合計
 * 名前が載ることのある明細の行は、いつもこれらの行より上にある。
 */
import type { OcrPage } from "./ocr.ts";
import { type IncomeSection, incomeHeading, pageMarker } from "./pages.ts";

/** 行の種類。other は名前らしいものが読めた行（明細など）、blank は何も読めないか、分からない行 */
export type RowKind = "subtotal" | "under" | "total" | "other" | "blank";

const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
/** 合計の行の名前に出てくる字（「この頁の小計」「1件10万円未満のもの」「合計」） */
const TOTAL_CHARS = new Set("この頁の小計件万円未満のもの合計");
/** 名前らしいものが書かれているとみる、合計の行に使わない字の数 */
const NAME_LIKE = 3;
/** 1つの読みだけでも、名前が書かれているとみる字の数 */
const NAME_SURE = 5;

/** 合計の行の名前なら、その種類 */
export function totalLabel(text: string): "subtotal" | "under" | "total" | null {
  if (/万円未|円未満|未満の/.test(text)) return "under";
  if (/小計|この[頁項]の/.test(text)) return "subtotal";
  return /合計/.test(text) ? "total" : null;
}

/** 合計の行の名前に使わない、日本語の字の数 */
const otherChars = (text: string) =>
  (text.match(JAPANESE) ?? []).filter((c) => !TOTAL_CHARS.has(c)).length;
const nameLike = (text: string) => otherChars(text) >= NAME_LIKE;

export interface RowRead {
  kind: RowKind;
  /** 「合計」とは読めないが、「計」の字がある（「合」は人の名前にも使われるので、手がかりにしない） */
  hint: boolean;
}

/**
 * 1つの行を読んだ結果をまとめる。whole は行の全体（金額や備考を含む）、labels はいちばん左の欄（行の名前）だけの、何通りかの読み。
 * 合計の行の名前がどれかで読めれば、その種類。金額の数字は字に読み違えやすいので、名前らしいかどうかは labels だけで決める：
 * 2通り以上で名前らしければ other
 */
export function readRow(whole: string, labels: readonly string[]): RowRead {
  const found = [whole, ...labels].map(totalLabel);
  const kind = (["under", "subtotal", "total"] as const).find((k) => found.includes(k));
  if (kind) return { kind, hint: true };
  const names = labels.filter(nameLike).length;
  return { kind: names >= 2 ? "other" : "blank", hint: labels.some((t) => t.includes("計")) };
}

/**
 * 表の行（上から順。最後が表の最後の行）から、送ってよい合計の帯を決める。from 行目から to 行目まで（両端を含む）。
 * 合計の行が分からなければ null（送らない）。
 *
 * 合計の行とみるのは：
 *   - 「合計」と読めた行
 *   - 小計か10万円未満の行のすぐ下にある、表の最後の行（様式では、ここに来るのは合計だけ）
 *   - 表の最後の行で、行の名前に「計」の字があり、名前らしいものが読めていない行
 * 表の最後の行が小計か10万円未満の行なら、合計の行のない途中のページとみて、その行までを送る（合計は最後のページだけに書く様式がある）。
 * 帯に入れるのは、合計の行と、そのすぐ上に続く小計・10万円未満の行だけ。ほかの行が1つでもはさまれば、そこで切る
 */
export function totalBand(
  rows: readonly RowRead[],
): { from: number; to: number; under: boolean } | null {
  const last = rows.length - 1;
  const label = (r: RowRead | undefined) => r?.kind === "subtotal" || r?.kind === "under";
  let to = rows.findLastIndex((r) => r.kind === "total");
  if (to < 0) {
    const r = rows[last];
    if (!r) return null;
    if (!label(r) && !label(rows[last - 1]) && !(r.hint && r.kind === "blank")) return null;
    to = last;
  }
  let from = to;
  while (from > 0 && label(rows[from - 1])) from--;
  return { from, to, under: rows.slice(from, to + 1).some((r) => r.kind === "under") };
}

/** 合計の行とみる高さの上限（インチ）と、同じ表のほかの行・帯の中のほかの行に対する割合の上限 */
const MAX_ROW = 0.38;
const MAX_ROW_RATIO = 1.35;

/**
 * 帯に入れる行の高さが、1行分か。合計の行のすぐ上の罫線を見つけられないと、上の明細の行（名前が載る）とつながって1行に見えるので、
 * 高すぎる行が1つでもあれば送らない。band は帯に入れる行、others は同じ表のほかの行の高さ（画素）。次のどれかを超えたら高すぎる：
 *   - 0.38 インチ
 *   - ほかの行の低いほう（下から4分の1）の1.35倍（見出しの行が高い表や、1行おきにつながった表があるので、中央値でなく低いほう）
 *   - 帯の中でいちばん低い行の1.35倍（行のとても低い様式では、つながっても 0.38 インチに届かない）
 * 2026-12-17 に361件の489ページで測ると、合計の行は高くて 0.34 インチ・ほかの行の低いほうの 1.23 倍・帯の中の 1.10 倍で、
 * 明細の行とつながれば低くても 0.44 インチになる
 */
export function singleRows(
  band: readonly number[],
  others: readonly number[],
  dpi: number,
): boolean {
  const low = [...others].sort((a, b) => a - b)[Math.floor((others.length - 1) / 4)];
  const limit = Math.min(
    MAX_ROW * dpi,
    (low ?? Infinity) * MAX_ROW_RATIO,
    Math.min(...band) * MAX_ROW_RATIO,
  );
  return band.length > 0 && band.every((h) => h <= limit);
}

/**
 * 帯に入れる行の名前の欄に、名前らしいものが読めるか。reads は同じ欄の何通りかの読み。
 * 汚れの読み違いで正しい行を止めないよう、どの読みでも3字以上か、どれかの読みで5字以上のときだけ、名前とみる
 * （合計の行に使わない字だけを数える。「どれかで3字以上」だと、489ページのうち6ページを誤って止める）
 */
export function hasName(reads: readonly string[]): boolean {
  const counts = reads.map(otherChars);
  return Math.min(...counts) >= NAME_LIKE || Math.max(...counts) >= NAME_SURE;
}

/** ページの種類 */
export type GridPage =
  | { kind: "summary" }
  | { kind: "expenditure" }
  /**
   * section は見出しの文字で決める。番号の印だけでは決めない（null）：1けたの読み違いで別の項目に入れても、足した額は変わらず、
   * 照合では気づけないため。10万円未満の行があれば (6) と分かる
   */
  | { kind: "income"; section: IncomeSection | null }
  | { kind: "other" };

/** 明細のページ（寄附をした人や、支出の相手先の名前が載る）の、表の見出し。総括表（その2・その13）にはない */
export const DETAIL_HEADINGS = /氏名|住所|所在地|年月日|支出の目的|支出を受けた/;
/**
 * 「(3)機関紙誌の発行その他の事業による収入」の見出し。長くてほかの見出しと紛れないので、何字かの読み違いを許す。
 * 「…による収入のうち特定パーティーの…」（その10。(3) に数えると二重になる）は当たらない
 */
const BUSINESS_HEADING = /機関紙.{0,12}事業.{0,4}収入(?!の)/;
/**
 * 「(5)本部又は支部から供与された交付金に係る収入」の見出し（政党の支部の報告書）。(3) と同じく、何字かの読み違いを許す。
 * 「…に係る収入」まで見るのは、収支の総括表（その2）の行の名前（「…供与された交付金」と金額）や、その他の収入の摘要と分けるため。
 * 「支部に対して供与した交付金に係る支出」（支出の明細）は当たらない
 */
const GRANT_HEADING =
  /支部.{0,6}供与.{0,8}交付金?.{0,4}(?:係|収入|収人)(?!.{0,6}支出)|供与.{0,8}交付金.{0,4}収入/;
const SUMMARY_ROWS = /収入総額|前年から|本年の収入|支出総額|翌年への|繰越額/g;

/**
 * 表の上の部分（head）と、表のはじめの何行か（rows）の文字から、ページの種類を決める。
 * 支出の総括表（その13）は、見出しが表のはじめの行に入っている様式が多い。
 * 「経常経費」などの費目の名前では見分けない（その13 の次の、支出の明細のページの見出しにも並んでいるため。支出の相手先の
 * 名前が載る）
 */
export function gridPage(head: OcrPage, rows: readonly string[]): GridPage {
  const top = head.lines.map((l) => l.text);
  const all = [...top, ...rows].join(" ");
  if (/資産等/.test(all)) return { kind: "other" };
  // 総括表はページごと送るので、明細のページの見出しが1つでも読めたら総括表とみない
  const detail = DETAIL_HEADINGS.test(all);
  // 「(その13)」の印だけでは決めない：次の明細のページの「(その14)」が「(その13)」と読まれることが多い（その見出しは
  // 「項目別区分」）
  const marker = top.map(pageMarker).find((m) => m !== null) ?? null;
  if (
    /支出.{0,2}総括|支出.{0,4}括表|支出項目別金額/.test(all) ||
    (marker === 13 && /項目別金額/.test(all))
  )
    return { kind: detail ? "other" : "expenditure" };
  if (!detail) {
    const found = new Set(rows.join(" ").match(SUMMARY_ROWS) ?? []);
    if (/収支の総括表/.test(all) || found.size >= 2 || (marker === 2 && found.has("収入総額")))
      return { kind: "summary" };
  }
  // 印が その3〜その6 でない番号なら、収入の項目のページではない（その2 の続きのページの「(4)借入金」の行や、寄附の明細など）。
  // 「その8」だけは、その3・その6 の読み違いが多いので、見出しで決める
  if (marker !== null && ![3, 4, 5, 6, 8].includes(marker)) return { kind: "other" };
  const heading =
    [...top, ...rows].map(incomeHeading).find((s) => s !== null) ??
    (BUSINESS_HEADING.test(all) ? 3 : GRANT_HEADING.test(all) ? 5 : null);
  if (heading === null && (marker === null || marker === 8)) return { kind: "other" };
  return { kind: "income", section: heading };
}

/**
 * どの項目かを決める。「1件10万円未満のもの」の行は その6（その他の収入）にしかないので、あれば (6)。
 * なければ見出しの項目。決まらなければ null（送らない）
 */
export function sectionOf(section: IncomeSection | null, under: boolean): IncomeSection | null {
  return under ? 6 : section;
}
