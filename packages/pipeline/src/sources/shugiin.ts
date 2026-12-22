/**
 * 衆議院のウェブサイト（議員一覧・議員プロフィール）。
 *
 * 利用の条件は docs/plan.md の決定事項19：
 * - 取り込むのは事実の項目だけ（氏名・ふりがな・会派・選挙区・当選回数・生年月など）。
 *   経歴の文章と写真は使わず、保存もしない（ここでは文章から事実を読み取るだけ）
 * - 取得は1日1回まで、必要なページだけ、同じホストへの間隔は3秒以上
 * ページは Shift_JIS。作りが想定と違うときは例外にして止める（黙って読み飛ばさない）。
 */
import { cellText } from "../util/html.ts";

const ORIGIN = "https://www.shugiin.go.jp";

export const SHUGIIN_SITE = {
  origin: ORIGIN,
  host: "www.shugiin.go.jp",
  publisher: "衆議院",
  licenseId: "shugiin",
  /** 同じホストへの、前の取得が終わってから次を送るまでの間隔（決定事項19） */
  minIntervalMs: 3000,
  robotsUrl: `${ORIGIN}/robots.txt`,
  termsUrl: `${ORIGIN}/internet/itdb_annai.nsf/html/statics/link.html`,
} as const;

/** 議員一覧（50音順）。あ行〜わ行の10ページ */
export const MEMBER_LIST_PAGES = 10;
export function memberListUrl(page: number): string {
  if (!Number.isInteger(page) || page < 1 || page > MEMBER_LIST_PAGES)
    throw new Error(`議員一覧のページ番号が範囲外: ${page}`);
  return `${ORIGIN}/internet/itdb_annai.nsf/html/statics/syu/${page}giin.htm`;
}

/** 会派名及び会派別所属議員数 */
export const FACTION_COUNTS_URL = `${ORIGIN}/internet/itdb_annai.nsf/html/statics/shiryo/kaiha_m.htm`;

export function decodeShiftJis(body: Uint8Array): string {
  return new TextDecoder("shift_jis", { fatal: true }).decode(body);
}

/** 解散から選挙のあとの国会の召集のころまで、議員一覧などのページに出る案内 */
const UNAVAILABLE_TEXT = "こちらの情報はご覧いただくことができません";

/** 衆議院のサイトが、ページの中身をいまは見せていない */
export class ShugiinUnavailableError extends Error {
  /**
   * 解散のときに見られなくなると分かっているページ（議員一覧・会派別の議員数・委員名簿の一覧）か。
   * 議員1人のプロフィールや1つの委員会の名簿だけが見られないのは、解散では説明が付かない
   */
  readonly wholeSection: boolean;
  constructor(url: string) {
    super(`「ご覧いただくことができません」と案内されている: ${url}`);
    this.wholeSection =
      url === FACTION_COUNTS_URL ||
      url === COMMITTEE_LIST_URL ||
      Array.from({ length: MEMBER_LIST_PAGES }, (_, i) => memberListUrl(i + 1)).includes(url);
  }
}

/**
 * ページの文字を、コメントを除いて読む。「ご覧いただくことができません」と案内しているページなら、中身を返さずに知らせる。
 * 案内は、ふだんのページにもコメントとして入っていることがあり、見られないあいだは、前の表や一覧がコメントの中に残る。
 * コメントを除くのは、どちらも取り違えないため（案内の言い回しが変わっても、古い表を読まない）
 */
export function shugiinPage(body: Uint8Array, url: string): string {
  const html = decodeShiftJis(body).replace(/<!--[\s\S]*?-->/g, "");
  if (cellText(html).includes(UNAVAILABLE_TEXT)) throw new ShugiinUnavailableError(url);
  return html;
}

/** 全角・半角の空白をまとめて半角1つに */
const squeeze = (s: string) => s.replace(/[\s　]+/g, " ").trim();

/** 和暦の漢数字（元・一〜九・十・百）を数に */
export function kanjiNumber(s: string): number {
  if (s === "元") return 1;
  const digits: Record<string, number> = {
    〇: 0,
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };
  let total = 0;
  let current = 0;
  for (const ch of s) {
    if (ch in digits) current = current * 10 + (digits[ch] ?? 0);
    else if (ch === "十" || ch === "百") {
      const unit = ch === "十" ? 10 : 100;
      total += (current === 0 ? 1 : current) * unit;
      current = 0;
    } else throw new Error(`漢数字ではありません: ${s}`);
  }
  return total + current;
}

