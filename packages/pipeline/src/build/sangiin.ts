/**
 * 参議院のウェブサイト（参議院ホームページ）から、議員・会派・院の役職と、委員会・調査会・審査会を作る（取得・読み込み・突き合わせ）。
 * 取得の条件は docs/plan.md の決定事項32（決定事項19と同じ条件。同じホストへの間隔は3秒以上。夜間の取り込みだけで取得する）。
 * 議員個人の紹介ページは、一覧の内容が前回と同じ議員は議員ごとに週1回だけ取得する（衆議院と同じ）。
 */
import { electedYearsOf } from "@gikai-lens/core";
import type {
  District,
  Election,
  Faction,
  Membership,
  Person,
  Role,
  Source,
} from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { sameContent } from "../normalize/kokkai-dataset.ts";
import { CHAMBER_IDS } from "../normalize/kokkai-districts.ts";
import { buildSangiinCommittees, type SangiinCommittees } from "../normalize/sangiin-committees.ts";
import {
  buildSangiinMembers,
  listedCouncillorDistrictId,
  SANGIIN_SOURCE_IDS,
  type SangiinMembers,
} from "../normalize/sangiin-members.ts";
import type { Fetched } from "../normalize/shugiin-members.ts";
import {
  COMMITTEE_INDEX_URLS,
  type CouncillorProfile,
  type CouncillorRoster,
  findMemberPages,
  type ListedCouncillor,
  type ListedCouncillorCommittee,
  MEMBER_INDEX_URL,
  parseCommitteeIndex,
  parseCouncilIndex,
  parseCouncillorFactionCounts,
  parseCouncillorList,
  parseCouncillorProfile,
  parseCouncillorRoster,
  parseFactionNames,
  parseOfficers,
  parseResearchIndex,
  SANGIIN_SITE,
} from "../sources/sangiin.ts";
import {
  errorText,
  type Kept,
  type PreviousData,
  previousCommittees,
  previousMembers,
  reasonText,
} from "./keep-previous.ts";
import { type PendingNightly, profileDue } from "./shugiin-members.ts";

/**
 * 会派名 → URL 用の名前（略称の読みを外務省ヘボン式で。長音は書かない）。
 * 新しい会派ができたら、ここに足すまで参議院は前回のデータのままになる（URL を恒久的に保つため、自動では決めない）
 */
export const SANGIIN_FACTION_SLUGS: Record<string, string> = {
  "自由民主党・無所属の会": "jimin",
  "立憲民主・無所属": "rikken",
  "国民民主党・新緑風会": "kokumin",
  公明党: "komei",
  日本維新の会: "ishin",
  参政党: "sansei",
  日本共産党: "kyosan",
  いのちの党: "inochi",
  日本保守党: "hoshu",
  沖縄の風: "okinawa",
  "チームみらい・無所属の会": "mirai",
  社会民主党: "shamin",
  自由党: "jiyu",
};

/**
 * 会派別所属議員数一覧からなくなったことを、運営者が確かめた会派の名前。ここに足すまで参議院は前回のデータのままになる
 * （改称を、解散と取り違えないため）。同じ名前の会派がまた一覧に載れば、いまの会派に戻る
 */
export const SANGIIN_ENDED_FACTIONS: ReadonlySet<string> = new Set([
  // 2026-12-25 の取り込みで、一覧になく、所属していた5人が全員「各派に属しない議員」になっていた
  "いのちの党",
]);

/**
 * 委員会・調査会・審査会の名前 → 読みがな（URL 用の名前のもと。外務省ヘボン式に直す。長音は書かない）。
 * 新しい委員会ができたら、ここに足すまで参議院は前回のデータのままになる。長い名前の特別委員会・調査会は、主な語だけにする
 */
export const SANGIIN_COMMITTEE_READINGS: Record<string, string> = {
  内閣委員会: "ないかく",
  総務委員会: "そうむ",
  法務委員会: "ほうむ",
  外交防衛委員会: "がいこう ぼえい",
  財政金融委員会: "ざいせい きんゆう",
  文教科学委員会: "ぶんきょう かがく",
  厚生労働委員会: "こうせい ろうどう",
  農林水産委員会: "のうりん すいさん",
  経済産業委員会: "けいざい さんぎょう",
  国土交通委員会: "こくど こうつう",
  環境委員会: "かんきょう",
  国家基本政策委員会: "こっか きほん せいさく",
  予算委員会: "よさん",
  決算委員会: "けっさん",
  行政監視委員会: "ぎょうせい かんし",
  議院運営委員会: "ぎいん うんえい",
  懲罰委員会: "ちょうばつ",
  災害対策及び東日本大震災復興特別委員会: "さいがい ふっこう",
  "沖縄・北方問題及び地方に関する特別委員会": "おきなわ ほっぽう",
  政治改革に関する特別委員会: "せいじ かいかく",
  北朝鮮による拉致問題等に関する特別委員会: "らち もんだい",
  "政府開発援助及び国際協力・人道支援等に関する特別委員会": "せいふ かいはつ えんじょ",
  デジタル社会の形成及び人工知能の活用等に関する特別委員会: "でじたる じんこう ちのう",
  消費者問題に関する特別委員会: "しょうひしゃ もんだい",
  "こども・子育て・若者活躍に関する特別委員会": "こども こそだて",
  "消費税・支援金法案に関する特別委員会": "しょうひぜい しえんきん",
  国際問題に関する調査会: "こくさい もんだい ちょうさかい",
  "国民生活・経済に関する調査会": "こくみん せいかつ けいざい ちょうさかい",
  "資源エネルギー・持続可能社会に関する調査会": "しげん えねるぎ ちょうさかい",
  憲法審査会: "けんぽう しんさかい",
  政治倫理審査会: "せいじ りんり しんさかい",
};

