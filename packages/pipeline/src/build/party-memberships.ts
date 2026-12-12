/**
 * 政党の公式サイトの所属国会議員の一覧を取得して、政党と政党への所属を作る（決定事項33）。
 *
 * - 利用条件の使い方を問い合わせている（返事を待っている・これから問い合わせる）党が1つでもあれば、どの党のサイトも取得せず、前回のデータ（いまは空）のまま進む
 *   （党によって載る人と載らない人が分かれないよう、全員「準備中」にしておく）
 * - 取得は党ごとに1日1回まで（その日に取得済みなら使い回す）。同じホストへの間隔は党ごとの設定（robots.txt の Crawl-delay 以上）
 * - 取得や読み取りに失敗したり、決められない人がいたりすれば、前回のデータのまま進む（議員や役職の更新は止めない）。
 *   失敗は fallback で返す（夜間の取り込みは最後に実行を失敗にする）
 */
import type {
  Faction,
  Membership,
  Party,
  PartyMembership,
  Person,
  Source,
} from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { buildPartyLists, type FetchedListPage } from "../normalize/party-memberships.ts";
import { PARTY_SITES, type PartySite, pendingPartySites } from "../sources/party-sites.ts";

export type PartyListsOutcome = {
  parties: Party[];
  partyMemberships: PartyMembership[];
  sources: Source[];
  /** 人が確かめてほしい注意（夜間の取り込みの Pull Request の差分の報告に出す） */
  notes: string[];
  /** 取り込みに失敗して前回のデータのまま進んだ（その理由） */
  fallback: string | null;
  /** 取り込みの記録に出す行 */
  summary: string[];
};

type Previous = { parties: Party[]; partyMemberships: PartyMembership[]; sources: Source[] };

/** 前回のデータ（政党・所属と、それが使う出典） */
function previousPartyData(
  prev: Previous | null,
): Pick<PartyListsOutcome, "parties" | "partyMemberships" | "sources"> {
  const parties = prev?.parties ?? [];
  const partyMemberships = prev?.partyMemberships ?? [];
  const used = new Set([
    ...parties.flatMap((p) => [
      p.officialUrl.sourceId,
      p.leader.sourceId,
      ...p.memberListSourceIds,
    ]),
    ...partyMemberships.map((pm) => pm.sourceId),
  ]);
  return {
    parties,
    partyMemberships,
    sources: (prev?.sources ?? []).filter((s) => used.has(s.id)),
  };
}

export async function buildPartyListsOrKeepPrevious(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: { people: Person[]; memberships: Membership[]; factions: Faction[] },
  prev: Previous | null,
  sites: readonly PartySite[] = PARTY_SITES,
): Promise<PartyListsOutcome> {
  const pending = pendingPartySites(sites);
  if (pending.length > 0)
    return {
      ...previousPartyData(prev),
      notes: [],
      fallback: null,
      summary: [
        `準備中：利用条件の使い方を問い合わせている党がある（${pending
          .map((s) =>
            s.terms.status === "pending" && s.terms.inquiredOn === null
              ? `${s.name}（まだ問い合わせていない）`
              : s.name,
          )
          .join("・")}）。どの党のサイトも取得しない`,
      ],
    };
  const keepPrevious = (reason: string): PartyListsOutcome => {
    const kept = previousPartyData(prev);
    const message = `政党の所属の取り込みに失敗したので、前回のデータのまま（政党 ${kept.parties.length}・所属の記録 ${kept.partyMemberships.length}件）にした。党のサイトの一覧の形が変わっていないか確かめる：${reason}`;
    return { ...kept, notes: [message], fallback: message, summary: [] };
  };
  try {
    for (const s of sites)
      if (fetcher.intervalFor(s.host) < s.minIntervalMs)
        throw new Error(`${s.name}のサイトへの間隔が ${s.minIntervalMs} ミリ秒より短い`);
    const lists: Parameters<typeof buildPartyLists>[0]["lists"] = [];
    let fetched = 0;
    for (const site of sites) {
      const docs = new Map<string, Omit<FetchedListPage, "page">>();
      const pages = await site.read(async (url) => {
        const o = await obtain(fetcher, repoRoot, url);
        if (!o.reused) fetched++;
        docs.set(url, { raw: o.snapshot, retrievedOn: o.retrievedOn });
        return new TextDecoder("utf-8", { fatal: true }).decode(o.body);
      });
      lists.push({
        site,
        pages: pages.map((page) => {
          const doc = docs.get(page.rawUrl);
          if (!doc) throw new Error(`${site.name}：一覧の原本（${page.rawUrl}）を取得していない`);
          return { page, ...doc };
        }),
      });
    }
    const built = buildPartyLists({
      lists,
      ...ctx,
      prev: { partyMemberships: prev?.partyMemberships ?? [], sources: prev?.sources ?? [] },
    });
    if (built.problems.length > 0) return keepPrevious(built.problems.slice(0, 5).join(" / "));
    return {
      parties: built.parties,
      partyMemberships: built.partyMemberships,
      sources: built.sources,
      notes: built.notes.map((n) => `政党の所属：${n}`),
      fallback: null,
      summary: [...built.summary, `新たに取得 ${fetched}件`],
    };
  } catch (e) {
    return keepPrevious(e instanceof Error ? (e.message.split("\n")[0] ?? "") : String(e));
  }
}
