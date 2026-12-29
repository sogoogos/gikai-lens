/**
 * 衆議院のウェブサイトから、議員（人・在職）と会派を作る（取得・読み込み・突き合わせ）。
 * 取得の条件は docs/plan.md の決定事項19（同じホストへの間隔は3秒以上。fetcher の設定で守る）。
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { electedTermsOf } from "@gikai-lens/core";
import {
  type District,
  type Election,
  type Faction,
  type Membership,
  type Person,
  Role,
  Source,
} from "@gikai-lens/schema";
import { z } from "zod";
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
  type ShugiinMembersInput,
} from "../normalize/shugiin-members.ts";
import {
  type ElectedTerm,
  FACTION_COUNTS_URL,
  type ListedMember,
  MEMBER_LIST_PAGES,
  memberListUrl,
  type ProfileFacts,
  parseFactionCounts,
  parseMemberList,
  parseProfile,
  SHUGIIN_SITE,
  ShugiinUnavailableError,
  shugiinPage,
} from "../sources/shugiin.ts";
import {
  errorText,
  type Kept,
  type PreviousData,
  previousMembers,
  reasonText,
} from "./keep-previous.ts";

/**
 * 会派名 → URL 用の名前（略称の読みを外務省ヘボン式で。長音は書かない）。
 * 新しい会派ができたら、ここに足すまで衆議院は前回のデータのままになる（URL を恒久的に保つため、自動では決めない）
 */
