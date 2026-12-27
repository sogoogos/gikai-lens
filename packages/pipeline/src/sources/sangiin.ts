/**
 * 参議院のウェブサイト（参議院ホームページ）の議員情報・委員名簿のページを読む。
 * 取得と掲載の条件は docs/plan.md の決定事項32（決定事項19と同じ条件に、参議院の回答の条件を足したもの）。
 * - 事実の項目だけを読む。経歴の文章そのものは返さない（生年と府省庁での勤務だけを読む）
 * - 議員の氏名は一覧の表記のまま（通称を使う人の本名「[…]」は読まない。決定事項16と同じ）
 */
import { cellText } from "../util/html.ts";
import { birthFromCareer, ministriesFromCareer, warekiDate } from "./shugiin.ts";

const ORIGIN = "https://www.sangiin.go.jp";

export const SANGIIN_SITE = {
  origin: ORIGIN,
  host: "www.sangiin.go.jp",
  /** 出典の発行者。リンク先が参議院ホームページのコンテンツだと分かる名前にする（決定事項32） */
  publisher: "参議院ホームページ",
  licenseId: "sangiin",
  /** 同じホストへの、前の取得が終わってから次を送るまでの間隔（決定事項19・32） */
  minIntervalMs: 3000,
  topUrl: `${ORIGIN}/`,
  termsUrl: `${ORIGIN}/jpn/footer/chosaku.html`,
} as const;

/** 議員情報のページ。議員一覧などのページの URL は国会の回次で変わるので、ここからリンクの名前でたどる */
export const MEMBER_INDEX_URL = `${ORIGIN}/jpn/gikai/giin_index.html`;
/** 委員会のページ（常任委員会・特別委員会）・調査会のページ・審査会のページ */
export const COMMITTEE_INDEX_URLS = {
  committees: `${ORIGIN}/jpn/gikai/kon_kokkai/iin.html`,
  research: `${ORIGIN}/jpn/gikai/kon_kokkai/cho.html`,
  constitution: `${ORIGIN}/jpn/gikai/kon_kokkai/ken.html`,
  ethics: `${ORIGIN}/jpn/gikai/kon_kokkai/seirin.html`,
} as const;

const squeeze = (s: string) => s.replace(/[\s　]+/g, " ").trim();
const toHalfWidth = (s: string) =>
  s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
/** HTML のコメント（ページに古い内容が残されている）を除く */
const withoutComments = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "");
const links = (html: string) =>
  [...withoutComments(html).matchAll(/<a\b[^>]*\bhref\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map(
    (m) => ({ href: m[1] ?? "", label: cellText(m[2] ?? "") }),
  );

/** 参議院のサイトの中の URL にする（ほかのホストへのリンクは使わない） */
function onSite(href: string, base: string): string {
  const u = new URL(href, base);
  if (u.host !== SANGIIN_SITE.host)
    throw new Error(`参議院のサイトの外へのリンク: ${u.toString()}`);
  u.hash = "";
  return u.toString();
}

/** 「令和8年12月8日現在」の日付（YYYY-MM-DD） */
function asOfDate(html: string, where: string): string {
  const m =
    /((?:明治|大正|昭和|平成|令和)[\s　]*(?:元|[0-9０-９]+)[\s　]*年[\s　]*[0-9０-９]+[\s　]*月[\s　]*[0-9０-９]+[\s　]*日)[\s　]*現在/.exec(
      withoutComments(html),
    );
  if (!m?.[1]) throw new Error(`${where}：「現在」の日付がありません`);
  return warekiDate(m[1].replace(/[\s　]/g, ""));
}

// ---- 議員情報のページ ----

export interface MemberPages {
  /** 議員一覧（５０音順） */
  list: string;
  /** 会派別所属議員数一覧 */
  factionCounts: string;
  /** 参議院会派名一覧（正式名と略称） */
  factionNames: string;
  /** 参議院役員等一覧（議長・副議長） */
  officers: string;
}

const MEMBER_PAGE_LABELS: [keyof MemberPages, RegExp][] = [
  ["list", /^議員一覧（[５5][０0]音順）$/],
  ["factionCounts", /^会派別所属議員数一覧$/],
  ["factionNames", /^参議院会派名一覧$/],
  ["officers", /^参議院役員等一覧$/],
];

/** 議員情報のページから、議員一覧などのページの URL をリンクの名前で探す。見つからない・複数あるときは止める */
export function findMemberPages(html: string, pageUrl: string): MemberPages {
  const all = links(html);
  const out: Partial<MemberPages> = {};
  for (const [key, re] of MEMBER_PAGE_LABELS) {
    const found = [
      ...new Set(all.filter((l) => re.test(l.label)).map((l) => onSite(l.href, pageUrl))),
    ];
    if (found.length !== 1)
      throw new Error(`議員情報のページ：「${re.source}」のリンクが ${found.length} 個`);
    out[key] = found[0];
  }
  return out as MemberPages;
}

// ---- 議員一覧（５０音順） ----

export interface ListedCouncillor {
  /** 氏名（通称を使う人は通称。姓と名の間は半角空白1つ） */
  name: string;
  nameKana: string;
  /** 会派の略称（一覧の表記のまま） */
  factionShort: string;
  /** 「比例」か、選挙区の名前（「東京」「鳥取・島根」） */
  district: string;
  /** 任期満了の日（YYYY-MM-DD） */
  termEnds: string;
  /** 議員個人の紹介ページの URL */
  profileUrl: string;
}

export interface CouncillorList {
  asOf: string;
  members: ListedCouncillor[];
}

const rowsOf = (table: string) =>
  [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) => r[1] ?? "");
const cellsOf = (row: string) =>
  [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1] ?? "");
