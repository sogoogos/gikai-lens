/**
 * 政党の公式サイトの所属国会議員の一覧と代表者のページを取得して、政党・政党への所属・党の役職（代表者）を作る（決定事項33）。
 *
 * - 返事が来るまで載せないと決めた党（terms が pending）が1つでもあれば、どの党のサイトも取得せず、前回のデータのまま進む
 *   （党によって載る人と載らない人が分かれないように）。いまはない（決定事項40）
 * - 取得は党ごとに1日1回まで（その日に取得済みなら使い回す）。同じホストへの間隔は党ごとの設定（robots.txt の Crawl-delay 以上）
 * - 自動の取り込みで取得できない党（byHand。決定事項44）は、サイトにつながず、運営者が見て登録した一覧
 *   （data/curated/party-lists/）を使う
 * - 取得や読み取りに失敗したり、決められない人がいたりした党は、その党だけを前回のデータのままにし、ほかの党は進める（決定事項70）。
 *   失敗した党をまとめて fallback で返す（夜間の取り込みは最後に実行を失敗にする）
 * - 次のときは、どの党も前回のデータのままにする：どの党のサイトも読めない、失敗した党に前回のデータがない（初めて足した党。
 *   その党の議員だけが欠けるため）、登録した一覧に誤りがある（突き合わせられない人がいる・中身を直したのに見た日が前のままなども）、党によらない問題がある
 */
import type {
  CuratedPartyList,
  Faction,
  Membership,
  Party,
  PartyMembership,
  Person,
  Role,
  Source,
} from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import {
  buildPartyLists,
  type FetchedLeaderPage,
  type FetchedListPage,
  type ReadPartyList,
} from "../normalize/party-memberships.ts";
import type { House } from "../sources/party-lists.ts";
import { PARTY_SITES, type PartySite, pendingPartySites } from "../sources/party-sites.ts";
import { daysBetween, jstDate } from "../util/date.ts";

/** 運営者が見て登録した一覧を、この日数を過ぎたら見直すよう知らせる */
export const BY_HAND_STALE_DAYS = 35;

export type PartyListsOutcome = {
  parties: Party[];
  partyMemberships: PartyMembership[];
  /** 党の役職（代表者。kind: "party"） */
  roles: Role[];
  sources: Source[];
  /** 人が確かめてほしい注意（夜間の取り込みの Pull Request の差分の報告に出す） */
  notes: string[];
  /** 取り込みに失敗して前回のデータのまま進んだ（その理由） */
  fallback: string | null;
  /** 取り込みの記録に出す行 */
  summary: string[];
};

type Previous = {
  parties: Party[];
  partyMemberships: PartyMembership[];
  sources: Source[];
  /** 前回の役職（党の役職だけを使う） */
  roles: Role[];
};

/**
 * 前回のデータ（政党・所属・党の役職と、それが使う出典）。
 * memberships は今回の両院の在職（議員でなくなった人の党の役職を残さないため）
 */
function previousPartyData(
  prev: Previous | null,
  memberships: readonly Membership[],
): Pick<PartyListsOutcome, "parties" | "partyMemberships" | "roles" | "sources"> {
  const parties = prev?.parties ?? [];
  const partyMemberships = prev?.partyMemberships ?? [];
  const serving = new Set(memberships.filter((m) => m.to === null).map((m) => m.personId));
  const roles = (prev?.roles ?? []).filter((r) => r.kind === "party" && serving.has(r.personId));
  const used = new Set([
    ...parties.flatMap((p) => [
      p.officialUrl.sourceId,
      p.leader.sourceId,
      ...p.memberListSourceIds,
    ]),
    ...partyMemberships.map((pm) => pm.sourceId),
    ...roles.map((r) => r.sourceId),
  ]);
  return {
    parties,
    partyMemberships,
    roles,
    sources: (prev?.sources ?? []).filter((s) => used.has(s.id)),
  };
}

/**
 * 衆議院の議員が前回のままの晩は、どの党のサイトも取得せず、前回のデータのまま進む（決定事項47）。
 * 解散すると党の一覧から衆議院の人がいっせいに外れ、選挙のあとは新しい人が載るので、前回の議員と突き合わせられないため
 */
export function pausedPartyLists(
  prev: Previous | null,
  memberships: readonly Membership[],
): PartyListsOutcome {
  return {
    ...previousPartyData(prev, memberships),
    notes: [],
    fallback: null,
    summary: [
      "衆議院の議員が前回のデータのままなので、どの党のサイトも取得せず、前回のデータのまま",
    ],
  };
}

