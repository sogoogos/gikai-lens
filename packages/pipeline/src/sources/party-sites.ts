/**
 * 所属国会議員の一覧を読む政党（決定事項33）。並びは党名の読みの50音順。
 * parties.json もこの順に書き出し、政党の一覧のページはデータの順のまま出す（漢字の党名を並べ替えると、読みの順にならないため）。
 *
 * 党を足す・外すときは、ここを直す（一覧のない党は載せない。そこに属する議員は「どの政党の一覧にも載っていない」になる）。
 * 外すときは、その党の所属の記録（終わったものを含む）をどうするかを先に決める（取り込みは、記録の残る党がここにないと止まる）。
 * 色は政党のブランドカラーではなく、低彩度のパレットのトークン（党の数がパレットより多いので、1つは重ねて使う）
 */
import type { ColorToken } from "@gikai-lens/schema";
import {
  type GetText,
  type House,
  type ListPage,
  parseChudoPage,
  parseHoshuPage,
  parseInochiPage,
  parseIshinPage,
  parseJiminJson,
  parseKokuminPage,
  parseKomeiResult,
  parseKyosanGiin,
  parseMinshuKaikakuNote,
  parseMiraiTop,
  parseSanseiJson,
  parseShaminPage,
  readRikkenHouse,
  sanseiJsonUrls,
} from "./party-lists.ts";

/**
 * サイトの利用条件（決定事項33）。
 * none：利用規約・著作権・リンクの定めがない。
 * reviewed：党のサイトではない場所（note など）の利用規約を読み、問い合わせずに使えると判断した（確かめた日と要点を書く）。
 * pending：定めがあり、使い方を問い合わせて返事を待っている（inquiredOn が null なら、まだ問い合わせていない）。
 * confirmed：問い合わせて、使ってよいと確かめた（日付と、返事の要点を書く）
 */
export type PartyTerms =
  | { status: "none" }
  | { status: "reviewed"; checkedOn: string; summary: string }
  | { status: "pending"; inquiredOn: string | null }
  | { status: "confirmed"; repliedOn: string; summary: string };

export interface PartySite {
  /** 政党の ID（parties.json）。変えない */
  id: string;
  /** URL（/parties/{slug}/）。変えない */
  slug: string;
  name: string;
  shortName: string;
  colorToken: ColorToken;
  officialUrl: string;
  host: string;
  /** 同じホストへの間隔（robots.txt の Crawl-delay があれば、それ以上） */
  minIntervalMs: number;
  terms: PartyTerms;
  /** 一覧を読む（ページの数は党による） */
  read: (get: GetText) => Promise<ListPage[]>;
}

const DEFAULT_INTERVAL = 3000;

/** 院ごとに別のページの党 */
const perHouse =
  (
    pages: Record<House, string>,
    parse: (html: string, url: string, house: House) => ListPage["members"],
  ) =>
  async (get: GetText): Promise<ListPage[]> => {
    const out: ListPage[] = [];
    for (const house of ["衆議院", "参議院"] as const) {
      const url = pages[house];
      out.push({ url, house, rawUrl: url, members: parse(await get(url), url, house) });
    }
    return out;
  };

/** 1ページに衆参をまとめて載せている党 */
const onePage =
  (url: string, parse: (html: string, url: string) => ListPage["members"]) =>
  async (get: GetText): Promise<ListPage[]> => [
    { url, house: null, rawUrl: url, members: parse(await get(url), url) },
  ];