function tableBySummary(html: string, summary: RegExp, where: string): string {
  const tables = [
    ...withoutComments(html).matchAll(/<table\b([^>]*)>([\s\S]*?)<\/table>/gi),
  ].filter((m) => summary.test(/summary="([^"]*)"/i.exec(m[1] ?? "")?.[1] ?? ""));
  if (tables.length !== 1) throw new Error(`${where}：表が ${tables.length} 個`);
  return tables[0]?.[2] ?? "";
}
const profileHref = (cell: string) =>
  /<a\b[^>]*\bhref\s*=\s*"([^"]*profile\/\d+\.htm)"/i.exec(cell)?.[1];

/** 氏名の欄：「姓　　名[本名]」→「姓 名」（本名は読まない） */
export function listedName(cell: string): string {
  const t = cellText(cell).replace(/\[[^\]]*\]$/, "");
  // 氏名の欄は文に入れない（本名が書かれていることがあり、取り込みのログは公開されるため）
  if (/[[\]]/.test(t)) throw new Error("氏名の欄を読めません（本名の「[…]」の書き方が違う）");
  return squeeze(t);
}

export function parseCouncillorList(html: string, pageUrl: string): CouncillorList {
  const where = "議員一覧";
  const asOf = asOfDate(html, where);
  const members: ListedCouncillor[] = [];
  let rowNumber = 0;
  for (const row of rowsOf(tableBySummary(html, /^議員一覧/, where))) {
    const cells = cellsOf(row);
    if (cells.length === 0) continue;
    rowNumber++;
    const href = profileHref(cells[0] ?? "");
    // 行の中身（氏名の欄には本名が書かれていることがある）は文に入れず、何行目か・紹介ページで示す
    const at = `${where}の${rowNumber}行目${href ? `（${href}）` : ""}`;
    if (cells.length !== 6 || !href)
      throw new Error(
        `${at}を読めません（欄が ${cells.length} 個${href ? "" : "、紹介ページのリンクがない"}）`,
      );
    const name = (() => {
      try {
        return listedName(cells[0] ?? "");
      } catch (e) {
        throw new Error(`${at}：${e instanceof Error ? e.message : String(e)}`);
      }
    })();
    members.push({
      name,
      nameKana: squeeze(cellText(cells[1] ?? "")),
      factionShort: squeeze(cellText(cells[2] ?? "")),
      district: squeeze(cellText(cells[3] ?? "")),
      termEnds: warekiDate(cellText(cells[4] ?? "")),
      profileUrl: onSite(href, pageUrl),
    });
  }
  if (members.length === 0) throw new Error(`${where}：議員が1人もいません`);
  return { asOf, members };
}

// ---- 参議院会派名一覧（正式名と略称） ----

export interface FactionName {
  name: string;
  shortName: string;
}