const ERA_START: Record<string, number> = {
  明治: 1868,
  大正: 1912,
  昭和: 1926,
  平成: 1989,
  令和: 2019,
};

/** 和暦の年を西暦に（例：昭和, 29 → 1954） */
export function westernYear(era: string, year: number): number {
  const start = ERA_START[era];
  if (start === undefined) throw new Error(`元号が分かりません: ${era}`);
  return start + year - 1;
}

/** 一覧の「選挙区」欄 */
export type ListedDistrict =
  { kind: "single-member"; pref: string; number: number } | { kind: "pr-block"; block: string };

export interface ListedMember {
  /** 氏名（「君」を除き、姓と名の間を半角空白1つに） */
  name: string;
  nameKana: string;
  /** 会派の略称（一覧の表記のまま） */
  factionShort: string;
  district: ListedDistrict;
  /** 衆議院での当選回数 */
  timesElected: number;
  /** 参議院での当選回数（「1（参2）」の 2。なければ null） */
  councillorTimesElected: number | null;
  /**
   * 議員プロフィールの URL。一覧の行にリンクがなければ null（総選挙のあと、個別のページができるまで。
   * これまでは3か月から半年ほど。docs/data-pipeline.md の「総選挙の前後の衆議院のサイト」）
   */
  profileUrl: string | null;
}

export interface MemberListPage {
  /** 「令和8年9月28日現在」の日付（YYYY-MM-DD） */
  asOf: string;
  members: ListedMember[];
}

