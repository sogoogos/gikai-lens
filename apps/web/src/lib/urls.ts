import type {
  Chamber,
  Committee,
  District,
  Election,
  Faction,
  Lens,
  Party,
  Person,
  Prefecture,
} from "@gikai-lens/schema";
import { chamberBase, chamberById, get, primaryMembership } from "./data.ts";
import { glossaryUrl } from "./glossary.ts";

export const urls = {
  chamber: (c: Chamber) => chamberBase(c),
  lens: (c: Chamber, l: Lens) => (l.slug ? `${chamberBase(c)}lens/${l.slug}/` : chamberBase(c)),
  /** 条件を掛け合わせて絞り込むページ（#119。条件は ?kaiha= などで渡す） */
  customLens: (c: Chamber) => `${chamberBase(c)}lens/custom/`,
  members: (c: Chamber) => `${chamberBase(c)}members/`,
  member: (p: Person) => {
    const m = primaryMembership(p.id);
    return `${chamberBase(get(chamberById, m.chamberId))}members/${p.slug}/`;
  },
  districts: (c: Chamber) => `${chamberBase(c)}districts/`,
  district: (d: District) => `${chamberBase(get(chamberById, d.chamberId))}districts/${d.slug}/`,
  factions: (c: Chamber) => `${chamberBase(c)}factions/`,
  faction: (f: Faction) => `${chamberBase(get(chamberById, f.chamberId))}factions/${f.slug}/`,
  elections: (c: Chamber) => `${chamberBase(c)}elections/`,
  election: (e: Election) => `${chamberBase(get(chamberById, e.chamberId))}elections/${e.slug}/`,
  /** 政治資金の全体のまとめ（決定事項48） */
  funds: (c: Chamber) => `${chamberBase(c)}funds/`,
  committees: (c: Chamber) => `${chamberBase(c)}committees/`,
  committee: (c: Committee) => `${chamberBase(get(chamberById, c.chamberId))}committees/${c.slug}/`,
  /** 国会で出た言葉（決定事項78）。いちばん新しい年は年なしの URL、月は ?ではなく固定の URL */
  words: () => "/kokkai/words/",
  wordsOf: (period: string) => `/kokkai/words/${period}/`,
  parties: () => "/parties/",
  party: (p: Party) => `/parties/${p.slug}/`,
  /** 政党交付金の一覧（決定事項75） */
  partySubsidies: () => "/parties/subsidies/",
  area: () => "/area/",
  /** 地図（都道府県のタイル）と都道府県ごとのページ。/pref/ は将来の都道府県議会のために空けておく */
  map: () => "/kokkai/map/",
  /** 国会議員と人口（#124。決定事項61） */
  population: () => "/kokkai/population/",
  /** 同い年の国会議員（決定事項91。選んだ年は URL に入れない） */
  sameAge: () => "/kokkai/same-age/",
  /** 国会と内閣の組織図（決定事項69） */
  organization: () => "/kokkai/organization/",
  prefecture: (p: { code: string }) => `/kokkai/prefectures/${p.code}/`,
  search: () => "/search/",
  about: (page?: string) => (page ? `/about/${page}/` : "/about/"),
  /** 用語解説（#121）。slug を省くと一覧 */
  glossary: glossaryUrl,
  /** 最近の変更（#120）。month（YYYY-MM）を省くと、新しい変更のページ */
  changes: (month?: string) => (month ? `/changes/${month}/` : "/changes/"),
  changesFeed: () => "/changes/feed.xml",
  /** データ配布（#125）。slug を省くと一覧 */
  data: (slug?: string) => (slug ? `/data/${slug}/` : "/data/"),
  dataFile: (slug: string, format: "csv" | "json") => `/data/${slug}.${format}`,
  /** 共有用の画像。議員のデータがない院（参議院。#20）は、議席図の代わりに「準備中」の画像1枚を使う */
  ogLens: (c: Chamber, l: Lens) => `/og/lens/${c.slug}-${l.slug ?? "all"}.png`,
  ogPending: (c: Chamber) => `/og/pending/${c.slug}.png`,
  /** 委員会の共有用の画像（委員がいる委員会だけに作る） */
  ogCommittee: (c: Committee) =>
    `/og/committees/${get(chamberById, c.chamberId).slug}-${c.slug}.png`,
  /** 選挙区の共有用の画像（検索に載せるページだけに作る） */
  ogDistrict: (d: District) => `/og/districts/${get(chamberById, d.chamberId).slug}-${d.slug}.png`,
  ogFunds: (c: Chamber) => `/og/funds/${c.slug}.png`,
  ogParty: (p: Party) => `/og/parties/${p.slug}.png`,
  ogFaction: (f: Faction) => `/og/factions/${get(chamberById, f.chamberId).slug}-${f.slug}.png`,
  ogPrefecture: (p: Prefecture) => `/og/prefectures/${p.code}.png`,
};