/** 会派名と略称の表。コメントに残された古い会派は読まない */
export function parseFactionNames(html: string): FactionName[] {
  const body = withoutComments(html);
  const out: FactionName[] = [];
  for (const table of body.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = rowsOf(table[1] ?? "").map((r) =>
      [...r.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
        squeeze(cellText(c[1] ?? "")),
      ),
    );
    if (!rows.some((c) => c[0] === "会派名" && c[1] === "略称")) continue;
    for (const [name = "", shortName = ""] of rows) {
      if (name === "会派名" || name === "" || shortName === "") continue;
      out.push({ name, shortName });
    }
  }
  if (out.length === 0) throw new Error("参議院会派名一覧：会派が1つもありません");
  return out;
}

// ---- 会派別所属議員数一覧 ----

/** 任期満了の日ごとの人数（比例・選挙区・合計） */
export interface TermCount {
  pr: number;
  district: number;
  total: number;
}

export interface CouncillorFactionCount {
  /** 会派の正式名（会派に属しない議員は「各派に属しない議員」） */
  name: string;
  members: number;
  women: number;
  /** 任期満了の日（YYYY-MM-DD）ごとの人数 */
  byTerm: Record<string, TermCount>;
}

export interface CouncillorFactionCounts {
  asOf: string;
  factions: CouncillorFactionCount[];
  total: number;
  totalWomen: number;
  vacancies: number;
  /** 総定数 */
  seats: number;
}

export const NON_FACTION = "各派に属しない議員";

const count = (s: string, where: string): { n: number; women: number | null } => {
  const m = /^(\d+)(?:\((\d+)\))?$/.exec(
    toHalfWidth(s).replace(/[\s　（）]/g, (c) => (c === "（" ? "(" : c === "）" ? ")" : "")),
  );
  if (!m?.[1]) throw new Error(`${where}：人数を読めません「${s}」`);
  return { n: Number(m[1]), women: m[2] === undefined ? null : Number(m[2]) };
};

/**
 * 会派別所属議員数一覧：会派ごとの議員数（女性）と、任期満了の日ごとの比例・選挙区の人数。
 * 合計・欠員・総定数の行と、会派の合計が合わなければ止める
 */