/** fetcher に設定する、参議院のサイトへの間隔 */
export const SANGIIN_HOST_INTERVAL = { [SANGIIN_SITE.host]: SANGIIN_SITE.minIntervalMs };

/**
 * マージ前の夜間のデータで、議員個人の紹介ページの出典（読み取った事実のハッシュ）が main と違い、
 * マージ前のデータの側で取得し直したもの（週1回の日でなくても、マージされるまで毎晩取り直す。衆議院と同じ。#45）
 */
export function pendingCouncillorProfiles(
  prevSources: Source[],
  pending: PendingNightly,
): Set<string> {
  const prev = new Map(prevSources.map((s) => [s.id, s]));
  const prefix = SANGIIN_SOURCE_IDS.profile("");
  const out = new Set<string>();
  for (const s of pending.sources) {
    if (!s.id.startsWith(prefix)) continue;
    const p = prev.get(s.id);
    if (!p || (!sameContent(p, s) && s.retrievedAt > p.retrievedAt))
      out.add(s.id.slice(prefix.length));
  }
  return out;
}

/**
 * 紹介ページを取得しない日に、前回のデータから作る紹介ページの内容（出典の中身のハッシュが、取得した日と同じになるように）。
 * 当選した年をまだ取り込んでいなければ空（決定事項39）
 */
export function previousCouncillorProfile(
  m: Pick<ListedCouncillor, "name" | "nameKana" | "termEnds">,
  p: Pick<Person, "birthDate" | "exBureaucrat">,
  ms: Pick<Membership, "electedIn">,
  timesElected: number,
  factionName: string,
): CouncillorProfile {
  return {
    name: m.name,
    nameKana: m.nameKana,
    factionName,
    electionKind: "通常選挙",
    electedFrom: "",
    electedYears: electedYearsOf(ms.electedIn?.value),
    timesElected,
    termEnds: m.termEnds,
    birth: p.birthDate.value ? { date: p.birthDate.value, wording: "born" } : null,
    ministries: p.exBureaucrat.value?.organizations ?? null,
  };
}

/** 参議院のサイトへの間隔が、決めた長さより短ければ止める（決定事項32） */
function checkSangiinInterval(fetcher: PoliteFetcher): void {
  if (fetcher.intervalFor(SANGIIN_SITE.host) < SANGIIN_SITE.minIntervalMs)
    throw new Error(`参議院のサイトへの間隔が ${SANGIIN_SITE.minIntervalMs} ミリ秒より短い`);
}

export interface SangiinBuild {
  members: SangiinMembers;
  committees: SangiinCommittees;
  fetched: number;
  reusedProfiles: number;
}