const firstLine = (e: unknown) =>
  e instanceof Error ? (e.message.split("\n")[0] ?? "") : String(e);
const byHandFile = (partyId: string) => `data/curated/party-lists/${partyId}.json`;

/** 運営者が見て登録した一覧を、取得した一覧と同じ形にする（原本はない。取得日は、運営者が見た日） */
function registeredList(
  site: PartySite,
  byHand: NonNullable<PartySite["byHand"]>,
  reg: CuratedPartyList | undefined,
  today: string,
): ReadPartyList {
  if (!reg)
    throw new Error(
      `自動の取り込みで取得できない党なので、運営者が一覧を見て ${byHandFile(site.id)} に登録する（まだ登録がない）`,
    );
  if (reg.checkedAt > today) throw new Error(`${byHandFile(site.id)} の checkedAt が先の日付`);
  const houses: House[] = ["衆議院", "参議院"];
  const fetched = { raw: null, retrievedOn: reg.checkedAt };
  return {
    site,
    pages: houses.map((house) => {
      const page = reg.pages.find((p) => p.house === house);
      if (!page) throw new Error(`${byHandFile(site.id)} に${house}の一覧がない`);
      const url = byHand.pages[house];
      const members = page.members.map((m) => ({ ...m, altNames: [], house }));
      return { page: { url, house, rawUrl: url, members }, ...fetched };
    }),
    leader: {
      page: { url: byHand.leaderUrl, rawUrl: byHand.leaderUrl, ...reg.leader, kana: null },
      label: site.leader.label,
      ...fetched,
    },
  };
}