export function parseCouncillorFactionCounts(html: string): CouncillorFactionCounts {
  const where = "会派別所属議員数一覧";
  const asOf = asOfDate(html, where);
  const table = tableBySummary(html, /^会派別所属議員数$/, where);
  const terms = [...table.matchAll(/<th\b[^>]*colspan="3"[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => {
    const t = /^(.+)任期満了$/.exec(squeeze(cellText(m[1] ?? "")));
    if (!t?.[1]) throw new Error(`${where}：任期満了の見出しを読めません`);
    return warekiDate(t[1]);
  });
  if (terms.length !== 2) throw new Error(`${where}：任期満了の見出しが ${terms.length} 個`);

  const factions: CouncillorFactionCount[] = [];
  const special = new Map<string, number[]>();
  const women = new Map<string, number>();
  for (const row of rowsOf(table)) {
    const label = squeeze(
      cellText(/<th\b[^>]*\bid="b\d+"[^>]*>([\s\S]*?)<\/th>/i.exec(row)?.[1] ?? ""),
    );
    if (!label) continue;
    const cells = cellsOf(row).map((c) => count(squeeze(cellText(c)), where));
    if (cells.length !== 7) throw new Error(`${where}：「${label}」の行の欄が ${cells.length} 個`);
    const ns = cells.map((c) => c.n);
    if (["合計", "欠員", "総定数"].includes(label)) {
      special.set(label, ns);
      if (label === "合計") women.set(label, cells[0]?.women ?? -1);
      continue;
    }
    const [members = 0, pr1 = 0, d1 = 0, t1 = 0, pr2 = 0, d2 = 0, t2 = 0] = ns;
    if (pr1 + d1 !== t1 || pr2 + d2 !== t2 || t1 + t2 !== members)
      throw new Error(`${where}：「${label}」の人数の内訳が合計と合いません`);
    factions.push({
      name: label,
      members,
      women: cells[0]?.women ?? 0,
      byTerm: {
        [terms[0] ?? ""]: { pr: pr1, district: d1, total: t1 },
        [terms[1] ?? ""]: { pr: pr2, district: d2, total: t2 },
      },
    });
  }
  const total = special.get("合計");
  const vacancies = special.get("欠員");
  const seats = special.get("総定数");
  if (!total || !vacancies || !seats)
    throw new Error(`${where}：合計・欠員・総定数の行がありません`);
  for (let i = 0; i < 7; i++) {
    const sum = factions.reduce(
      (n, f) =>
        n +
        ([f.members, ...Object.values(f.byTerm).flatMap((t) => [t.pr, t.district, t.total])][i] ??
          0),
      0,
    );
    if (sum !== total[i] || (total[i] ?? 0) + (vacancies[i] ?? 0) !== seats[i])
      throw new Error(`${where}：${i + 1}列目の会派の合計・欠員が、合計・総定数と合いません`);
  }
  const sumWomen = factions.reduce((n, f) => n + f.women, 0);
  if (sumWomen !== women.get("合計"))
    throw new Error(
      `${where}：女性議員の会派の合計 ${sumWomen} が合計 ${women.get("合計")} と合いません`,
    );
  return {
    asOf,
    factions,
    total: total[0] ?? 0,
    totalWomen: sumWomen,
    vacancies: vacancies[0] ?? 0,
    seats: seats[0] ?? 0,
  };
}

// ---- 参議院役員等一覧（議長・副議長） ----

export interface Officer {
  /** 議長・副議長 */
  title: "議長" | "副議長";
  profileUrl: string;
}

export function parseOfficers(
  html: string,
  pageUrl: string,
): { asOf: string; officers: Officer[] } {
  const where = "参議院役員等一覧";
  const asOf = asOfDate(html, where);
  const officers: Officer[] = [];
  for (const row of rowsOf(withoutComments(html))) {
    const title = squeeze(cellText(/<th\b[^>]*>([\s\S]*?)<\/th>/i.exec(row)?.[1] ?? ""));
    if (title !== "議長" && title !== "副議長") continue;
    const href = profileHref(row);
    if (!href) throw new Error(`${where}：${title}の議員のリンクがありません`);
    officers.push({ title, profileUrl: onSite(href, pageUrl) });
  }
  if (
    officers.filter((o) => o.title === "議長").length > 1 ||
    officers.filter((o) => o.title === "副議長").length > 1
  )
    throw new Error(`${where}：議長か副議長が2人以上`);
  return { asOf, officers };
}

// ---- 議員個人の紹介ページ ----

/** 議員個人の紹介ページから読み取る事実 */
export interface CouncillorProfile {
  name: string;
  nameKana: string;
  /** 所属会派（正式名） */
  factionName: string;
  /** 選挙種類（「通常選挙」など） */
  electionKind: string;
  /** 選挙区・比例区（「選挙区（東京都）選出」「比例代表選出」） */
  electedFrom: string;
  /** 当選年（西暦。古い順） */
  electedYears: number[];
  timesElected: number;
  termEnds: string;
  /** 経歴の冒頭の生年（月日）。書かれていなければ null（読み方は衆議院と同じ。決定事項20） */
  birth: ReturnType<typeof birthFromCareer>;
  /** 経歴に書かれた、職員として勤務した府省庁（決定事項23）。経歴の文章そのものがなければ null（#103） */
  ministries: string[] | null;
}

/** 「平成28年、令和4年」→ [2016, 2022]。元号は前と同じなら書かれない（「平成19年、28年、令和4年」） */
export function parseElectedYears(s: string): number[] {
  const t = toHalfWidth(s).replace(/[\s　]/g, "");
  const out: number[] = [];
  let era = "";
  for (const part of t.split(/[、,]/)) {
    const m = /^(明治|大正|昭和|平成|令和)?(元|\d+)年$/.exec(part);
    era = m?.[1] ?? era;
    if (!m || !era) throw new Error(`当選年を読めません: ${s}`);
    out.push(Number(warekiDate(`${era}${m[2]}年1月1日`).slice(0, 4)));
  }
  return out;
}

/**
 * 議員個人の紹介ページの本文から事実だけを読む。経歴の文章そのものは返さない。
 * 本文の作り：見出し「氏名（ふりがな）」、所属会派、「選挙種類／選挙区・比例区／当選年／当選回数／任期満了」、
 * 参議院における役職等一覧、経歴の文章
 */
export function parseCouncillorProfile(html: string, url: string): CouncillorProfile {
  const body = withoutComments(html);
  const h1 = /<h1\b[^>]*class="profile-name"[^>]*>([\s\S]*?)<\/h1>/i.exec(body)?.[1];
  const heading = /^(.+?)（(.+?)）$/.exec(squeeze(cellText(h1 ?? "")));
  if (!heading?.[1] || !heading[2]) throw new Error(`見出しを読めません: ${url}`);
  const details = new Map<string, string>();
  for (const m of body.matchAll(
    /<dl\b[^>]*class="profile-detail"[^>]*>\s*<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/gi,
  ))
    details.set(squeeze(cellText(m[1] ?? "")), m[2] ?? "");
  const faction = details.get("所属会派");
  const election = details.get("選挙種類／選挙区・比例区／当選年／当選回数／任期満了");
  if (faction === undefined || election === undefined)
    throw new Error(`所属会派・選挙の欄がありません: ${url}`);
  const parts = cellText(election).split("／").map(squeeze);
  if (parts.length !== 5) throw new Error(`選挙の欄を読めません: ${url}「${cellText(election)}」`);
  const [electionKind = "", electedFrom = "", years = "", times = "", termEnds = ""] = parts;
  const t = /^当選(\d+)回$/.exec(toHalfWidth(times).replace(/\s/g, ""));
  if (!t?.[1]) throw new Error(`当選回数を読めません: ${url}「${times}」`);
  // 経歴の文章（本文の最後の段落）。生年と府省庁での勤務だけを読む
  const career = squeeze(
    toHalfWidth(cellText(/<p\b[^>]*class="profile2"[^>]*>([\s\S]*?)<\/p>/i.exec(body)?.[1] ?? "")),
  );
  return {
    name: squeeze(heading[1]),
    nameKana: squeeze(heading[2]),
    factionName: squeeze(cellText(faction)),
    electionKind,
    electedFrom,
    electedYears: parseElectedYears(years),
    timesElected: Number(t[1]),
    termEnds: warekiDate(termEnds),
    birth: birthFromCareer(career),
    ministries: career === "" ? null : ministriesFromCareer(career),
  };
}

// ---- 委員会・調査会・審査会 ----

export type CouncillorCommitteeKind = "standing" | "special" | "research" | "council";

export interface ListedCouncillorCommittee {
  /** 一覧での名前。審査会は委員名簿の見出しから決める（null） */
  name: string | null;
  kind: CouncillorCommitteeKind;
  /** 委員名簿のページ。特別委員会に名簿のリンクがないときは null（なくなった委員会は、リンクが先に外れることがある） */
  url: string | null;
  /** 「注 第〇回国会閉会と同時に消滅」と書かれているときの、その国会の回次。いまはない委員会 */
  endedWithSession?: number;
}

/** 委員会の名前の後ろの、国会の閉会でなくなったことの注 */
const ENDED_WITH_SESSION = /^(.+?)\s*注\s*第(\d+)回国会閉会と同時に消滅$/;

const ROSTER = /\/japanese\/joho1\/kousei\/konkokkai\/current\/list\/l\d+\.htm$/;

/**
 * 委員会のページ：見出し（常任委員会・特別委員会）ごとに、委員会の名前（折りたたみの見出し）と委員名簿のページを読む。
 * 小委員会の名簿は読まない
 */
export function parseCommitteeIndex(html: string, pageUrl: string): ListedCouncillorCommittee[] {
  const out: ListedCouncillorCommittee[] = [];
  const body = withoutComments(html);
  for (const part of body.split(/<h2\b[^>]*>/i).slice(1)) {
    const heading = squeeze(cellText(part.split(/<\/h2>/i)[0] ?? ""));
    const kind =
      heading === "常任委員会" ? "standing" : heading === "特別委員会" ? "special" : null;
    if (!kind) continue;
    for (const box of part.split(/<summary\b[^>]*>/i).slice(1)) {
      const text = squeeze(cellText(box.split(/<\/summary>/i)[0] ?? ""));
      const ended = ENDED_WITH_SESSION.exec(text);
      const name = ended?.[1] ?? text;
      const rosters = links(box).filter(
        (l) => l.label === "委員名簿" && ROSTER.test(new URL(l.href, pageUrl).pathname),
      );
      const missing = kind === "special" && rosters.length === 0;
      if (rosters.length !== 1 && !missing)
        throw new Error(`委員会のページ：「${name}」の委員名簿のリンクが ${rosters.length} 個`);
      out.push({
        name,
        kind,
        url: missing ? null : onSite(rosters[0]?.href ?? "", pageUrl),
        ...(ended ? { endedWithSession: Number(ended[2]) } : {}),
      });
    }
  }
  if (out.filter((c) => c.kind === "standing").length === 0)
    throw new Error("委員会のページ：常任委員会が1つもありません");
  return out;
}

/** 調査会のページ：調査会の名前（折りたたみの見出し）と委員名簿のページ */
export function parseResearchIndex(html: string, pageUrl: string): ListedCouncillorCommittee[] {
  const out: ListedCouncillorCommittee[] = [];
  for (const box of withoutComments(html)
    .split(/<summary\b[^>]*>/i)
    .slice(1)) {
    const name = squeeze(cellText(box.split(/<\/summary>/i)[0] ?? ""));
    const rosters = links(box).filter(
      (l) => l.label === "委員名簿" && ROSTER.test(new URL(l.href, pageUrl).pathname),
    );
    if (!name.endsWith("調査会")) continue;
    if (rosters.length !== 1)
      throw new Error(`調査会のページ：「${name}」の委員名簿のリンクが ${rosters.length} 個`);
    out.push({ name, kind: "research", url: onSite(rosters[0]?.href ?? "", pageUrl) });
  }
  if (out.length === 0) throw new Error("調査会のページ：調査会が1つもありません");
  return out;
}

/** 審査会のページ（憲法審査会・政治倫理審査会）：委員名簿のページ。名前は委員名簿の見出しから決める */
export function parseCouncilIndex(html: string, pageUrl: string): ListedCouncillorCommittee {
  const rosters = [
    ...new Set(
      links(html)
        .filter((l) => ROSTER.test(new URL(l.href, pageUrl).pathname))
        .map((l) => onSite(l.href, pageUrl)),
    ),
  ];
  if (rosters.length !== 1)
    throw new Error(`審査会のページ：委員名簿のリンクが ${rosters.length} 個: ${pageUrl}`);
  return { name: null, kind: "council", url: rosters[0] ?? "" };
}

export interface CouncillorRosterMember {
  /** 役職（委員長・理事・会長・幹事。空欄は委員） */
  title: string;
  profileUrl: string;
  name: string;
  factionShort: string;
}

export interface CouncillorRoster {
  /** 見出しの名前（「参議院」を除く。「内閣委員会」） */
  name: string;
  asOf: string;
  members: CouncillorRosterMember[];
}

/** 委員名簿：見出し（「参議院内閣委員会」）・「現在」の日付・名簿の表（役職・氏名・会派の略称） */
export function parseCouncillorRoster(html: string, url: string): CouncillorRoster {
  const body = withoutComments(html);
  const h3 = squeeze(cellText(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(body)?.[1] ?? ""));
  const name = h3.replace(/^参議院/, "");
  if (!name || name === h3) throw new Error(`委員名簿：見出しを読めません「${h3}」: ${url}`);
  const asOf = asOfDate(body, `委員名簿（${name}）`);
  const members: CouncillorRosterMember[] = [];
  for (const row of rowsOf(body)) {
    const cells = cellsOf(row);
    if (cells.length === 0) continue;
    const href = profileHref(cells[1] ?? "");
    const faction = /^（(.+)）$/.exec(squeeze(cellText(cells[2] ?? "")));
    if (cells.length !== 4 || !href || !faction?.[1])
      throw new Error(
        `委員名簿：${members.length + 1}行目を読めません（欄が ${cells.length} 個${href ? `、${href}` : "、紹介ページのリンクがない"}）: ${url}`,
      );
    members.push({
      title: squeeze(cellText(cells[0] ?? "")) || "委員",
      profileUrl: onSite(href, url),
      name: (() => {
        try {
          return listedName(cells[1] ?? "");
        } catch (e) {
          throw new Error(
            `委員名簿：${href}：${e instanceof Error ? e.message : String(e)}: ${url}`,
          );
        }
      })(),
      factionShort: faction[1],
    });
  }
  if (members.length === 0) throw new Error(`委員名簿：委員が1人もいません: ${url}`);
  return { name, asOf, members };
}