/** 「令和8年9月28日」→ 2026-09-28（数字は半角・全角のどちらでも） */
export function warekiDate(s: string): string {
  const m = /^(明治|大正|昭和|平成|令和)(元|\d+)年(\d+)月(\d+)日$/.exec(toHalfWidth(squeeze(s)));
  if (!m) throw new Error(`和暦の日付を読めません: ${s}`);
  const [, era = "", y = "", mo = "", d = ""] = m;
  const year = westernYear(era, y === "元" ? 1 : Number(y));
  return `${year}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function toHalfWidth(s: string): string {
  return s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

export function parseDistrictCell(text: string): ListedDistrict {
  const t = squeeze(toHalfWidth(text));
  const pr = /^（比）(\S+)$/.exec(t);
  if (pr?.[1]) return { kind: "pr-block", block: pr[1] };
  const smd = /^(\D+?)(\d+)$/.exec(t);
  if (smd?.[1] && smd[2]) return { kind: "single-member", pref: smd[1], number: Number(smd[2]) };
  throw new Error(`選挙区の欄を読めません: ${text}`);
}

export function parseTimesCell(text: string): { times: number; councillor: number | null } {
  const t = squeeze(toHalfWidth(text)).replace(/\s/g, "");
  const m = /^(\d+)(?:（参(\d+)）)?$/.exec(t);
  if (!m?.[1]) throw new Error(`当選回数の欄を読めません: ${text}`);
  return { times: Number(m[1]), councillor: m[2] ? Number(m[2]) : null };
}

/** 議員一覧（50音順）の1ページを読む */
export function parseMemberList(html: string, pageUrl: string): MemberListPage {
  const asOfMatch =
    /([明大昭平令][治正和成]\s*(?:元|[0-9０-９]+)年[0-9０-９]+月[0-9０-９]+日)現在/.exec(html);
  if (!asOfMatch?.[1]) throw new Error(`「現在」の日付がありません: ${pageUrl}`);
  const asOf = warekiDate(asOfMatch[1]);

  const header = /<TD[^>]*>[\s\S]*?氏名[\s\S]*?ふりがな[\s\S]*?会派[\s\S]*?選挙区[\s\S]*?当選回数/i;
  if (!header.test(html))
    throw new Error(
      `一覧の見出し（氏名・ふりがな・会派・選挙区・当選回数）がありません: ${pageUrl}`,
    );

  const members: ListedMember[] = [];
  for (const row of html.matchAll(/<TR\b[^>]*>([\s\S]*?)<\/TR>/gi)) {
    const inner = row[1] ?? "";
    const href = /<a\b[^>]*href\s*=\s*['"]?([^'"\s>]*itdb_giinprof\.nsf[^'"\s>]*)/i.exec(
      inner,
    )?.[1];
    const cells = [...inner.matchAll(/<TD\b[^>]*>([\s\S]*?)<\/TD>/gi)].map((c) =>
      cellText(c[1] ?? ""),
    );
    // リンクのない行は、5つの欄があり氏名が「君」で終わるものだけを議員の行とみる（見出しの行などを除く）
    if (!href && !(cells.length === 5 && cells[0]?.endsWith("君"))) continue;
    if (cells.length !== 5)
      throw new Error(`一覧の行の欄が ${cells.length} 個: ${cells.join(" | ")}`);
    const [nameCell = "", kana = "", faction = "", district = "", times = ""] = cells;
    if (!nameCell.endsWith("君"))
      throw new Error(`氏名の欄が「君」で終わっていません: ${nameCell}`);
    const t = parseTimesCell(times);
    members.push({
      name: squeeze(nameCell.slice(0, -1)),
      nameKana: squeeze(kana),
      factionShort: squeeze(faction),
      district: parseDistrictCell(district),
      timesElected: t.times,
      councillorTimesElected: t.councillor,
      profileUrl: href ? new URL(href, pageUrl).toString() : null,
    });
  }
  return { asOf, members };
}

/** 当選した回（「当選三回（49補50 51）」の1つ1つ） */
export interface ElectedTerm {
  /** 総選挙の回次（補欠選挙・繰上当選は、その回の総選挙の後の任期中） */
  term: number;
  via: "general" | "by-election" | "replacement";
}

/** 議員プロフィールから読み取る事実 */
export interface ProfileFacts {
  name: string;
  nameKana: string;
  /** 見出しの氏名の前の肩書（「衆議院議長」など）。なければ null */
  headingTitle: string | null;
  /** 選出（例：「小選挙区（岡山県第一区）」「比例代表（北関東）」） */
  electedFrom: string;
  /** 会派（正式名） */
  factionName: string;
  /** 経歴の冒頭の生年（月日）。書かれていなければ null */
  birth: BirthReading | null;
  /**
   * 経歴に書かれた、職員として勤務した府省庁（書かれたとおりの名前。旧省庁を含む）。なければ空。
   * 経歴の文章そのものがなければ null（勤務の記載がないのではなく、確かめられない。#103）。
   * 読み方は ministriesFromCareer（docs/plan.md の決定事項23）
   */
  ministries: string[] | null;
  /** 当選した回。書かれていなければ null */
  electedTerms: ElectedTerm[] | null;
  /** 当選回数（文章中の「当選〇回」） */
  timesElected: number | null;
  /** 「令和8年4月現在」（YYYY-MM または YYYY-MM-DD） */
  asOf: string | null;
}

const HEADING_TITLES = ["衆議院議長", "衆議院副議長"];
const KANJI = "〇一二三四五六七八九十";

/** 「49補50 51」→ 49補・50・51（補欠選挙・繰上当選の印のあとに空白がないことがある） */
export function parseElectedTerms(s: string): ElectedTerm[] {
  const t = toHalfWidth(s)
    .replace(/[\s　]+/g, " ")
    .trim();
  if (!/^(\d+(補|繰)?\s?)+$/.test(t)) throw new Error(`当選した回を読めません: ${s}`);
  return [...t.matchAll(/(\d+)(補|繰)?/g)].map((m) => ({
    term: Number(m[1]),
    via: m[2] === "補" ? "by-election" : m[2] === "繰" ? "replacement" : "general",
  }));
}

/** 漢数字か算用数字の数 */
const numberOf = (s: string) => (/^\d+$/.test(s) ? Number(s) : kanjiNumber(s));

/** 経歴の冒頭の生年（月日）の読み取り */
export interface BirthReading {
  /** YYYY / YYYY-MM / YYYY-MM-DD */
  date: string;
  /** 日付のあとの書き方。「生まれ」（生まれる・生れ・生を含む）か「出身」か */
  wording: "born" | "origin";
}

/**
 * 経歴の文章の冒頭の日付から、生年（月日）を読む。
 * 日付のあとの最初の文（。○まで）の、はじめの2つの区切り（、）に「生まれ」「出身」があるものだけを読む。
 * 例：「昭和二十九年六月…に生まれる」「一九八六年生」「昭和四十一年一月、…生まれ」
 *     「一九六二年（昭和三十七年）四月三十日、…に生まれる」「昭和三十五年…出身」（wording: origin）
 */
export function birthFromCareer(career: string): BirthReading | null {
  // 数字は漢数字（衆議院）でも算用数字（参議院。全角は半角にしてから渡す）でもよい
  const k = `(?:[${KANJI}]+|\\d{1,2})`;
  const m = new RegExp(
    `^(?:(明治|大正|昭和|平成)([元${KANJI}]+|\\d{1,2})|([〇一二三四五六七八九]{4}|\\d{4}))年(?:（[^）]*）)?(?:(${k})月)?(?:(${k})日)?`,
  ).exec(career);
  if (!m) return null;
  const [, era, eraYear, westernDigits, month, day] = m;
  const year =
    era && eraYear
      ? westernYear(era, numberOf(eraYear))
      : /^\d{4}$/.test(westernDigits ?? "")
        ? Number(westernDigits)
        : Number([...(westernDigits ?? "")].map((c) => KANJI.indexOf(c)).join(""));
  const segments = (career.slice(m[0].length).split(/[。○]/)[0] ?? "").split("、").slice(0, 2);
  // 「学生」「先生」の「生」は除く
  const born = segments.some((x) => /(^|[^学先])生(まれ|れ|$)/.test(x));
  const origin = segments.some((x) => x.includes("出身"));
  if (!born && !origin) return null;
  const pad = (x: string) => String(numberOf(x)).padStart(2, "0");
  const date = !month
    ? String(year)
    : day
      ? `${year}-${pad(month)}-${pad(day)}`
      : `${year}-${pad(month)}`;
  return { date, wording: born ? "born" : "origin" };
}

/**
 * 府省庁（内閣官房・内閣法制局・外局・旧省庁を含む）。会計検査院・人事院・国家公安委員会は府省庁ではないので含めない。
 * 検察庁は、検察官を含めない（決定事項23）ので含めない。長い名前を先に置く（「内閣府」より「内閣官房」など、部分一致を避ける）
 */
const MINISTRIES = [
  "内閣官房",
  "内閣法制局",
  "内閣府",
  "宮内庁",
  "公正取引委員会",
  "警察庁",
  "金融庁",
  "消費者庁",
  "こども家庭庁",
  "デジタル庁",
  "復興庁",
  "総務省",
  "法務省",
  "公安調査庁",
  "出入国在留管理庁",
  "外務省",
  "財務省",
  "国税庁",
  "文部科学省",
  "文化庁",
  "スポーツ庁",
  "厚生労働省",
  "農林水産省",
  "林野庁",
  "水産庁",
  "経済産業省",
  "資源エネルギー庁",
  "特許庁",
  "中小企業庁",
  "国土交通省",
  "観光庁",
  "気象庁",
  "海上保安庁",
  "環境省",
  "原子力規制委員会",
  "防衛省",
  "防衛装備庁",
  // 旧省庁・略称
  "大蔵省",
  "通商産業省",
  "通産省",
  "経産省",
  "自治省",
  "建設省",
  "運輸省",
  "郵政省",
  "厚生省",
  "労働省",
  "厚労省",
  "文部省",
  "文科省",
  "国交省",
  "農水省",
  "科学技術庁",
  "経済企画庁",
  "国土庁",
  "環境庁",
  "総理府",
  "総務庁",
  "行政管理庁",
  "北海道開発庁",
  "沖縄開発庁",
  "防衛庁",
  "食糧庁",
].sort((a, b) => b.length - a.length);

/** 職員として勤務したことを表す書き方（入省・入庁、職員、勤務、省庁の役職名） */
const SERVICE =
  /入省|入庁|職員|勤務|事務官|技官|課長|局長|部長|審議官|参事官|室長|企画官|調査官|書記官|理事官|係長|主計官|主査|次官|官房長|統括官|領事|専門官/;
/** 含めない書き方（決定事項23：民間からの出向・専門調査員など。政治任用の役職、審議会などの委員） */
const NOT_SERVICE =
  /出向|専門調査員|非常勤|任期付|研修|派遣|副大臣|政務官|政務次官|秘書官|補佐官|参与|顧問|長官|特命担当|担当相|審議会|委員(?!会)|構成員|大臣(?!官房)|所管|財団|社団|法人|協会|機構|公社|公団|事業団/;
/**
 * 検察官・自衛官として府省庁で勤務した経歴は含めない（決定事項23）。
 * 経歴にこれらがあれば、その府省庁（法務省、防衛省・防衛庁）での勤務は数えない
 */
const EXCLUDED_CAREERS: [RegExp, string[]][] = [
  [/検事|検察官/, ["法務省"]],
  [/自衛官|陸上自衛隊|海上自衛隊|航空自衛隊|自衛隊入隊/, ["防衛省", "防衛庁"]],
];
/** 学歴の項目の終わり（その次の項目は、最初の勤め先） */
const EDUCATION_END = /(卒業|修了|卒|中退|満期退学)(（[^）]*）)?$/;

/**
 * 経歴の文章から、職員として勤務した府省庁を読む（決定事項23）。次のどちらかで、出向・専門調査員・政治任用の役職などでないもの
 * 1. 府省庁の名前から次の区切り（、。○）までに、入省・入庁・役職名などがある（「大蔵省入省」「外務省課長」）
 * 2. 経歴の項目として府省庁の名前だけが書かれている（「○自治省、国土庁」「…卒業、通商産業省（現経済産業省）」
 *    「○厚生労働省で…」）。項目の先頭、学歴の直後、またはそうした府省庁の名前の続き
 */
export function ministriesFromCareer(career: string): string[] {
  const names = MINISTRIES.join("|");
  const found: string[] = [];
  const add = (name: string) => {
    if (!found.includes(name)) found.push(name);
  };
  for (const m of career.matchAll(new RegExp(`(?:旧)?(${names})[^、。○]{0,30}`, "g"))) {
    if (SERVICE.test(m[0]) && !NOT_SERVICE.test(m[0])) add(m[1] ?? "");
  }
  const date = `(?:(?:明治|大正|昭和|平成|令和)(?:[元${KANJI}]+|\\d{1,2})年(?:(?:[${KANJI}]+|\\d{1,2})月)?)?`;
  const bare = new RegExp(`^${date}(?:旧)?(${names})(?:（[^）]*）?|で.*)?$`);
  for (const item of career.split("○")) {
    const parts = item.split("、");
    let run = false;
    parts.forEach((part, i) => {
      const name = bare.exec(part)?.[1];
      const ok =
        name !== undefined &&
        !NOT_SERVICE.test(part) &&
        (i === 0 || run || EDUCATION_END.test(parts[i - 1] ?? ""));
      if (ok) add(name);
      run = ok;
    });
  }
  const excluded = EXCLUDED_CAREERS.filter(([re]) => re.test(career)).flatMap(([, orgs]) => orgs);
  return found.filter((name) => !excluded.includes(name));
}

/**
 * 議員プロフィールの本文から事実だけを読む。経歴の文章そのものは返さない。
 * 本文の作り：見出し「（肩書）氏名（ふりがな）」、「〇〇選出、会派名」、今の役職（ない人も複数の人もいる）、
 * 経歴の文章（○区切り）、「（令和8年4月現在）」（ない人もいる）
 */
export function parseProfile(html: string, url: string): ProfileFacts {
  const contents = /<div id="contents">([\s\S]*?)<\/div>\s*<div id="photo">/i.exec(html)?.[1];
  if (!contents) throw new Error(`本文がありません: ${url}`);
  const h2 = /<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(contents)?.[1];
  const heading = /^(.+?)（(.+?)）$/.exec(cellText(h2 ?? ""));
  if (!heading?.[1] || !heading[2]) throw new Error(`見出しを読めません: ${url}`);
  let name = squeeze(heading[1]);
  const headingTitle = HEADING_TITLES.find((t) => name.startsWith(`${t} `)) ?? null;
  if (headingTitle) name = name.slice(headingTitle.length + 1);

  const lines = (contents.split(/<\/h2>/i)[1] ?? "")
    .split(/<br\s*\/?>/i)
    .map((l) => cellText(l))
    .filter((l) => l !== "");
  const elected = /^(.+?)選出、(.+)$/.exec(lines[0] ?? "");
  if (!elected?.[1] || !elected[2])
    throw new Error(`選出・会派の行を読めません: ${url}「${lines[0]}」`);

  const asOfMatch = /^（(明治|大正|昭和|平成|令和)(元|\d+)年(\d+)月(?:(\d+)日)?現在）$/.exec(
    toHalfWidth(lines.at(-1) ?? ""),
  );
  let asOf: string | null = null;
  if (asOfMatch) {
    const y = westernYear(asOfMatch[1] ?? "", asOfMatch[2] === "元" ? 1 : Number(asOfMatch[2]));
    const ym = `${y}-${(asOfMatch[3] ?? "").padStart(2, "0")}`;
    asOf = asOfMatch[4] ? `${ym}-${asOfMatch[4].padStart(2, "0")}` : ym;
  }
  // 経歴の文章は「現在」の行の前の行（今の役職の行は、その前にある）。1行目（選出・会派の行）は経歴ではない
  const careerAt = lines.length - (asOf ? 2 : 1);
  const career = careerAt >= 1 ? (lines[careerAt] ?? "") : "";

  const terms = new RegExp(`当選([${KANJI}]+)回（([^）]*)）`).exec(career);
  return {
    name,
    nameKana: squeeze(heading[2]),
    headingTitle,
    electedFrom: elected[1],
    factionName: squeeze(elected[2]),
    birth: birthFromCareer(career),
    ministries: career === "" ? null : ministriesFromCareer(career),
    electedTerms: terms?.[2] ? parseElectedTerms(terms[2]) : null,
    timesElected: terms?.[1] ? kanjiNumber(terms[1]) : null,
    asOf,
  };
}

/** 会派名及び会派別所属議員数の1行 */
export interface FactionCount {
  /** 会派名（正式名） */
  name: string;
  /** 会派略称。無所属は空 */
  shortName: string;
  members: number;
  /** 女性議員数（内数） */
  women: number;
}

export interface FactionCountsPage {
  /** 「令和8年9月28日現在」の日付（YYYY-MM-DD） */
  asOf: string;
  factions: FactionCount[];
  vacancies: number;
  total: number;
  totalWomen: number;
}

/**
 * 会派名及び会派別所属議員数（「（ ）内は女性議員で、内数です。」）。
 * 会派の行の合計と欠員が「計」と合わなければ止める
 */
export function parseFactionCounts(html: string): FactionCountsPage {
  if (!/（\s*）内は女性議員で、内数です/.test(cellText(html)))
    throw new Error("会派別の議員数：「（ ）内は女性議員で、内数です。」の注記がありません");
  const table = /<table\b[^>]*>\s*<caption>([\s\S]*?)<\/caption>([\s\S]*?)<\/table>/i.exec(html);
  if (!table) throw new Error("会派別の議員数：見出し付きの表がありません");
  const asOf = warekiDate(cellText(table[1] ?? "").replace(/現在$/, ""));
  const count = (s: string) => {
    const m = /^(\d+)(?:（(\d+)）)?$/.exec(toHalfWidth(s).replace(/\s/g, ""));
    if (!m?.[1]) throw new Error(`会派別の議員数：人数を読めません「${s}」`);
    return { n: Number(m[1]), women: m[2] === undefined ? null : Number(m[2]) };
  };

  const factions: FactionCount[] = [];
  let vacancies: number | null = null;
  let total: { n: number; women: number | null } | null = null;
  for (const row of (table[2] ?? "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...(row[1] ?? "").matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) =>
      cellText(c[1] ?? ""),
    );
    if (cells.length === 0) continue; // 見出しの行（th）
    if (cells.length === 3) {
      const [name = "", shortName = "", n = ""] = cells;
      const c = count(n);
      if (c.women === null) throw new Error(`会派別の議員数：女性議員数がありません「${name}」`);
      factions.push({ name, shortName, members: c.n, women: c.women });
    } else if (cells.length === 2 && cells[0] === "欠員") vacancies = count(cells[1] ?? "").n;
    else if (cells.length === 2 && cells[0] === "計") total = count(cells[1] ?? "");
    else throw new Error(`会派別の議員数：行を読めません「${cells.join(" | ")}」`);
  }
  if (total === null || total.women === null)
    throw new Error("会派別の議員数：「計」の行がありません");
  const sum = factions.reduce((n, f) => n + f.members, 0) + (vacancies ?? 0);
  const sumWomen = factions.reduce((n, f) => n + f.women, 0);
  if (sum !== total.n || sumWomen !== total.women)
    throw new Error(
      `会派別の議員数：会派の合計 ${sum}（女性 ${sumWomen}）が計 ${total.n}（女性 ${total.women}）と合いません`,
    );
  return { asOf, factions, vacancies: vacancies ?? 0, total: total.n, totalWomen: total.women };
}

/** 国会会期一覧（衆議院の解散の日を読む。決定事項47） */
export const SESSIONS_URL = `${ORIGIN}/internet/itdb_annai.nsf/html/statics/shiryo/kaiki.htm`;

/** 国会会期一覧の、解散で終わった会期 */
export interface Dissolution {
  /** 国会回次（第220回なら 220） */
  session: number;
  /** 解散の日（YYYY-MM-DD） */
  date: string;
}

/** 「平成 8年 9月27日」の桁をそろえる空白を除く */
const noSpace = (s: string) => s.replace(/[\s　]/g, "");

/** 国会会期一覧は、第1回（昭和22年）からの全会期を載せている。これより少なければ作りが変わったとみる */
const MIN_SESSIONS = 200;

/**
 * 国会会期一覧から、解散で終わった会期を新しい順に読む。解散した会期は、会期終了日の欄が「（令和8年1月23日　解散）」。
 * 会期中の欄は空（コメントは除いてから読む）。表の見出し・回次の並び・日付が想定と違えば止める
 * （読み違えた日で、解散中と決めないため）
 */
export function parseDissolutions(html: string): Dissolution[] {
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)]
    .map((m) => m[1] ?? "")
    .filter(
      (t) => cellText(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i.exec(t)?.[1] ?? "") === "会期の一覧",
    );
  if (tables.length !== 1)
    throw new Error(`国会会期一覧：見出し「会期の一覧」の表が ${tables.length} 個あります`);
  const rows = [...(tables[0] ?? "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(
    (r) => r[1] ?? "",
  );
  const heads = [...(rows[0] ?? "").matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((c) =>
    cellText(c[1] ?? ""),
  );
  if (heads.slice(0, 3).join("|") !== "国会回次|召集日|会期終了日")
    throw new Error(`国会会期一覧：表の見出しが想定と違います「${heads.join(" | ")}」`);

  const out: Dissolution[] = [];
  let before: number | null = null;
  for (const row of rows.slice(1)) {
    const [session = "", convened = "", end = ""] = [
      ...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),
    ].map((c) => cellText(c[1] ?? ""));
    const n = /^第(\d+)回（(?:常会|臨時会|特別会)）$/.exec(toHalfWidth(session).replace(/\s/g, ""));
    if (!n?.[1]) throw new Error(`国会会期一覧：国会回次を読めません「${session}」`);
    const number = Number(n[1]);
    // 新しい回から1つずつ並んでいる
    if (before !== null && number !== before - 1)
      throw new Error(`国会会期一覧：第${before}回の次が第${number}回になっています`);
    before = number;
    const convenedOn = warekiDate(noSpace(convened));
    const dissolved = /^（(.+?)\s*解散）$/.exec(end);
    if (dissolved?.[1]) {
      const date = warekiDate(noSpace(dissolved[1]));
      if (date < convenedOn)
        throw new Error(
          `国会会期一覧：第${number}回の解散の日 ${date} が召集日 ${convenedOn} より前です`,
        );
      out.push({ session: number, date });
    } else if (end !== "") warekiDate(noSpace(end)); // 会期終了日も日付として読めることを確かめる
  }
  if (before !== 1)
    throw new Error(`国会会期一覧：第1回までそろっていません（いちばん古い行が第${before}回）`);
  if (rows.length - 1 < MIN_SESSIONS)
    throw new Error(`国会会期一覧：会期が ${rows.length - 1} 回分しかありません`);
  return out;
}

/** 委員名簿（委員会・審査会の一覧） */
export const COMMITTEE_LIST_URL = `${ORIGIN}/internet/itdb_iinkai.nsf/html/iinkai/list.htm`;

export type CommitteeKind = "standing" | "special" | "council";

export interface ListedCommittee {
  name: string;
  kind: CommitteeKind;
  /** 委員名簿のページ */
  url: string;
}

const SECTION_KINDS: [RegExp, CommitteeKind][] = [
  [/^【常任委員会】$/, "standing"],
  [/^【特別委員会】$/, "special"],
  [/^【.+審査会】$/, "council"],
];

/** 委員名簿の一覧：見出し（【常任委員会】【特別委員会】【〇〇審査会】）ごとに、委員会の名前と委員名簿のページを読む */
export function parseCommitteeList(html: string, pageUrl: string): ListedCommittee[] {
  const out: ListedCommittee[] = [];
  for (const part of html.split(/<H2\b[^>]*>/i).slice(1)) {
    const heading = cellText(part.split(/<\/H2>/i)[0] ?? "");
    const kind = SECTION_KINDS.find(([re]) => re.test(heading))?.[1];
    if (!kind) throw new Error(`委員名簿の一覧：見出しを読めません「${heading}」`);
    for (const m of part.matchAll(
      /<A\b[^>]*\bhref\s*=\s*"(iin_[a-z]\d+\.htm)"[^>]*>([\s\S]*?)<\/A>/gi,
    )) {
      out.push({ name: cellText(m[2] ?? ""), kind, url: new URL(m[1] ?? "", pageUrl).toString() });
    }
  }
  if (out.length === 0) throw new Error("委員名簿の一覧：委員会が1つもありません");
  return out;
}

/** 委員名簿の1行 */
export interface RosterMember {
  /** 役職（委員長・理事・委員、審査会は会長・幹事・委員） */
  title: string;
  name: string;
  nameKana: string;
  factionShort: string;
}

export interface CommitteeRoster {
  /** 見出しの委員会の名前（「内閣委員会」） */
  name: string;
  /** 「令和8年11月2日現在」（YYYY-MM-DD） */
  asOf: string;
  members: RosterMember[];
  vacancies: number;
}

/**
 * 委員会ごとの委員名簿。名簿の表（役職・氏名・ふりがな・会派）を読み、
 * 下の集計の表（委員 N名、委員長・理事などの人数、欠員）と人数が合わなければ止める
 */
export function parseCommitteeRoster(html: string, url: string): CommitteeRoster {
  const asOfMatch =
    /((?:明治|大正|昭和|平成|令和)[\s　]*(?:元|[0-9０-９\s]+)年[0-9０-９\s]+月[0-9０-９\s]+日)現在/.exec(
      html,
    );
  if (!asOfMatch?.[1]) throw new Error(`委員名簿：「現在」の日付がありません: ${url}`);
  const asOf = warekiDate(asOfMatch[1].replace(/[\s　]/g, ""));
  const h4 = cellText(/<H4\b[^>]*>([\s\S]*?)<\/H4>/i.exec(html)?.[1] ?? "");
  const name = h4.replace(/\s*委員名簿$/, "");
  if (!name || name === h4) throw new Error(`委員名簿：見出しを読めません「${h4}」: ${url}`);

  const tables = [...html.matchAll(/<TABLE\b[^>]*>([\s\S]*?)<\/TABLE>/gi)].map((m) => m[1] ?? "");
  const rowsOf = (t: string) =>
    [...t.matchAll(/<TR\b[^>]*>([\s\S]*?)<\/TR>/gi)]
      .map((r) =>
        [...(r[1] ?? "").matchAll(/<TD\b[^>]*>([\s\S]*?)<\/TD>/gi)].map((c) =>
          cellText(c[1] ?? ""),
        ),
      )
      .filter((cells) => cells.length > 0);
  const main = tables.filter((t) => t.includes("IIN.YAKUSHOKU"));
  const summary = tables.filter((t) => /class="td_1_1"/i.test(t));
  if (main.length !== 1 || summary.length !== 1)
    throw new Error(`委員名簿：名簿の表 ${main.length} 個・集計の表 ${summary.length} 個: ${url}`);

  const members = rowsOf(main[0] ?? "").map((cells): RosterMember => {
    const [title = "", nameCell = "", kana = "", faction = ""] = cells;
    if (cells.length !== 4 || !nameCell.endsWith("君"))
      throw new Error(`委員名簿：行を読めません「${cells.join(" | ")}」: ${url}`);
    return {
      title,
      name: squeeze(nameCell.slice(0, -1)),
      nameKana: squeeze(kana),
      factionShort: squeeze(faction),
    };
  });

  // 集計の表：委員 35名（3名）、委員長 1名、理事 8名、欠員 0名（委員は役職のある人を含む）
  const counts = new Map<string, number>();
  for (const cells of rowsOf(summary[0] ?? "")) {
    const label = (cells[0] ?? "").replace(/[\s　]/g, "");
    const n = /^(\d+)名$/.exec(toHalfWidth(cells[1] ?? "").replace(/\s/g, ""));
    if (!label || !n?.[1])
      throw new Error(`委員名簿：集計の行を読めません「${cells.join(" | ")}」: ${url}`);
    counts.set(label, Number(n[1]));
  }
  const total = counts.get("委員");
  if (total === undefined || total !== members.length)
    throw new Error(
      `委員名簿：名簿の人数 ${members.length} が集計の委員 ${total} と合いません: ${url}`,
    );
  let titled = 0;
  for (const [label, n] of counts) {
    if (label === "委員" || label === "欠員") continue;
    const rows = members.filter((m) => m.title === label).length;
    if (rows !== n)
      throw new Error(`委員名簿：${label}が名簿では ${rows} 人、集計では ${n} 人: ${url}`);
    titled += n;
  }
  const plain = members.filter((m) => m.title === "委員").length;
  if (titled + plain !== members.length)
    throw new Error(
      `委員名簿：集計にない役職があります（${[...new Set(members.map((m) => m.title))].join("、")}）: ${url}`,
    );
  return { name, asOf, members, vacancies: counts.get("欠員") ?? 0 };
}

/** robots.txt で、User-agent: * に対して path が禁止されているか（Allow は見ない簡易版） */
export function disallowedByRobots(robots: string, path: string): boolean {
  let applies = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = (m[1] ?? "").toLowerCase();
    const value = (m[2] ?? "").trim();
    if (key === "user-agent") applies = value === "*" || /gikai-lens/i.test(value);
    else if (key === "disallow" && applies && value !== "" && path.startsWith(value)) return true;
  }
  return false;
}
