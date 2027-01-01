/**
 * 議員ページの「政治資金」の欄の表示（docs/plan.md の決定事項31）。
 * 何を出すか（数値・理由つきの「データなし」・準備中）は core の funds-view.ts で決める。ここは文言と数値の並べ方だけ。
 */

import type { AmountSpread, FundsContext, FundsOverview, FundsPendingWhy } from "@gikai-lens/core";
import { SPREAD_STEP } from "@gikai-lens/core";
import type {
  Chamber,
  FundReport,
  FundReportValues,
  PoliticalOrganization,
  RelatedFundReport,
} from "@gikai-lens/schema";
import { formatNumber, formatPercent } from "./format.ts";

/** 西暦の年分 → 「令和7年分」 */
export function fundsYearLabel(year: number): string {
  if (year >= 2019) return `令和${year === 2019 ? "元" : year - 2018}年分`;
  if (year >= 1989) return `平成${year === 1989 ? "元" : year - 1988}年分`;
  return `${year}年分`;
}

/**
 * 金額（円）を「3,954万3,371円」の形にする（四捨五入しない。報告書の金額をそのまま読めるように）。
 * 1億円以上は「1億2,345万6,789円」
 */
export function formatYen(n: number): string {
  if (!Number.isInteger(n) || n < 0) throw new Error(`金額が整数でない・負: ${n}`);
  const fmt = (x: number) => new Intl.NumberFormat("ja-JP").format(x);
  const oku = Math.floor(n / 100_000_000);
  const man = Math.floor((n % 100_000_000) / 10_000);
  const yen = n % 10_000;
  const parts = [
    oku > 0 ? `${fmt(oku)}億` : "",
    man > 0 ? `${fmt(man)}万` : "",
    yen > 0 || n === 0 ? fmt(yen) : "",
  ];
  return `${parts.join("")}円`;
}

/** 割合（その金額 ÷ 全体）。全体が 0 なら null */
export function shareOf(amount: number, total: number): number | null {
  return total > 0 ? (amount / total) * 100 : null;
}

/** 割合の書き方。0円ではないのに「0.0%」になる小さい割合は「0.1%未満」と書く */
export function shareText(amount: number, total: number): string {
  const share = shareOf(amount, total);
  const text = formatPercent(share);
  return amount > 0 && text === "0.0%" ? "0.1%未満" : text;
}

/** 準備中の理由（議員ページの欄に、かっこに入れて出す文。最後の句点は付けない） */
export function fundsPendingText(
  why: FundsPendingWhy,
  chamber: Chamber,
  ctx: Pick<FundsContext, "undetermined" | "undeterminedPrefecture">,
): string {
  if (why === "chamber")
    return `${chamber.name}議員の分は、まだ取り込んでいません。まず衆議院議員の資金管理団体の収支報告書から取り込んでいます`;
  if (why === "none") return "まだ取り込んでいません";
  const base =
    "衆議院議員全員について、数値を載せるか、載せられない理由が決まるまで、全員「準備中」としています。届出先によって、載る人と載らない人が分かれないようにするためです";
  return ctx.undetermined > 0 && ctx.undetermined === ctx.undeterminedPrefecture
    ? `${base}。いまは、都道府県の選挙管理委員会に届け出た資金管理団体の収支報告書を、まだ取り込み終えていません`
    : base;
}

/**
 * 名簿の時点（出典の題名の「令和8年3月31日時点」の部分）。読めなければ null。
 * 名簿にない議員の文に入れる（名簿の時点のあとに議員になった人や、資金管理団体を指定した人は載っていないため）
 */
export function rosterAsOf(title: string): string | null {
  return /((?:令和|平成)(?:元|\d+)年\d+月\d+日)時点/.exec(title)?.[1] ?? null;
}

/** 名簿に資金管理団体が載っていない議員の文（かっこに入れて出す。最後の句点は付けない） */
export function noOrgText(rosterTitle: string): string {
  const asOf = rosterAsOf(rosterTitle);
  return asOf
    ? `総務省の政治団体名簿（${asOf}時点）の「現職国会議員に係る資金管理団体」の一覧に、この議員の資金管理団体が載っていません。名簿の時点より前に議員でなくなった人、あとに議員になった人や、あとに資金管理団体を指定した人は、この名簿には載りません`
    : "総務省の政治団体名簿の「現職国会議員に係る資金管理団体」の一覧に、この議員の資金管理団体が載っていません。名簿の時点より前に議員でなくなった人、あとに議員になった人や、あとに資金管理団体を指定した人は、この名簿には載りません";
}