export async function buildSangiinFromSite(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: {
    districts: District[];
    elections: Election[];
    prev: {
      lastPersonNumber: number;
      /** 突き合わせる人（いまの衆議院議員は除いて渡す） */
      people: Person[];
      memberships: Membership[];
      factions: Faction[];
      sources: Source[];
      roles: Role[];
    };
    today: string;
    allProfiles?: boolean;
    pending?: PendingNightly;
    /** いまの時刻（取得してよい時間帯の確かめに使う。テスト用） */
    now?: () => Date;
  },
): Promise<SangiinBuild> {
  checkSangiinInterval(fetcher);
  let fetched = 0;
  // 取得する（ネットにつなぐ）ときは、そのつど日本時間の夜間か確かめる。取得済みの原本を読むだけなら、いつでもよい（決定事項32）
  const now = ctx.now ?? (() => new Date());
  const nightOnly = (url: string) => {
    if (!sangiinFetchAllowed(now()))
      throw new Error(
        `参議院のサイトは日本時間 ${SANGIIN_FETCH_HOURS.from}時〜${SANGIIN_FETCH_HOURS.to}時にだけ取得する（決定事項32）: ${url}`,
      );
  };
  const get = async (url: string) => {
    const o = await obtain(fetcher, repoRoot, url, undefined, nightOnly);
    if (!o.reused) fetched++;
    return o;
  };
  const text = (body: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(body);
  const page = async <T>(url: string, parse: (html: string) => T): Promise<Fetched<T>> => {
    const o = await get(url);
    return { url, parsed: parse(text(o.body)), raw: o.snapshot, retrievedOn: o.retrievedOn };
  };

  // 議員情報のページから、議員一覧などのページをたどる（URL は国会の回次で変わる）
  const index = await page(MEMBER_INDEX_URL, (h) => findMemberPages(h, MEMBER_INDEX_URL));
  const pages = index.parsed;
  const list = await page(pages.list, (h) => parseCouncillorList(h, pages.list));
  const factionCounts = await page(pages.factionCounts, parseCouncillorFactionCounts);
  const factionNames = await page(pages.factionNames, parseFactionNames);
  const officers = await page(pages.officers, (h) => parseOfficers(h, pages.officers));

  // 前回のデータから作れる紹介ページ（一覧の内容が前回と同じで、今日が取得し直す日でない議員）
  const { prev } = ctx;
  const chamberId = CHAMBER_IDS.sangiin;
  const prevCurrent = new Map(
    prev.memberships
      .filter((x) => x.chamberId === chamberId && x.to === null)
      .map((x) => [x.personId, x]),
  );
  const prevByName = new Map(
    prev.people
      .filter((p) => prevCurrent.has(p.id))
      .map((p) => [`${p.name.value}|${p.nameKana.value}`, p]),
  );
  const prevSources = new Map(prev.sources.map((x) => [x.id, x]));
  const prevFactions = new Map(prev.factions.map((x) => [x.id, x]));
  const electionById = new Map(ctx.elections.map((x) => [x.id, x]));
  const pending = pendingCouncillorProfiles(
    prev.sources,
    ctx.pending ?? { sources: [], roles: [] },
  );
  const fromPrevious = (m: ListedCouncillor): Fetched<CouncillorProfile> | null => {
    const p = prevByName.get(`${m.name}|${m.nameKana}`);
    if (ctx.allProfiles || !p || pending.has(p.id) || profileDue(p.id, ctx.today)) return null;
    const ms = prevCurrent.get(p.id);
    const src = prevSources.get(SANGIIN_SOURCE_IDS.profile(p.id));
    const faction = prevFactions.get(ms?.affiliations.at(-1)?.value?.factionId ?? "");
    const election = electionById.get(ms?.electionId ?? "");
    const times = ms?.timesElected.value;
    if (!ms || !src?.raw || !faction || !election || !times) return null;
    const same =
      src.url === m.profileUrl &&
      faction.shortName === m.factionShort &&
      ms.districtId.value === listedCouncillorDistrictId(m, ctx.districts) &&
      Number(election.date.slice(0, 4)) === Number(m.termEnds.slice(0, 4)) - 6;
    if (!same) return null;
    return {
      url: m.profileUrl,
      parsed: previousCouncillorProfile(m, p, ms, times, faction.name),
      raw: { path: src.raw.path, sha256: src.raw.sha256 },
      retrievedOn: src.retrievedAt,
      fromPrevious: true,
    };
  };

  const profiles = new Map<string, Fetched<CouncillorProfile>>();
  let reusedProfiles = 0;
  for (const m of list.parsed.members) {
    const reuse = fromPrevious(m);
    if (reuse) {
      profiles.set(m.profileUrl, reuse);
      reusedProfiles++;
      continue;
    }
    profiles.set(
      m.profileUrl,
      await page(m.profileUrl, (h) => parseCouncillorProfile(h, m.profileUrl)),
    );
  }

  const members = buildSangiinMembers({
    list,
    factionNames,
    factionCounts,
    officers,
    profiles,
    districts: ctx.districts,
    elections: ctx.elections,
    prev,
    factionSlugs: SANGIIN_FACTION_SLUGS,
    endedFactions: SANGIIN_ENDED_FACTIONS,
  });

  // 委員会・調査会・審査会（情報監視審査会は、参議院のサイトに委員名簿がないので取り込まない）
  const indexes: Fetched<ListedCouncillorCommittee[]>[] = [
    await page(COMMITTEE_INDEX_URLS.committees, (h) =>
      parseCommitteeIndex(h, COMMITTEE_INDEX_URLS.committees),
    ),
    await page(COMMITTEE_INDEX_URLS.research, (h) =>
      parseResearchIndex(h, COMMITTEE_INDEX_URLS.research),
    ),
    await page(COMMITTEE_INDEX_URLS.constitution, (h) => [
      parseCouncilIndex(h, COMMITTEE_INDEX_URLS.constitution),
    ]),
    await page(COMMITTEE_INDEX_URLS.ethics, (h) => [
      parseCouncilIndex(h, COMMITTEE_INDEX_URLS.ethics),
    ]),
  ];
  const rosters = new Map<string, Fetched<CouncillorRoster>>();
  for (const { url, endedWithSession } of indexes.flatMap((x) => x.parsed))
    if (url !== null && endedWithSession === undefined)
      rosters.set(url, await page(url, (h) => parseCouncillorRoster(h, url)));
  const committees = buildSangiinCommittees({
    indexes,
    rosters,
    personIdByProfileUrl: members.personIdByProfileUrl,
    formerProfileUrls: members.formerProfileUrls,
    prevRoles: prev.roles,
    readings: SANGIIN_COMMITTEE_READINGS,
  });
  return { members, committees, fetched, reusedProfiles };
}

/**
 * 参議院のサイトを取得してよい時間帯（日本時間の夜間 0時〜6時）。参議院の回答（サーバの負荷にならない時間帯に）による（決定事項32）。
 * 夜間の取り込みの予定の時刻は GitHub の側で遅れることがあるので、時刻を確かめてから取得する
 */
export const SANGIIN_FETCH_HOURS = { from: 0, to: 6 } as const;

/** 日本時間の時（0〜23） */
export function jstHour(now: Date): number {
  return Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Tokyo",
      hour: "numeric",
      hourCycle: "h23",
    }).format(now),
  );
}

