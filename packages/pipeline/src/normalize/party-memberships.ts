/**
 * 政党の公式サイトの所属国会議員の一覧から、政党と政党への所属（決定事項33）を作る。
 *
 * - 一覧の人を、いまの議員（と、前回まで一覧に載っていた元議員）と、氏名で突き合わせる。氏名が合わなければ読みで
 *   突き合わせる（通称・ひらがな交じりの表記があるため。読みで決めた人は、人が確かめられるよう注意に出す）。
 *   院が分かれば、その院の議員の中から探す。決められない人が1人でもいれば問題として返す（取り込みは前回のデータのまま進む）
 * - 始まりの日は入党した日ではなく、一覧で確かめた日（出典の取得日。中身が前回と同じ出典は前回の取得日のまま）。
 *   前回から載っている人は、前回の日のまま。載らなくなった人は、その日を終わりの日にする（離党した日ではない）
 * - 一覧に載っているが、いまは議員でない人（議員をやめた人が残っている）は、記録を作らず注意に出す
 */
import { createHash } from "node:crypto";
import { partyListedNote, partyListName } from "@gikai-lens/core";
import type {
  Faction,
  Membership,
  Party,
  PartyMembership,
  Person,
  Source,
} from "@gikai-lens/schema";
import type { House, ListedMember, ListPage } from "../sources/party-lists.ts";
import type { PartySite } from "../sources/party-sites.ts";
import { comparableName, toHiragana } from "../util/japanese-name.ts";
import { keepUnchangedSources } from "./kokkai-dataset.ts";
import { CHAMBER_IDS } from "./kokkai-districts.ts";

export interface FetchedListPage {
  page: ListPage;
  /** 一覧を読んだ原本（page.rawUrl）の保存先とハッシュ */
  raw: { path: string; sha256: string };
  /** 取得日（YYYY-MM-DD） */
  retrievedOn: string;
}

export interface PartyListsInput {
  lists: {
    site: Pick<PartySite, "id" | "slug" | "name" | "shortName" | "colorToken" | "officialUrl">;
    pages: FetchedListPage[];
  }[];
  people: Person[];
  memberships: Membership[];
  factions: Faction[];
  prev: { partyMemberships: PartyMembership[]; sources: Source[] };
}

export interface PartyListsBuilt {
  parties: Party[];
  partyMemberships: PartyMembership[];
  sources: Source[];
  /** 止める問題（決められない人など）。あれば取り込みは前回のデータのまま進む */
  problems: string[];
  /** 人が確かめてほしい注意（読みで突き合わせた人、一覧に残っている元議員、載らなくなった人など） */
  notes: string[];
  /** 党ごとの人数など（取り込みの記録に出す） */
  summary: string[];
}

const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const kanaKey = (s: string) => toHiragana(s).replace(/[\s　・]/g, "");
const HOUSE_OF: Record<string, House> = {
  [CHAMBER_IDS.shugiin]: "衆議院",
  [CHAMBER_IDS.sangiin]: "参議院",
};
const SLUG_OF_HOUSE: Record<House, string> = { 衆議院: "shugiin", 参議院: "sangiin" };

/** 一覧の1ページの出典の ID（衆参で別のページなら院ごと） */
export const partyListSourceId = (slug: string, house: House | null) =>
  house === null ? `src-party-${slug}` : `src-party-${slug}-${SLUG_OF_HOUSE[house]}`;

interface Candidate {
  person: Person;
  house: House;
  /** いまは議員でない（前回まで一覧に載っていた元議員） */
  former: boolean;
  nameKey: string;
  kanaKey: string;
}