/**
 * 数値を載せない（mismatch）団体の文（かっこに入れて出す。最後の句点は付けない）。
 * 総括表のページを見分けられなかった団体は、金額を読んでいない（pdf がない）ので、分けて書く。
 * 多くは、こちらが報告書の画像を読み取れていないためなので、議員の報告書に誤りがあるように読める書き方をしない
 */
export function mismatchText(report: Pick<FundReport, "pdf">): string {
  const why = report.pdf
    ? "報告書の画像から読み取った金額が正しいかを、まだ確かめられていないため、数値を載せていません"
    : "報告書の画像から、合計の載ったページを見分けられていないため、数値を載せていません";
  return `${why}。議会レンズの読み取りと確かめが済んでいないということで、報告書に誤りがあるという意味ではありません`;
}

/** 原本の PDF の n ページ目へのリンク。出典の URL が PDF そのものでない（notLinked）ときは undefined（リンクしない） */
export function pdfPageHref(
  sourceUrl: string,
  pdf: Pick<NonNullable<FundReport["pdf"]>, "notLinked">,
  n: number,
): string | undefined {
  return pdf.notLinked ? undefined : `${sourceUrl}#page=${n}`;
}

/** 公表の一覧に報告書がない団体の文（かっこに入れて出す。最後の句点は付けない）。publisher は公表したところ（出典の発行者） */
export function notFoundText(publisher: string, yearLabel: string): string {
  return `${publisher}の定期公表（${yearLabel}）の一覧に、この団体の収支報告書が見当たりません。一覧にないということで、提出されていないとは限りません`;
}

/** 名簿に、資金管理団体のほかの国会議員関係政治団体が載っていない議員の文 */
export function noRelatedOrgText(rosterTitle: string): string {
  const asOf = rosterAsOf(rosterTitle);
  return `総務省の政治団体名簿${asOf ? `（${asOf}時点）` : ""}に、この議員に関係するほかの国会議員関係政治団体は載っていません。名簿の時点より前に議員でなくなった人、あとに議員になった人や、あとに届け出た団体は、この名簿には載りません。`;
}

/**
 * ほかの国会議員関係政治団体（決定事項50）で、数値を載せないときの文（かっこに入れて出す。最後の句点は付けない）。
 * 見つからないのは、名前の書き方の違いなど、こちらの探し方によることがあるので、出していないように読める書き方をしない
 */
export function relatedNoDataText(
  report: Pick<RelatedFundReport, "status" | "pdf" | "note"> | null,
  publisher: string,
  yearLabel: string,
): string {
  if (report === null) return `${yearLabel}の収支報告書は、まだ読み取っていません`;
  if (report.status === "not-found")
    return `${publisher}の公表（${yearLabel}）で、この団体の名前の収支報告書を見つけられていません。名前の書き方の違いなどで見つけられないことがあり、提出されていないという意味ではありません`;
  if (report.status === "not-collected") return report.note ?? "取り込んでいません";
  return mismatchText(report);
}

/** 届出先 */
export function filedWithLabel(
  org: Pick<PoliticalOrganization, "filedWith">,
  prefName: (code: string) => string,
): string {
  return org.filedWith.kind === "minister"
    ? "総務大臣"
    : `${prefName(org.filedWith.prefCode)}選挙管理委員会`;
}

export type FundRow = {
  key: string;
  label: string;
  amount: number;
  /** 内訳の中の「うち」の行（字下げして出す。割合の合計には入れない） */
  sub?: boolean;
};

/** 収入の内訳（本年の収入の内訳。様式その2 の「収入項目別金額の内訳」）。上の6行の和が本年の収入 */
export function incomeRows(v: FundReportValues): FundRow[] {
  const i = v.income;
  const d = i.donations;
  const rows: FundRow[] = [
    { key: "membershipFees", label: "党費・会費（個人が負担するもの）", amount: i.membershipFees },
    { key: "donations", label: "寄附", amount: d.total },
    { key: "business", label: "事業による収入（政治資金パーティーなど）", amount: i.business },
    { key: "loans", label: "借入金", amount: i.loans },
    { key: "grants", label: "本部・支部からの交付金", amount: i.grants },
    { key: "other", label: "その他の収入", amount: i.other },
  ];
  const donationSubs: FundRow[] = [
    { key: "donations.individual", label: "うち 個人から", amount: d.individual, sub: true },
    {
      key: "donations.corporate",
      label: "うち 法人その他の団体から",
      amount: d.corporate,
      sub: true,
    },
    {
      key: "donations.politicalOrg",
      label: "うち 政治団体から",
      amount: d.politicalOrg,
      sub: true,
    },
    {
      key: "donations.partyAnonymous",
      label: "うち 政党匿名寄附",
      amount: d.partyAnonymous,
      sub: true,
    },
  ].filter((r) => r.amount > 0);
  const at = rows.findIndex((r) => r.key === "donations") + 1;
  return [...rows.slice(0, at), ...donationSubs, ...rows.slice(at)];
}