/** いま参議院のサイトを取得してよいか */
export function sangiinFetchAllowed(now: Date): boolean {
  const h = jstHour(now);
  return h >= SANGIIN_FETCH_HOURS.from && h < SANGIIN_FETCH_HOURS.to;
}

/**
 * 参議院の議員・会派と委員会を取り込む。取得や読み取りに失敗した・確かめに通らない（通常選挙のあとの入れ替わりなど）ときは、
 * 参議院の分だけ前回のデータのまま進む（決定事項47）。前回のデータがなければ（初めて作るとき）、これまでどおり止める
 */
export async function buildSangiinOrKeepPrevious(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: Parameters<typeof buildSangiinFromSite>[2],
  /** people は、今回の衆議院の一覧に載った人を除いて渡す（衆議院の解散中は除かない。解散中は衆議院へ移る人がいない） */
  previous: PreviousData | null,
): Promise<SangiinBuild & { kept: Kept | null }> {
  checkSangiinInterval(fetcher);
  let details: string[];
  try {
    const built = await buildSangiinFromSite(fetcher, repoRoot, ctx);
    details = [...built.members.problems, ...built.committees.problems.map((p) => `委員会：${p}`)];
    if (!previous || details.length === 0) return { ...built, kept: null };
  } catch (e) {
    if (!previous) throw e;
    details = [errorText(e)];
  }
  const p = previousSangiin(previous);
  return {
    ...p,
    kept: {
      message: `参議院の議員・会派・委員会を取り込めなかったので、前回のデータのまま（参議院議員 ${p.members.memberships.length}人）にした：${reasonText(details)}`,
      expected: false,
      details,
    },
  };
}

/**
 * 前回の参議院のデータ（議員・会派・院と委員会の役職・委員会・出典）のまま進む。取得してよい時間帯の外の晩と、取り込めなかった晩に使う。
 * people は、今回の衆議院の一覧に載った人を除いて渡す（衆議院の解散中は除かない。解散中は衆議院へ移る人がいない）
 */
export function previousSangiin(prev: PreviousData): SangiinBuild {
  const chamberId = CHAMBER_IDS.sangiin;
  const p = previousMembers(prev, chamberId, "src-sangiin-");
  // 人の記録が渡されていない参議院議員は、今回の衆議院の一覧に載った人（衆議院へ移った人。渡す側が除いている）。
  // 参議院の一覧を見ないと在職を終わらせられず、両院で在職中になるので、参議院を取得する晩まで待つ（決定事項35）
  const served = new Set(p.people.map((x) => x.id));
  const problems = p.memberships
    .filter((m) => !served.has(m.personId))
    .map(
      (m) =>
        `前回の参議院議員 ${m.personId} が、衆議院の議員一覧に載っている（院を移った人）。参議院の在職を終わらせるには参議院の一覧が要るので、参議院を取得する時間帯（日本時間 ${SANGIIN_FETCH_HOURS.from}時〜${SANGIIN_FETCH_HOURS.to}時）に始まる取り込みまで待つ`,
    );
  return {
    members: {
      ...p,
      departed: [],
      lastPersonNumber: 0,
      personIdByProfileUrl: new Map(),
      formerProfileUrls: new Set(),
      notes: [],
      problems,
    },
    committees: {
      ...previousCommittees(prev, prev.memberships, chamberId, "src-sangiin-iin-"),
      notes: [],
      problems: [],
    },
    fetched: 0,
    reusedProfiles: 0,
  };
}