export async function buildPartyListsOrKeepPrevious(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: { people: Person[]; memberships: Membership[]; factions: Faction[] },
  prev: Previous | null,
  sites: readonly PartySite[] = PARTY_SITES,
  /** 運営者が見て登録した一覧を読む（決定事項44） */
  readByHand: () => Promise<CuratedPartyList[]> = async () => [],
  today: string = jstDate(),
): Promise<PartyListsOutcome> {
  const pending = pendingPartySites(sites);
  if (pending.length > 0)
    return {
      ...previousPartyData(prev, ctx.memberships),
      notes: [],
      fallback: null,
      summary: [
        `利用条件の返事を待つと決めた党がある（${pending
          .map((s) =>
            s.terms.status === "pending" && s.terms.inquiredOn === null
              ? `${s.name}（まだ問い合わせていない）`
              : s.name,
          )
          .join("・")}）。どの党のサイトも取得せず、前回のデータのまま`,
      ],
    };
  const keepPrevious = (reason: string): PartyListsOutcome => {
    const kept = previousPartyData(prev, ctx.memberships);
    const message = `政党の所属の取り込みに失敗したので、前回のデータのまま（政党 ${kept.parties.length}・所属の記録 ${kept.partyMemberships.length}件・党の役職 ${kept.roles.length}件）にした。党のサイトの一覧・代表者のページの形が変わっていないか確かめる：${reason}`;
    return { ...kept, notes: [message], fallback: message, summary: [] };
  };
  try {
    for (const s of sites)
      if (fetcher.intervalFor(s.host) < s.minIntervalMs)
        throw new Error(`${s.name}のサイトへの間隔が ${s.minIntervalMs} ミリ秒より短い`);
    const registered = new Map((await readByHand()).map((r) => [r.partyId, r]));
    const stray = [...registered.keys()].filter(
      (id) => !sites.some((s) => s.id === id && s.byHand !== undefined),
    );
    if (stray.length > 0)
      throw new Error(`登録した一覧を使わない党の登録がある（${stray.join("、")}）`);
    const lists = new Map<string, ReadPartyList>();
    /** 失敗した党の ID → 理由 */
    const failures = new Map<string, string>();
    const reasons = () => sites.flatMap((s) => failures.get(s.id) ?? []).join(" / ");
    const failed = () =>
      keepPrevious(`${reasons()}（${sites.length}党のうち、読めた党 ${lists.size}）`);
    // 登録した一覧に誤りがあれば、どの党も載せられないので、ほかの党のサイトにつなぐ前に止める
    for (const site of sites) {
      if (!site.byHand) continue;
      try {
        lists.set(site.id, registeredList(site, site.byHand, registered.get(site.id), today));
      } catch (e) {
        failures.set(site.id, `${site.name}：${firstLine(e)}`);
      }
    }
    if (failures.size > 0) return failed();
    let fetched = 0;
    const fetchList = async (site: PartySite): Promise<ReadPartyList> => {
      const docs = new Map<string, Omit<FetchedListPage, "page">>();
      const get = async (url: string) => {
        const o = await obtain(fetcher, repoRoot, url);
        if (!o.reused) fetched++;
        docs.set(url, { raw: o.snapshot, retrievedOn: o.retrievedOn });
        return new TextDecoder("utf-8", { fatal: true }).decode(o.body);
      };
      const pages = await site.read(get);
      // 代表者のページ（一覧と同じページなら、同じ日の取得を使い回す）
      const leaderPage = await site.leader.read(get);
      const leaderDoc = docs.get(leaderPage.rawUrl);
      if (!leaderDoc) throw new Error(`代表者の原本（${leaderPage.rawUrl}）を取得していない`);
      const leader: FetchedLeaderPage = {
        page: leaderPage,
        label: site.leader.label,
        ...leaderDoc,
      };
      return {
        site,
        pages: pages.map((page) => {
          const doc = docs.get(page.rawUrl);
          if (!doc) throw new Error(`一覧の原本（${page.rawUrl}）を取得していない`);
          return { page, ...doc };
        }),
        leader,
      };
    };
    for (const site of sites) {
      if (site.byHand) continue;
      try {
        lists.set(site.id, await fetchList(site));
      } catch (e) {
        failures.set(site.id, `${site.name}：${firstLine(e)}`);
      }
    }
    const hasPrevious = new Set(prev?.parties.map((p) => p.id));
    /** ほかの党だけを進められるか：1つは党のサイトを読めていて、失敗したどの党にも前回のデータがある */
    const canContinue = () =>
      (failures.size === 0 || sites.some((s) => !s.byHand && lists.has(s.id))) &&
      [...failures.keys()].every((id) => hasPrevious.has(id));
    if (!canContinue()) return failed();
    const build = () =>
      buildPartyLists({
        // 書き出す順は、党の並びのまま
        lists: sites.map((site) => lists.get(site.id) ?? { site, unread: true as const }),
        ...ctx,
        prev: {
          parties: prev?.parties ?? [],
          partyMemberships: prev?.partyMemberships ?? [],
          sources: prev?.sources ?? [],
          roles: (prev?.roles ?? []).filter((r) => r.kind === "party"),
        },
      });
    let built = build();
    // 突き合わせで決められない人がいた党も、その党だけを前回のままにして、作り直す
    while (built.problems.length > 0) {
      const all = built.problems.slice(0, 5).join(" / ");
      // 登録した一覧の誤りは、直せば済むので、どの党も前回のままにして知らせる（「読めなかった党」の印を付けると、
      // もともと自動では読んでいない党のページの断り書きが、実際と合わなくなる）
      const registeredWrong = built.partyProblems.some((p) =>
        sites.some((s) => s.id === p.partyId && s.byHand),
      );
      if (built.partyProblems.length < built.problems.length || registeredWrong)
        return keepPrevious(all);
      for (const s of sites) {
        const own = built.partyProblems.filter((p) => p.partyId === s.id).map((p) => p.text);
        if (own.length === 0) continue;
        lists.delete(s.id);
        failures.set(s.id, `${s.name}：${own.slice(0, 5).join(" / ")}`);
      }
      if (!canContinue()) return keepPrevious(all);
      built = build();
    }
    const kept = sites.filter((s) => failures.has(s.id)).map((s) => s.name);
    const fallback =
      kept.length === 0
        ? null
        : `政党の所属の取り込みで、${kept.join("・")}の一覧か代表者のページを読めなかったので、この党だけ前回のデータのままにした（ほかの${sites.length - kept.length}党は更新した）。党のページの形が変わっていないか確かめる：${reasons()}`;
    const stale = sites.flatMap((s) => {
      const checkedAt = s.byHand && registered.get(s.id)?.checkedAt;
      return checkedAt && daysBetween(checkedAt, today) > BY_HAND_STALE_DAYS
        ? [
            `${s.name}の一覧は、運営者が ${checkedAt} に見て登録したもので、${BY_HAND_STALE_DAYS}日を過ぎた。一覧と代表者のページを見直して ${byHandFile(s.id)} を直す（変わっていなければ checkedAt だけ）`,
          ]
        : [];
    });
    return {
      parties: built.parties,
      partyMemberships: built.partyMemberships,
      roles: built.roles,
      sources: built.sources,
      notes: [
        ...(fallback === null ? [] : [fallback]),
        ...[...built.notes, ...stale].map((n) => `政党の所属：${n}`),
      ],
      fallback,
      summary: [...built.summary, `新たに取得 ${fetched}件`],
    };
  } catch (e) {
    return keepPrevious(firstLine(e));
  }
}
