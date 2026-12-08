/**
 * 衆議院のウェブサイトから、議員（人・在職）と会派を作る（取得・読み込み・突き合わせ）。
 * 取得の条件は docs/plan.md の決定事項19（同じホストへの間隔は3秒以上。fetcher の設定で守る）。
 */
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
import {
  buildShugiinMembers,
  type Fetched,
  factionMatches,
  listedDistrictId,
  SHUGIIN_SOURCE_IDS,
  type ShugiinMembers,
} from "../normalize/shugiin-members.ts";
import {
  decodeShiftJis,
  FACTION_COUNTS_URL,
  type ListedMember,
  MEMBER_LIST_PAGES,
  memberListUrl,
  type ProfileFacts,
  parseFactionCounts,
  parseMemberList,
  parseProfile,
  SHUGIIN_SITE,
} from "../sources/shugiin.ts";

/**
 * 会派名 → URL 用の名前（略称の読みを外務省ヘボン式で。長音は書かない）。
 * 新しい会派ができたら、ここに足すまで取り込みは止まる（URL を恒久的に保つため、自動では決めない）
 */
export const SHUGIIN_FACTION_SLUGS: Record<string, string> = {
  "自由民主党・無所属の会": "jimin",
  中道: "chudo",
  日本維新の会: "ishin",
  "国民民主党・無所属クラブ": "kokumin",
  参政党: "sansei",
  チームみらい: "mirai",
  日本共産党: "kyosan",
  志士の会: "shishi",
};

/**
 * 議員プロフィールを取得し直す日か。一覧の内容が前回と同じ議員は、議員ごとに週1回（ID で曜日を分ける）だけ取得する
 * （決定事項19「必要なページだけ」）。新しい議員と、一覧の内容が変わった議員は毎回取得する
 */
export function profileDue(personId: string, today: string): boolean {
  const day = Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000);
  return Number(personId.slice(1)) % 7 === day % 7;
}

/**
 * マージ前の夜間のデータ（data/nightly）で、議員プロフィール（出典の原本）が main と違う議員。
 * 週1回の日でなくても、マージされるまで毎晩取り直す。値はマージ前のデータからは使わず、取り直したものを使う
 * （週1回しか取得しない議員の変更が、翌晩の Pull Request から消えないように。#45）
 */
export function pendingProfileChanges(
  prevSources: Source[],
  pendingSources: Source[],
): Set<string> {
  const prev = new Map(prevSources.map((s) => [s.id, s]));
  const prefix = SHUGIIN_SOURCE_IDS.profile("");
  const out = new Set<string>();
  for (const s of pendingSources) {
    if (!s.id.startsWith(prefix)) continue;
    const p = prev.get(s.id);
    if (!p || !sameContent(p, s)) out.add(s.id.slice(prefix.length));
  }
  return out;
}

/** fetcher に設定する、衆議院のサイトへの間隔 */
export const SHUGIIN_HOST_INTERVAL = { [SHUGIIN_SITE.host]: SHUGIIN_SITE.minIntervalMs };