export function buildPartyLists(input: PartyListsInput): PartyListsBuilt {
  const problems: string[] = [];
  const notes: string[] = [];
  const summary: string[] = [];
  const peopleById = new Map(input.people.map((p) => [p.id, p]));
  const candidate = (person: Person, house: House, former: boolean): Candidate => ({
    person,
    house,
    former,
    nameKey: comparableName(person.name.value ?? ""),
    kanaKey: kanaKey(person.nameKana.value ?? ""),
  });

  // 突き合わせる相手：いまの議員と、前回まで一覧に載っていた（記録が終わっていない）元議員
  const pool = new Map<string, Candidate>();
  for (const m of input.memberships) {
    const person = peopleById.get(m.personId);
    const house = HOUSE_OF[m.chamberId];
    if (m.to === null && person && house) pool.set(person.id, candidate(person, house, false));
  }
  const openPrev = input.prev.partyMemberships.filter((pm) => pm.to === null);
  for (const pm of openPrev) {
    if (pool.has(pm.personId)) continue;
    const person = peopleById.get(pm.personId);
    const last = input.memberships
      .filter((m) => m.personId === pm.personId)
      .sort((a, b) => (a.from < b.from ? 1 : -1))[0];
    const house = last ? HOUSE_OF[last.chamberId] : undefined;
    if (person && house) pool.set(person.id, candidate(person, house, true));
  }
  const candidates = [...pool.values()];

  /**
   * 一覧の1人を、議員に突き合わせる。null は、いまは議員でない人（記録しない）、undefined は決められない人（問題に出した）。
   * byKana は、氏名の表記が違うので読みで決めた
   */
  const match = (
    e: ListedMember,
    pageHouse: House | null,
    where: string,
  ): { c: Candidate; byKana: boolean } | null | undefined => {
    const house = e.house ?? pageHouse;
    const inHouse = candidates.filter((c) => house === null || c.house === house);
    const names = new Set([e.name, ...e.altNames].map(comparableName));
    const who = `${where}「${e.name}${e.kana ? `（${e.kana}）` : ""}」`;
    const byName = inHouse.filter((c) => names.has(c.nameKey));
    if (byName.length === 1) return { c: byName[0] as Candidate, byKana: false };
    if (byName.length > 1) {
      problems.push(`${who}に当たる議員が${byName.length}人いて決められない`);
      return undefined;
    }
    if (e.kana !== null) {
      const byKana = inHouse.filter((c) => c.kanaKey === kanaKey(e.kana ?? ""));
      if (byKana.length === 1) return { c: byKana[0] as Candidate, byKana: true };
      if (byKana.length > 1) {
        problems.push(`${who}に読みが同じ議員が${byKana.length}人いて決められない`);
        return undefined;
      }
    }
    const formers = input.people.filter(
      (p) => !pool.has(p.id) && names.has(comparableName(p.name.value ?? "")),
    );
    if (formers.length > 0) {
      summary.push(
        `${who}は、一覧に載っているが、いまは${house ?? "国会"}議員でないので記録しない`,
      );
      return null;
    }
    problems.push(`${who}が${house ?? "衆議院・参議院"}の議員の中に見つからない`);
    return undefined;
  };

  // 出典（一覧のページごと）。中身が前回と同じなら前回の取得日のまま。所属の日付にもこの取得日を使う
  const sources = keepUnchangedSources(
    input.lists.flatMap(({ site, pages }) =>
      pages.map(
        (p): Source => ({
          id: partyListSourceId(site.slug, p.page.house),
          url: p.page.url,
          title: `${partyListName(site.name)}${p.page.house ? `（${p.page.house}）` : ""}`,
          publisher: site.name,
          retrievedAt: p.retrievedOn,
          raw: { ...p.raw, contentSha256: digest(p.page.members) },
          licenseId: "party-site",
        }),
      ),
    ),
    input.prev.sources,
  );
  const sourceById = new Map(sources.map((s) => [s.id, s]));

  const parties: Party[] = [];
  const partyMemberships: PartyMembership[] = [];
  const listedAnywhere = new Set<string>();
  for (const { site, pages } of input.lists) {
    const listName = partyListName(site.name);
    const pageSources = pages.map((p) => {
      const s = sourceById.get(partyListSourceId(site.slug, p.page.house));
      if (!s) throw new Error(`出典がない：${site.name}`);
      return { p, s };
    });
    /** 載っている人 → 載っていたページの出典 */
    const listed = new Map<string, Source>();
    /** 読みで突き合わせた人 → 一覧の表記 */
    const byKana = new Map<string, string>();
    for (const { p, s } of pageSources)
      for (const e of p.page.members) {
        const r = match(e, p.page.house, listName);
        if (!r || listed.has(r.c.person.id)) continue;
        listed.set(r.c.person.id, s);
        if (r.byKana) byKana.set(r.c.person.id, e.name);
      }
    for (const id of listed.keys()) listedAnywhere.add(id);
    /** 載らなくなった人の終わりの日：その人の院のページ（院で分かれていなければ、ただ1つのページ）の取得日 */
    const pageFor = (personId: string): Source => {
      const house = pool.get(personId)?.house;
      return (
        pageSources.find(({ p }) => p.page.house !== null && p.page.house === house)?.s ??
        (pageSources[0]?.s as Source)
      );
    };

    const prevOfParty = input.prev.partyMemberships.filter((pm) => pm.partyId === site.id);
    const stillOpen = new Set<string>();
    let ended = 0;
    for (const pm of prevOfParty) {
      if (pm.to !== null) {
        partyMemberships.push(pm);
        continue;
      }
      const s = listed.get(pm.personId);
      if (s) {
        partyMemberships.push({ ...pm, sourceId: s.id });
        stillOpen.add(pm.personId);
      } else {
        const end = pageFor(pm.personId);
        partyMemberships.push({
          ...pm,
          // 始まりの日より前にはしない（日付の文字列は YYYY-MM-DD なので、並べた後ろが遅い日）
          to: [pm.from, end.retrievedAt].sort().at(-1) ?? pm.from,
          sourceId: end.id,
          note: partyListedNote(listName, true),
        });
        ended++;
      }
    }
    let added = 0;
    for (const [personId, s] of listed) {
      if (stillOpen.has(personId)) continue;
      const listedAs = byKana.get(personId);
      if (listedAs !== undefined)
        notes.push(
          `${listName}の「${listedAs}」は、氏名の表記が違うので読みで突き合わせた（${peopleById.get(personId)?.name.value}）`,
        );
      partyMemberships.push({
        personId,
        partyId: site.id,
        from: s.retrievedAt,
        to: null,
        sourceId: s.id,
        note: partyListedNote(listName, false),
      });
      added++;
    }
    if (ended > 0)
      notes.push(
        `${site.name}：前回まで一覧に載っていた ${ended}人が載っていない（離党・党名の変更か、一覧の作りが変わって読めていないかを確かめる）`,
      );
    const count = (h: House) => [...listed.keys()].filter((id) => pool.get(id)?.house === h).length;
    summary.push(
      `${site.name} 衆${count("衆議院")}・参${count("参議院")}（新たに載った ${added}・載らなくなった ${ended}）`,
    );

    const first = pageSources[0]?.s;
    if (!first) throw new Error(`一覧のページがない：${site.name}`);
    parties.push({
      id: site.id,
      slug: site.slug,
      name: site.name,
      shortName: site.shortName,
      colorToken: site.colorToken,
      officialUrl: { value: site.officialUrl, sourceId: first.id },
      // 代表者は、別に取り込む（まだ取り込んでいない）
      leader: { value: null, sourceId: first.id, note: "代表者は、まだ取り込んでいません" },
      memberListSourceIds: pageSources.map(({ s }) => s.id),
    });
  }

  // 終わった所属が、今回は作らなかった出典（一覧のページの分け方が変わったときなど）を指していれば、前回の出典を残す
  const prevSourceById = new Map(input.prev.sources.map((s) => [s.id, s]));
  for (const id of new Set(partyMemberships.map((pm) => pm.sourceId))) {
    if (sourceById.has(id)) continue;
    const kept = prevSourceById.get(id);
    if (kept) {
      sources.push(kept);
      sourceById.set(id, kept);
    } else problems.push(`政党の所属の記録の出典 ${id} がない`);
  }

  // 一覧を読まなくなった党の記録が残っていれば止める（記録をどうするかを先に決める）
  const partyIds = new Set(parties.map((p) => p.id));
  const orphan = [...new Set(input.prev.partyMemberships.map((pm) => pm.partyId))].filter(
    (id) => !partyIds.has(id),
  );
  if (orphan.length > 0)
    problems.push(
      `一覧を読む政党にない党の所属の記録がある（${orphan.join("、")}）。党を外すときは、記録をどうするかを先に決める`,
    );

  // どの政党の一覧にも載っていない、いまの議員（党の一覧が足りないことに気づくため、会派ごとに数える）
  const factionName = new Map(input.factions.map((f) => [f.id, f.name]));
  const unlisted = new Map<string, number>();
  for (const m of input.memberships) {
    if (m.to !== null || listedAnywhere.has(m.personId)) continue;
    const aff = m.affiliations.find((a) => a.value?.to === null)?.value;
    const key = `${HOUSE_OF[m.chamberId] ?? ""}・${aff ? (factionName.get(aff.factionId) ?? aff.factionId) : "会派なし"}`;
    unlisted.set(key, (unlisted.get(key) ?? 0) + 1);
  }
  const unlistedTotal = [...unlisted.values()].reduce((a, b) => a + b, 0);
  if (unlistedTotal > 0)
    summary.push(
      `どの政党の一覧にも載っていない議員 ${unlistedTotal}人（${[...unlisted]
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${k} ${n}`)
        .join("、")}）`,
    );

  return { parties, partyMemberships, sources, problems, notes, summary };
}