export type FundGroup = { label: string; amount: number; rows: FundRow[] };

/** 支出の内訳（様式その13 の「支出の総括表」）。経常経費と政治活動費に分ける */
export function expenditureGroups(v: FundReportValues): FundGroup[] {
  const o = v.expenditure.ordinary;
  const p = v.expenditure.political;
  const b = p.business;
  const businessSubs: FundRow[] = [
    { key: "business.publication", label: "うち 機関紙誌の発行", amount: b.publication, sub: true },
    { key: "business.advertising", label: "うち 宣伝", amount: b.advertising, sub: true },
    {
      key: "business.fundraisingParty",
      label: "うち 政治資金パーティーの開催",
      amount: b.fundraisingParty,
      sub: true,
    },
    { key: "business.other", label: "うち その他の事業", amount: b.other, sub: true },
  ].filter((r) => r.amount > 0);
  return [
    {
      label: "経常経費",
      amount: o.subtotal,
      rows: [
        { key: "personnel", label: "人件費", amount: o.personnel },
        { key: "utilities", label: "光熱水費", amount: o.utilities },
        { key: "supplies", label: "備品・消耗品費", amount: o.supplies },
        { key: "office", label: "事務所費", amount: o.office },
      ],
    },
    {
      label: "政治活動費",
      amount: p.subtotal,
      rows: [
        { key: "organization", label: "組織活動費", amount: p.organization },
        { key: "election", label: "選挙関係費", amount: p.election },
        { key: "business", label: "事業費（機関紙誌・宣伝・パーティーなど）", amount: b.total },
        ...businessSubs,
        { key: "research", label: "調査研究費", amount: p.research },
        { key: "donationsGrants", label: "寄附・交付金", amount: p.donationsGrants },
        { key: "other", label: "その他の経費", amount: p.other },
      ],
    },
  ];
}

/** 議員のページの内訳の1行。short は「0円の項目」に並べるときの短い名前 */
export type FundItem = {
  label: string;
  short?: string;
  amount: number;
  subs?: { label: string; amount: number }[];
};

/**
 * 収入の内訳（議員のページ）。寄附は、だれからのお金かが分かるように出どころごとに分ける
 * （4つの和が寄附の合計。照合が合ったものだけを載せている）。並びは様式の順
 */
export function incomeItems(v: FundReportValues): FundItem[] {
  const i = v.income;
  const d = i.donations;
  return [
    { label: "党費・会費（個人が負担するもの）", short: "党費・会費", amount: i.membershipFees },
    { label: "個人からの寄附", amount: d.individual },
    { label: "法人その他の団体からの寄附", amount: d.corporate },
    { label: "政治団体からの寄附", amount: d.politicalOrg },
    { label: "政党匿名寄附", amount: d.partyAnonymous },
    {
      label: "事業による収入（政治資金パーティーなど）",
      short: "事業による収入",
      amount: i.business,
    },
    { label: "借入金", amount: i.loans },
    { label: "本部・支部からの交付金", amount: i.grants },
    { label: "その他の収入", amount: i.other },
  ];
}

/** 支出の内訳（議員のページ）。経常経費と政治活動費に分ける */
export function expenditureItems(
  v: FundReportValues,
): { label: string; about: string; amount: number; items: FundItem[] }[] {
  const about = ["団体を維持する費用", "政治活動のための費用"];
  return expenditureGroups(v).map((g, k) => ({
    label: g.label,
    about: about[k] ?? "",
    amount: g.amount,
    items: g.rows.reduce<FundItem[]>((acc, r) => {
      const last = acc.at(-1);
      const sub = { label: r.label.replace(/^うち /, ""), amount: r.amount };
      if (r.sub && last) last.subs = [...(last.subs ?? []), sub];
      else if (r.key === "business")
        acc.push({ label: r.label, short: "事業費", amount: r.amount });
      else acc.push({ label: r.label, amount: r.amount });
      return acc;
    }, []),
  }));
}

/** 収支の図の1本の帯。parts は左から2つ。width と x は 0〜100（帯の全長＝収入総額） */
type BalancePart = {
  label: string;
  amount: number;
  /** その年に動いたお金か、持ち越したお金か */
  kind: "moved" | "carried";
  x: number;
  width: number;
};
export type BalanceBar = { label: string; parts: [BalancePart, BalancePart] };