export async function buildShugiinMembersFromSite(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: {
    districts: District[];
    elections: Election[];
    prev: {
      people: Person[];
      memberships: Membership[];
      factions: Faction[];
      sources: Source[];
      roles: Role[];
    };
    /** 今日（YYYY-MM-DD） */
    today: string;
    /** 議員プロフィールを全員分読み直す（読み取りのルールを変えたときなど。同じ日に取得済みの原本があればそれを使う） */
    allProfiles?: boolean;
    /** マージ前の夜間のデータの出典（議員プロフィールが main と違う議員を、今夜も取り直すため。#45） */
    pendingSources?: Source[];
  },
): Promise<ShugiinMembers & { fetched: number; reusedProfiles: number; pendingProfiles: number }> {
  if (fetcher.intervalFor(SHUGIIN_SITE.host) < SHUGIIN_SITE.minIntervalMs)
    throw new Error(`衆議院のサイトへの間隔が ${SHUGIIN_SITE.minIntervalMs} ミリ秒より短い`);
  let fetched = 0;
  const get = async (url: string) => {
    const o = await obtain(fetcher, repoRoot, url);
    if (!o.reused) fetched++;
    return o;
  };
  const fetchedPage = <T>(
    url: string,
    o: Awaited<ReturnType<typeof obtain>>,
    parsed: T,
  ): Fetched<T> => ({
    url,
    parsed,
    raw: o.snapshot,
    retrievedOn: o.retrievedOn,
  });

  const lists = [];
  for (let page = 1; page <= MEMBER_LIST_PAGES; page++) {
    const url = memberListUrl(page);
    const o = await get(url);
    lists.push(fetchedPage(url, o, parseMemberList(decodeShiftJis(o.body), url)));
  }
  const fco = await get(FACTION_COUNTS_URL);
  const factionCounts = fetchedPage(
    FACTION_COUNTS_URL,
    fco,
    parseFactionCounts(decodeShiftJis(fco.body)),
  );

  // 前回のデータから作れる議員プロフィール（一覧の内容が前回と同じで、今日が取得し直す日でない議員）
  const { prev } = ctx;
  const prevCurrent = new Map(
    prev.memberships
      .filter((x) => x.chamberId === CHAMBER_IDS.shugiin && x.to === null)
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
  // 議長・副議長はプロフィールの見出しからしか分からないので、毎回取得する
  const chamberRoleHolders = new Set(
    prev.roles.filter((r) => r.kind === "chamber" && r.to === null).map((r) => r.personId),
  );
  const pending = pendingProfileChanges(prev.sources, ctx.pendingSources ?? []);
  let pendingProfiles = 0;
  const fromPrevious = (m: ListedMember): Fetched<ProfileFacts> | null => {
    const p = prevByName.get(`${m.name}|${m.nameKana}`);
    if (p && pending.has(p.id) && !profileDue(p.id, ctx.today)) pendingProfiles++;
    if (
      ctx.allProfiles ||
      !p ||
      chamberRoleHolders.has(p.id) ||
      pending.has(p.id) ||
      profileDue(p.id, ctx.today)
    )
      return null;
    const ms = prevCurrent.get(p.id);
    const src = prevSources.get(SHUGIIN_SOURCE_IDS.profile(p.id));
    const aff = ms?.affiliations.at(-1)?.value;
    const faction = aff ? prevFactions.get(aff.factionId) : undefined;
    const election = ms?.electionId ? electionById.get(ms.electionId) : undefined;
    if (!ms || !src?.raw || !faction || !election) return null;
    const same =
      src.url === m.profileUrl &&
      factionMatches(faction, m.factionShort) &&
      ms.districtId.value === listedDistrictId(m, ctx.districts) &&
      ms.timesElected.value === m.timesElected;
    if (!same) return null;
    return {
      url: m.profileUrl,
      parsed: {
        name: m.name,
        nameKana: m.nameKana,
        electedFrom: "",
        headingTitle: null,
        ministries: p.exBureaucrat.value?.organizations ?? [],
        factionName: faction.name,
        birth: p.birthDate.value ? { date: p.birthDate.value, wording: "born" } : null,
        electedTerms: [{ term: Number(election.slug), via: "general" }],
        timesElected: m.timesElected,
        asOf: null,
      },
      raw: { path: src.raw.path, sha256: src.raw.sha256 },
      retrievedOn: src.retrievedAt,
      fromPrevious: true,
    };
  };

  const profiles = new Map<string, Fetched<ProfileFacts>>();
  let reusedProfiles = 0;
  for (const m of lists.flatMap((l) => l.parsed.members)) {
    const reuse = fromPrevious(m);
    if (reuse) {
      profiles.set(m.profileUrl, reuse);
      reusedProfiles++;
      continue;
    }
    const o = await get(m.profileUrl);
    profiles.set(
      m.profileUrl,
      fetchedPage(m.profileUrl, o, parseProfile(decodeShiftJis(o.body), m.profileUrl)),
    );
  }

  const built = buildShugiinMembers({
    lists,
    factionCounts,
    profiles,
    districts: ctx.districts,
    elections: ctx.elections,
    prev: ctx.prev,
    factionSlugs: SHUGIIN_FACTION_SLUGS,
  });
  return { ...built, fetched, reusedProfiles, pendingProfiles };
}