export const PARTY_SITES: readonly PartySite[] = [
  {
    id: "party-inochi",
    slug: "inochi",
    name: "いのちの党",
    shortName: "いのち",
    colorToken: "c1",
    officialUrl: "https://inochinoto.jp/",
    host: "inochinoto.jp",
    minIntervalMs: DEFAULT_INTERVAL,
    terms: { status: "none" },
    read: onePage("https://inochinoto.jp/member/", parseInochiPage),
  },
  {
    id: "party-komei",
    slug: "komei",
    name: "公明党",
    shortName: "公明",
    colorToken: "c2",
    officialUrl: "https://www.komei.or.jp/",
    host: "www.komei.or.jp",
    minIntervalMs: DEFAULT_INTERVAL,
    terms: { status: "pending", inquiredOn: "2026-12-11" },
    // 所属議員検索で、衆議院議員・参議院議員だけに絞った結果（80人ずつ表示）
    read: perHouse(
      {
        衆議院: "https://www.komei.or.jp/member/result/kokai:1/n:80/",
        参議院: "https://www.komei.or.jp/member/result/kokai:2/n:80/",
      },
      parseKomeiResult,
    ),
  },
  {
    id: "party-kokumin",
    slug: "kokumin",
    name: "国民民主党",
    shortName: "国民",
    colorToken: "c3",
    officialUrl: "https://new-kokumin.jp/",
    host: "new-kokumin.jp",
    minIntervalMs: DEFAULT_INTERVAL,
    terms: { status: "none" },
    read: perHouse(
      {
        衆議院: "https://new-kokumin.jp/member-representatives",
        参議院: "https://new-kokumin.jp/member-councillors",
      },
      parseKokuminPage,
    ),
  },
  {
    id: "party-sansei",
    slug: "sansei",
    name: "参政党",
    shortName: "参政",
    colorToken: "c4",
    officialUrl: "https://sanseito.jp/",
    host: "sanseito.jp",
    minIntervalMs: DEFAULT_INTERVAL,
    terms: { status: "none" },
    // 一覧のページは、スクリプトで2つの JSON を読み込んで表示する
    read: async (get) => {
      const url = "https://sanseito.jp/member/";
      const [primary, secondary] = sanseiJsonUrls(await get(url), url);
      const members = parseSanseiJson(await get(primary), await get(secondary), url);
      return [{ url, house: null, rawUrl: primary, members }];
    },
  },
  {
    id: "party-shamin",
    slug: "shamin",
    name: "社会民主党",
    shortName: "社民",
    colorToken: "c5",
    officialUrl: "https://sdp.or.jp/",
    host: "sdp.or.jp",
    minIntervalMs: DEFAULT_INTERVAL,
    terms: { status: "none" },
    read: onePage("https://sdp.or.jp/member/", parseShaminPage),
  },
  {
    id: "party-jimin",
    slug: "jimin",
    name: "自由民主党",
    shortName: "自民",
    colorToken: "c6",
    officialUrl: "https://www.jimin.jp/",
    host: "www.jimin.jp",
    minIntervalMs: DEFAULT_INTERVAL,
    terms: { status: "pending", inquiredOn: "2026-12-11" },
    // 一覧のページ（議員検索の国会議員のタブ）は、スクリプトで JSON を読み込んで表示する
    read: async (get) => {
      const url = "https://www.jimin.jp/member/search/?tab=parliament";
      const json = "https://www.jimin.jp/member/data/member.json";
      return [{ url, house: null, rawUrl: json, members: parseJiminJson(await get(json), json) }];
    },
  },
  {
    id: "party-mirai",
    slug: "mirai",
    name: "チームみらい",
    shortName: "みらい",
    colorToken: "c7",
    officialUrl: "https://team-mir.ai/",
    host: "team-mir.ai",
    minIntervalMs: DEFAULT_INTERVAL,
    terms: { status: "none" },
    // 一覧のページはなく、トップページの「国会議員団」の欄に衆参の議員が載っている
    read: onePage("https://team-mir.ai/", parseMiraiTop),
  },
  {
    id: "party-chudo",
    slug: "chudo",
    name: "中道改革連合",
    shortName: "中道",
    colorToken: "c8",
    officialUrl: "https://craj.jp/",
    host: "craj.jp",
    // robots.txt の Crawl-delay: 10
    minIntervalMs: 10_000,
    terms: { status: "none" },
    read: onePage("https://craj.jp/members/", parseChudoPage),
  },
  {
    id: "party-ishin",
    slug: "ishin",
    name: "日本維新の会",
    shortName: "維新",
    colorToken: "c9",
    officialUrl: "https://o-ishin.jp/",
    host: "o-ishin.jp",
    minIntervalMs: DEFAULT_INTERVAL,
    // 問い合わせのフォーム・メールがないので、電話で問い合わせる（まだ問い合わせていない）
    terms: { status: "pending", inquiredOn: null },
    read: perHouse(
      {
        衆議院: "https://o-ishin.jp/member/shugiin/",
        参議院: "https://o-ishin.jp/member/sangiin/",
      },
      parseIshinPage,
    ),
  },
  {
    id: "party-kyosan",
    slug: "kyosan",
    name: "日本共産党",
    shortName: "共産",
    colorToken: "c10",
    officialUrl: "https://www.jcp.or.jp/",
    host: "www.jcp.or.jp",
    minIntervalMs: DEFAULT_INTERVAL,
    terms: { status: "pending", inquiredOn: "2026-12-11" },
    read: onePage("https://www.jcp.or.jp/giin/", parseKyosanGiin),
  },
  {
    id: "party-hoshu",
    slug: "hoshu",
    name: "日本保守党",
    shortName: "保守",
    colorToken: "c11",
    officialUrl: "https://hoshuto.jp/",
    host: "hoshuto.jp",
    minIntervalMs: DEFAULT_INTERVAL,
    terms: { status: "none" },
    read: onePage("https://hoshuto.jp/member/parliament/", parseHoshuPage),
  },
  {
    id: "party-minshu-kaikaku",
    slug: "minshu-kaikaku",
    name: "民主改革の会",
    shortName: "民主改革",
    colorToken: "c12",
    officialUrl: "https://note.com/drp_japan2026",
    host: "note.com",
    minIntervalMs: DEFAULT_INTERVAL,
    // 党の定めはない。記事を置いている note の利用規約を読んで判断した
    terms: {
      status: "reviewed",
      checkedOn: "2026-12-11",
      summary:
        "note のご利用規約（第25版、2026-11-25 改定）は、記事の複製・改変などを禁じているが、プログラムによる閲覧の定めはない。読むのは見出しの氏名と読みだけで、記事は載せない",
    },
    // 独自のサイトはなく、公式の note の記事「議員紹介」が所属議員の一覧
    read: onePage("https://note.com/drp_japan2026/n/na56baf0ab77f", parseMinshuKaikakuNote),
  },
  {
    id: "party-rikken",
    slug: "rikken",
    name: "立憲民主党",
    shortName: "立憲",
    colorToken: "c1",
    officialUrl: "https://cdp-japan.jp/",
    host: "cdp-japan.jp",
    // robots.txt の Crawl-delay: 10
    minIntervalMs: 10_000,
    terms: { status: "none" },
    // 院ごとのページが数ページに分かれる（12人ずつ）。各ページのページ送りのリンクをたどる
    read: async (get) => {
      const out: ListPage[] = [];
      const pages: Record<House, string> = {
        衆議院: "https://cdp-japan.jp/members/house/representatives",
        参議院: "https://cdp-japan.jp/members/house/councillors",
      };
      for (const house of ["衆議院", "参議院"] as const) {
        const url = pages[house];
        out.push({ url, house, rawUrl: url, members: await readRikkenHouse(get, url, house) });
      }
      return out;
    },
  },
];

/** 利用条件の使い方を問い合わせている党（返事を待っている・これから問い合わせる。1つでもあれば、政党の所属は全員「準備中」のまま取り込まない） */
export const pendingPartySites = (sites: readonly PartySite[] = PARTY_SITES) =>
  sites.filter((s) => s.terms.status === "pending");

/** fetcher に設定する、政党のサイトへの間隔 */
export const PARTY_HOST_INTERVALS: Record<string, number> = Object.fromEntries(
  PARTY_SITES.map((s) => [s.host, s.minIntervalMs]),
);