export const SHUGIIN_FACTION_SLUGS: Record<string, string> = {
  "自由民主党・無所属の会": "jimin",
  中道: "chudo",
  "立憲民主党・無所属": "rikken",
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

/** マージ前の夜間のデータのうち、取得し直す議員を決めるのに使うもの（値には使わない） */
export interface PendingNightly {
  sources: Source[];
  roles: Role[];
}

/**
 * マージ前の夜間のデータ（data/nightly）から、週1回の日でなくても、マージされるまで毎晩取り直す議員を決める。
 * 値はマージ前のデータからは使わず、取り直したものを使う（週1回しか取得しない議員の変更が、翌晩の Pull Request から
 * 消えないように。#45）。
 * - 議員プロフィールの出典（読み取った事実のハッシュ）が main と違い、マージ前のデータの側で取得し直したもの
 *   （取得日が main より新しいもの）。main の側だけが変わったとき（別の PR をマージしたときなど）は数えない
 * - main にいない議員の出典（新しい議員）
 * - 議長・副議長に就いている議員（肩書はプロフィールの見出しからしか分からないので、main と同じく毎晩取り直す）
 */
export function pendingProfileChanges(prevSources: Source[], pending: PendingNightly): Set<string> {
  const prev = new Map(prevSources.map((s) => [s.id, s]));
  const prefix = SHUGIIN_SOURCE_IDS.profile("");
  const out = new Set<string>();
  for (const s of pending.sources) {
    if (!s.id.startsWith(prefix)) continue;
    const p = prev.get(s.id);
    if (!p || (!sameContent(p, s) && s.retrievedAt > p.retrievedAt))
      out.add(s.id.slice(prefix.length));
  }
  for (const r of pending.roles) if (r.kind === "chamber" && r.to === null) out.add(r.personId);
  return out;
}

/** マージ前の夜間のデータ（data/normalized の形）から、出典と役職だけを読む */
export async function readPendingNightly(dir: string): Promise<PendingNightly> {
  const read = async <T>(file: string, schema: z.ZodType<T>): Promise<T> => {
    const parsed = schema.safeParse(JSON.parse(await readFile(join(dir, file), "utf8")));
    if (!parsed.success) throw new Error(`${file} の形が違う`);
    return parsed.data;
  };
  return {
    sources: await read("sources.json", z.array(Source)),
    roles: await read("roles.json", z.array(Role)),
  };
}

/**
 * 議員プロフィールを取得しない日に、前回のデータから作る「当選した回」（まだ取り込んでいなければ、最後の1回だけ）。
 * 繰上当選の人は、取得した日と同じ印にする（出典の中身のハッシュが、取得しなかった日に変わらないように）
 */
export function previousElectedTerms(
  ms: Pick<Membership, "electedVia" | "electedIn">,
  election: Pick<Election, "slug">,
): ElectedTerm[] {
  const known = electedTermsOf(ms.electedIn?.value);
  if (known.length > 0) return known;
  return [
    {
      term: Number(election.slug),
      via: ms.electedVia.value === "pr-replacement" ? "replacement" : "general",
    },
  ];
}

/** fetcher に設定する、衆議院のサイトへの間隔 */
export const SHUGIIN_HOST_INTERVAL = { [SHUGIIN_SITE.host]: SHUGIIN_SITE.minIntervalMs };

/** 衆議院のサイトへの間隔が、決めた長さより短ければ止める（決定事項19） */
export function checkShugiinInterval(fetcher: PoliteFetcher): void {
  if (fetcher.intervalFor(SHUGIIN_SITE.host) < SHUGIIN_SITE.minIntervalMs)
    throw new Error(`衆議院のサイトへの間隔が ${SHUGIIN_SITE.minIntervalMs} ミリ秒より短い`);
}

export interface ShugiinMembersContext {
  districts: District[];
  elections: Election[];
  prev: {
    /** 発番済みの人の ID の最大の番号（manifest。前回のデータがなければ 0） */
    lastPersonNumber: number;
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
  /** マージ前の夜間のデータ（議員プロフィールが変わった議員などを、今夜も取り直すため。#45） */
  pending?: PendingNightly;
  /** 衆議院の解散の日と出典（総選挙のあとの議員に切り替えるため。buildShugiinMembers） */
  dissolution?: ShugiinMembersInput["dissolution"];
  /** 前回のデータの人すべて（同じふりがなの人を知らせるためだけに使う。buildShugiinMembers） */
  noticePeople?: Person[];
}

export type ShugiinMembersBuild = ShugiinMembers & {
  fetched: number;
  reusedProfiles: number;
  pendingProfiles: number;
};

/**
 * 衆議院の議員と会派を取り込む。ページが見られない（解散中など）・取得や読み取りに失敗した・確かめに通らないときは、
 * 衆議院の分だけ前回のデータのまま進む（決定事項47）。前回のデータがなければ（初めて作るとき）、これまでどおり止める
 */
export async function buildShugiinMembersOrKeepPrevious(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: ShugiinMembersContext,
  previous: PreviousData | null,
): Promise<ShugiinMembersBuild & { kept: Kept | null }> {
  checkShugiinInterval(fetcher);
  let details: string[];
  let expected = false;
  try {
    const built = await buildShugiinMembersFromSite(fetcher, repoRoot, ctx);
    if (!previous || built.problems.length === 0) return { ...built, kept: null };
    details = built.problems;
  } catch (e) {
    if (!previous) throw e;
    details = [errorText(e)];
    expected = e instanceof ShugiinUnavailableError && e.wholeSection;
  }
  const p = previousMembers(previous, CHAMBER_IDS.shugiin, "src-shugiin-");
  return {
    ...p,
    departed: [],
    lastPersonNumber: ctx.prev.lastPersonNumber,
    switchedTo: null,
    endedAtDissolution: [],
    notes: [],
    problems: [],
    fetched: 0,
    reusedProfiles: 0,
    pendingProfiles: 0,
    kept: {
      message: `${
        expected
          ? "衆議院のサイトが、議員一覧などをいまは見せていない（解散すると、選挙のあとの国会の召集のころまで見られなくなる。これまでは1か月ほど）ので"
          : "衆議院の議員と会派を取り込めなかったので"
      }、衆議院の議員・会派・委員会と、政党への所属は、前回のデータのまま（衆議院議員 ${p.memberships.length}人）にした：${reasonText(details)}`,
      expected,
      details,
    },
  };
}

export async function buildShugiinMembersFromSite(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: ShugiinMembersContext,
): Promise<ShugiinMembersBuild> {
  checkShugiinInterval(fetcher);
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
    lists.push(fetchedPage(url, o, parseMemberList(shugiinPage(o.body, url), url)));
  }
  const fco = await get(FACTION_COUNTS_URL);
  const factionCounts = fetchedPage(
    FACTION_COUNTS_URL,
    fco,
    parseFactionCounts(shugiinPage(fco.body, FACTION_COUNTS_URL)),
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
  const pending = pendingProfileChanges(prev.sources, ctx.pending ?? { sources: [], roles: [] });
  let pendingProfiles = 0;
  const fromPrevious = (m: ListedMember & { profileUrl: string }): Fetched<ProfileFacts> | null => {
    const p = prevByName.get(`${m.name}|${m.nameKana}`);
    if (p && pending.has(p.id) && !chamberRoleHolders.has(p.id) && !profileDue(p.id, ctx.today))
      pendingProfiles++;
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
    // 総選挙のあと一覧だけで作った在職（当選した回がない）は、個別のページができた晩に、全員分を読み直して埋める。
    // 出典に残っている議員プロフィールは解散の前のものなので、使い回さない（決定事項47④）
    if (!ms.electedIn) return null;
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
        ministries: p.exBureaucrat.value?.organizations ?? null,
        factionName: faction.name,
        birth: p.birthDate.value ? { date: p.birthDate.value, wording: "born" } : null,
        electedTerms: previousElectedTerms(ms, election),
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
  for (const listed of lists.flatMap((l) => l.parsed.members)) {
    // 一覧の行にリンクがない（総選挙のあと、個別のページができるまで）議員は、一覧だけで作る（buildShugiinMembers）
    const { profileUrl } = listed;
    if (profileUrl === null) continue;
    const m = { ...listed, profileUrl };
    const reuse = fromPrevious(m);
    if (reuse) {
      profiles.set(m.profileUrl, reuse);
      reusedProfiles++;
      continue;
    }
    const o = await get(m.profileUrl);
    profiles.set(
      m.profileUrl,
      fetchedPage(m.profileUrl, o, parseProfile(shugiinPage(o.body, m.profileUrl), m.profileUrl)),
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
    dissolution: ctx.dissolution ?? null,
    noticePeople: ctx.noticePeople ?? [],
  });
  return { ...built, fetched, reusedProfiles, pendingProfiles };
}