/**
 * 収支の図：「前年からの繰越＋本年の収入」と「支出＋翌年への繰越」。どちらも収入総額と同じ
 * （載せる数値は、この式が合ったものだけ。core の fundValuesProblems）
 */
export function balanceBars(s: FundReportValues["summary"]): [BalanceBar, BalanceBar] {
  const width = (n: number) => (s.incomeTotal > 0 ? (n / s.incomeTotal) * 100 : 0);
  const bar = (
    label: string,
    a: Omit<BalancePart, "x" | "width">,
    b: Omit<BalancePart, "x" | "width">,
  ): BalanceBar => ({
    label,
    parts: [
      { ...a, x: 0, width: width(a.amount) },
      { ...b, x: width(a.amount), width: width(b.amount) },
    ],
  });
  return [
    bar(
      "収入総額（前年からの繰越と本年の収入）",
      { label: "前年からの繰越", amount: s.carriedFromLastYear, kind: "carried" },
      { label: "本年の収入", amount: s.incomeThisYear, kind: "moved" },
    ),
    bar(
      "その行き先（支出と翌年への繰越）",
      { label: "翌年への繰越", amount: s.carriedToNextYear, kind: "carried" },
      { label: "支出", amount: s.expenditureTotal, kind: "moved" },
    ),
  ];
}

type CountedRow = FundRow & { count: number };
export type OverviewGroup = { label?: string; amount?: number; count?: number; rows: CountedRow[] };

/** 項目の並び（金額）に、同じ項目の団体の数を付ける。0円でない団体が1つでもあれば金額も0円でないので、並びは同じになる */
function withCounts(rows: FundRow[], counts: FundRow[]): CountedRow[] {
  const byKey = new Map(counts.map((r) => [r.key, r.amount]));
  return rows.map((r) => ({ ...r, count: byKey.get(r.key) ?? 0 }));
}

/** 全体のまとめの収入の内訳 */
export function overviewIncome(o: Pick<FundsOverview, "totals" | "nonZero">): OverviewGroup[] {
  return [{ rows: withCounts(incomeRows(o.totals), incomeRows(o.nonZero)) }];
}

/** 全体のまとめの支出の内訳（経常経費と政治活動費） */
export function overviewExpenditure(o: Pick<FundsOverview, "totals" | "nonZero">): OverviewGroup[] {
  const counts = expenditureGroups(o.nonZero);
  return expenditureGroups(o.totals).map((g, i) => ({
    label: g.label,
    amount: g.amount,
    count: counts[i]?.amount ?? 0,
    rows: withCounts(g.rows, counts[i]?.rows ?? []),
  }));
}

/** 合計に入れていない議員の理由と人数（0人の理由は出さない） */
export function excludedRows(
  x: FundsOverview["excluded"],
): { key: keyof FundsOverview["excluded"]; label: string; count: number }[] {
  return [
    { key: "noOrg" as const, label: "総務省の名簿に、資金管理団体が載っていない議員" },
    {
      key: "mismatch" as const,
      label: "読み取った金額が正しいかを、まだ確かめられていない団体の議員",
    },
    { key: "notFound" as const, label: "公表の一覧に、報告書が見当たらない団体の議員" },
    { key: "notCollected" as const, label: "報告書を、まだ手に入れていない団体の議員" },
    { key: "unread" as const, label: "報告書を、まだ読み取っていない団体の議員" },
  ].flatMap((r) => (x[r.key] > 0 ? [{ ...r, count: x[r.key] }] : []));
}

/** 訂正のあった欄の名前（取り込みの corrections の書き方 → 画面の言葉） */
const CORRECTION_LABELS: Record<string, string> = {
  "summary.incomeTotal": "収入総額",
  "summary.carriedFromLastYear": "前年からの繰越額",
  "summary.incomeThisYear": "本年の収入額",
  "summary.expenditureTotal": "支出総額",
  "summary.carriedToNextYear": "翌年への繰越額",
  "membershipFees.amount": "党費・会費",
  "donations.individual": "個人からの寄附",
  "donations.corporate": "法人その他の団体からの寄附",
  "donations.politicalOrg": "政治団体からの寄附",
  "donations.subtotal": "寄附の小計",
  "donations.partyAnonymous": "政党匿名寄附",
  "donations.total": "寄附の合計",
  "ordinary.personnel": "人件費",
  "ordinary.utilities": "光熱水費",
  "ordinary.supplies": "備品・消耗品費",
  "ordinary.office": "事務所費",
  "ordinary.subtotal": "経常経費の小計",
  "political.organization": "組織活動費",
  "political.election": "選挙関係費",
  "political.business.total": "事業費",
  "political.business.publication": "機関紙誌の発行事業費",
  "political.business.advertising": "宣伝事業費",
  "political.business.fundraisingParty": "政治資金パーティー開催事業費",
  "political.business.other": "その他の事業費",
  "political.research": "調査研究費",
  "political.donationsGrants": "寄附・交付金",
  "political.other": "その他の経費",
  "political.subtotal": "政治活動費の小計",
  expenditureTotal: "支出の合計",
};

/** 載せていない欄（党費・会費の員数、特定寄附、あっせんによるもの）。訂正があっても書かない */
const NOT_SHOWN = new Set([
  "membershipFees.members",
  "donations.specifiedOfIndividual",
  "donations.viaMediation",
]);

/** 訂正のあった欄の名前（知らない書き方は、そのまま出さずに「ほかの欄」とまとめる） */
export function correctionLabels(paths: readonly string[]): string[] {
  const labels = [
    ...new Set(
      paths.filter((p) => !NOT_SHOWN.has(p)).map((p) => CORRECTION_LABELS[p] ?? "ほかの欄"),
    ),
  ];
  return [...labels.filter((l) => l !== "ほかの欄"), ...labels.filter((l) => l === "ほかの欄")];
}

/**
 * 政党の支部・後援会などの欄で、訂正のあった欄の名前。この欄に出すのは収入総額と支出総額だけなので、
 * ほかの欄の訂正は書かない（支出の合計は、支出総額と同じ額なので、支出総額としてまとめる）
 */
export function relatedCorrectionLabels(paths: readonly string[]): string[] {
  const shown = [
    ["収入総額", ["summary.incomeTotal"]],
    ["支出総額", ["summary.expenditureTotal", "expenditureTotal"]],
  ] as const;
  return shown.filter(([, keys]) => keys.some((k) => paths.includes(k))).map(([label]) => label);
}

/** だいたいの金額（10万円の位まで）。「約950万円」「約1,870万円」 */
export function aboutYen(n: number): string {
  if (n === 0) return "0円";
  if (n < 100_000) return "10万円未満";
  return `約${formatYen(Math.round(n / 100_000) * 100_000)}`;
}

export interface SpreadRow {
  label: string;
  own: number;
  related: number;
}
/** 広がりの図と表の行。上が金額の大きい段 */
export function spreadRows(own: AmountSpread, related: AmountSpread): SpreadRow[] {
  const man = SPREAD_STEP / 10_000;
  const bands = own.bands.map((n, i) => ({
    label: i === 0 ? `${formatNumber(man)}万円未満` : `${formatNumber(man * i)}万円台`,
    own: n,
    related: related.bands[i] ?? 0,
  }));
  return [
    { label: "1億円以上", own: own.over, related: related.over },
    ...bands.reverse(),
    { label: "0円", own: own.zero, related: related.zero },
  ];
}

export interface SpreadSize {
  /** 図の幅 */
  w: number;
  /** 点と点の間隔 */
  pitch: number;
  /** 1列に縦に並べる点の数 */
  stack: number;
  /** まん中の金額の欄の幅 */
  label: number;
  font: number;
}
/** 図の端に書く数字のための余白（数字3けた分） */
const countWidth = (s: Pick<SpreadSize, "font">) => 5 + s.font * 2;
/** いちばん多い段が図に収まる、1列の点の数（min より少なくはしない） */
export function fitStack(most: number, s: Omit<SpreadSize, "stack">, min: number): number {
  const columns = Math.floor((s.w / 2 - s.label / 2 - countWidth(s)) / s.pitch);
  return Math.max(min, Math.ceil(most / columns));
}
/** 点の置き場所。まん中から外へ、1列ずつ積む。どの段も高さは同じなので、長さが団体の数になる。いっぱいにならない列は、段のまん中に寄せる */
export function spreadDots(n: number, side: "left" | "right", s: SpreadSize) {
  const inner = s.w / 2 + (side === "left" ? -1 : 1) * (s.label / 2 + s.pitch / 2);
  return Array.from({ length: n }, (_, i) => ({
    x: inner + (side === "left" ? -1 : 1) * Math.floor(i / s.stack) * s.pitch,
    y:
      ((i % s.stack) + (s.stack - Math.min(s.stack, n - Math.floor(i / s.stack) * s.stack)) / 2) *
      s.pitch,
  }));
}
