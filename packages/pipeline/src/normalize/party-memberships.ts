/**
 * 政党の公式サイトの所属国会議員の一覧から、政党と政党への所属（決定事項33）を作る。
 *
 * - 一覧の人を、いまの議員（と、前回まで一覧に載っていた元議員）と、氏名で突き合わせる。院が分かれば、その院の議員の中から探す。
 * - 氏名が合わなければ、まず同じ氏名の元議員がいないかを見る（一覧に載っているが、いまは議員でない人。記録を作らず、
 *   取り込みの記録の行に出す）。いなければ読みで突き合わせる（通称・ひらがな交じりの表記があるため）。読みで決めるのは、
 *   かなの入った表記の漢字が、もう一方の表記に同じ順で含まれるときだけ（「森 ようすけ」と「森 洋介」など。読みが同じ別人や、
 *   前後の人とつながった表記に当てないため）。読みで決めた人は、人が確かめられるよう注意に出す
 * - 決められない人（当たる議員が2人以上・見つからない・一覧の2人が同じ議員に当たる）が1人でもいれば問題として返す
 *   （取り込みは、その党だけを前回のデータのままにする。決定事項70）
 * - 読めなかった党（unread）は、前回の政党・所属・役職・出典をそのまま入れ、listUnread の印を付ける
 * - 読めなかった党の人が、今回ほかの党の一覧に新しく載ったら、読めなかった党の所属をその日で終わらせる（決定事項83）。
 *   前回から両方の一覧に載っている人は、両方の党が載せているので、そのまま残す
 * - 始まりの日は入党した日ではなく、一覧で確かめた日（出典の取得日。中身が前回と同じ出典は前回の取得日のまま）。
 *   前回から載っている人は、前回の日のまま。載らなくなった人は、その日を終わりの日にする（離党した日ではない）。
 *   載らなくなった人は、氏名を注意に出す
 * - 党の代表者（党首）は、党のサイトの代表者のページから、肩書きと氏名をそのまま取る。代表者がその党の一覧に載っている
 *   いまの議員なら、党の役職（roles.json の kind: "party"）にもする（始まりの日は就任日ではなく、代表者のページで
 *   確かめた日。前回と同じ人・同じ肩書きなら前回の日のまま）。代表者が変わったら注意に出す
 */
import { createHash } from "node:crypto";
import { isPartyMovedNote, partyListedNote, partyListName, partyMovedNote } from "@gikai-lens/core";
import type {
  Faction,
  Membership,
  Party,
  PartyMembership,
  Person,
  Role,
  Source,
} from "@gikai-lens/schema";
import type { LeaderPage } from "../sources/party-leaders.ts";
import type { House, ListedMember, ListPage } from "../sources/party-lists.ts";
import type { PartySite } from "../sources/party-sites.ts";
import { comparableName, isKanaChar, toHiragana } from "../util/japanese-name.ts";
import { keepUnchangedSources } from "./kokkai-dataset.ts";
import { CHAMBER_IDS } from "./kokkai-districts.ts";

export interface FetchedListPage {
  page: ListPage;
  /** 一覧を読んだ原本（page.rawUrl）の保存先とハッシュ。運営者が見て登録したもの（決定事項44）は、原本がないので null */
  raw: { path: string; sha256: string } | null;
  /** 取得日（YYYY-MM-DD）。登録したものは、運営者が見た日 */
  retrievedOn: string;
}

/** 代表者を読んだページ */
export interface FetchedLeaderPage {
  page: LeaderPage;
  /** 出典の題名に使うページの名前（「党役員」など） */
  label: string;
  /** 代表者を読んだ原本（page.rawUrl）の保存先とハッシュ。運営者が見て登録したものは null */
  raw: { path: string; sha256: string } | null;
  /** 取得日（YYYY-MM-DD）。登録したものは、運営者が見た日 */
  retrievedOn: string;
}

type ListedSite = Pick<
  PartySite,
  "id" | "slug" | "name" | "shortName" | "colorToken" | "officialUrl" | "citeTop" | "byHand"
>;
/** 一覧と代表者のページを読めた党 */
export interface ReadPartyList {
  site: ListedSite;
  pages: FetchedListPage[];
  leader: FetchedLeaderPage;
}

export interface PartyListsInput {
  /** 書き出す順。unread は、読めなかったので前回のデータのままにする党（前回のデータに政党があること） */
  lists: (ReadPartyList | { site: ListedSite; unread: true })[];
  people: Person[];
  memberships: Membership[];
  factions: Faction[];
  /** 前回のデータ（roles は党の役職だけ） */
  prev: { parties: Party[]; partyMemberships: PartyMembership[]; sources: Source[]; roles: Role[] };
}

export interface PartyListsBuilt {
  parties: Party[];
  partyMemberships: PartyMembership[];
  /** 党の役職（代表者がいまの議員のとき。kind: "party"） */
  roles: Role[];
  sources: Source[];
  /** 止める問題（決められない人など）。あれば取り込みは前回のデータのまま進む */
  problems: string[];
  /** problems のうち、1つの党の一覧に由来するもの（その党だけを前回のままにすれば、ほかの党は進められる） */
  partyProblems: { partyId: string; text: string }[];
  /** 人が確かめてほしい注意（読みで突き合わせた人、載らなくなった人、1人も読めなくなった一覧、代表者の変化） */
  notes: string[];
  /** 党ごとの人数、一覧に残っている元議員など（取り込みの記録の行に出す） */
  summary: string[];
}

const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const kanaKey = (s: string) => toHiragana(s).replace(/[\s　・]/g, "");
/** 表記の漢字（字体をそろえたもの） */
const kanjiOf = (s: string) => [...comparableName(s)].filter((c) => /[\p{Script=Han}々]/u.test(c));
/** a の字が、b に同じ順で含まれるか */
const isSubsequence = (a: string[], b: string[]) => {
  let i = 0;
  for (const c of b) if (c === a[i]) i++;
  return i === a.length;
};
const hasKana = (s: string) => [...s].some(isKanaChar);
/**
 * 読みで突き合わせてよい表記の組か：かなの入った表記（ひらがな交じりの通称など）の漢字が、もう一方の表記に同じ順で
 * 含まれる（「森 ようすけ」と「森 洋介」、「わかさ 清史」と「若狹 清史」。かなだけの表記なら、漢字の条件はない）。
 * 漢字だけの表記どうしは、字が違えば当てない（読みが同じ別人や、前後の人とつながった表記に当てないため）
 */
const kanjiCompatible = (a: string, b: string) =>
  (hasKana(a) && isSubsequence(kanjiOf(a), kanjiOf(b))) ||
  (hasKana(b) && isSubsequence(kanjiOf(b), kanjiOf(a)));
const HOUSE_OF: Record<string, House> = {
  [CHAMBER_IDS.shugiin]: "衆議院",
  [CHAMBER_IDS.sangiin]: "参議院",
};
const SLUG_OF_HOUSE: Record<House, string> = { 衆議院: "shugiin", 参議院: "sangiin" };

/** 一覧の1ページの出典の ID（衆参で別のページなら院ごと） */
export const partyListSourceId = (slug: string, house: House | null) =>
  house === null ? `src-party-${slug}` : `src-party-${slug}-${SLUG_OF_HOUSE[house]}`;
/** 代表者のページの出典の ID */
export const partyLeaderSourceId = (slug: string) => `src-party-${slug}-leader`;
/** 党の役職（代表者）の ID */
export const partyLeaderRoleId = (slug: string, personId: string) =>
  `role-party-${slug}-${personId}`;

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
  const partyProblems: PartyListsBuilt["partyProblems"] = [];
  const partyProblem = (partyId: string, text: string) => {
    problems.push(text);
    partyProblems.push({ partyId, text });
  };
  const readLists = input.lists.filter((l): l is ReadPartyList => !("unread" in l));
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
    partyId: string,
  ): { c: Candidate; byKana: boolean } | null | undefined => {
    const house = e.house ?? pageHouse;
    const inHouse = candidates.filter((c) => house === null || c.house === house);
    const names = new Set([e.name, ...e.altNames].map(comparableName));
    const who = `${where}「${e.name}${e.kana ? `（${e.kana}）` : ""}」`;
    const byName = inHouse.filter((c) => names.has(c.nameKey));
    if (byName.length === 1) return { c: byName[0] as Candidate, byKana: false };
    if (byName.length > 1) {
      partyProblem(partyId, `${who}に当たる議員が${byName.length}人いて決められない`);
      return undefined;
    }
    // 氏名がそのまま合う元議員がいれば、読みで別のいまの議員に当てない
    const formers = input.people.filter(
      (p) => !pool.has(p.id) && names.has(comparableName(p.name.value ?? "")),
    );
    if (formers.length > 0) {
      summary.push(
        `${who}は、一覧に載っているが、いまは${house ?? "国会"}議員でないので記録しない`,
      );
      return null;
    }
    const key = kanaKey(e.kana ?? "");
    if (key !== "") {
      const byKana = inHouse.filter(
        (c) =>
          c.kanaKey === key &&
          [e.name, ...e.altNames].some((n) => kanjiCompatible(n, c.person.name.value ?? "")),
      );
      if (byKana.length === 1) return { c: byKana[0] as Candidate, byKana: true };
      if (byKana.length > 1) {
        partyProblem(partyId, `${who}に読みが同じ議員が${byKana.length}人いて決められない`);
        return undefined;
      }
    }
    partyProblem(partyId, `${who}が${house ?? "衆議院・参議院"}の議員の中に見つからない`);
    return undefined;
  };

  // 出典（一覧のページごとと、代表者のページ）。中身が前回と同じなら前回の取得日のまま。所属・役職の日付にもこの取得日を使う
  const sources = keepUnchangedSources(
    readLists.flatMap(({ site, pages, leader }) => [
      ...pages.map(
        (p): Source => ({
          id: partyListSourceId(site.slug, p.page.house),
          url: site.citeTop?.url ?? p.page.url,
          title: `${partyListName(site.name)}${p.page.house ? `（${p.page.house}）` : ""}${
            site.citeTop ? `（「${site.citeTop.listPage}」のページ。リンクはトップページ）` : ""
          }${site.byHand ? "（運営者が見て登録）" : ""}`,
          publisher: site.name,
          retrievedAt: p.retrievedOn,
          ...(p.raw ? { raw: { ...p.raw, contentSha256: digest(p.page.members) } } : {}),
          licenseId: "party-site",
        }),
      ),
      {
        id: partyLeaderSourceId(site.slug),
        url: site.citeTop?.url ?? leader.page.url,
        title: `${site.name}の${leader.label}（代表者${site.citeTop ? "。リンクはトップページ" : ""}${
          site.byHand ? "。運営者が見て登録" : ""
        }）`,
        publisher: site.name,
        retrievedAt: leader.retrievedOn,
        // 中身は、読んだ肩書きと氏名（ページのほかの部分が変わっても、取得日を進めない）
        ...(leader.raw
          ? {
              raw: {
                ...leader.raw,
                contentSha256: digest({ title: leader.page.title, name: leader.page.name }),
              },
            }
          : {}),
        licenseId: "party-site",
      },
    ]),
    input.prev.sources,
  );
  const sourceById = new Map(sources.map((s) => [s.id, s]));

  const parties: Party[] = [];
  const partyMemberships: PartyMembership[] = [];
  const roles: Role[] = [];
  const listedAnywhere = new Set<string>();
  const prevPartyById = new Map(input.prev.parties.map((p) => [p.id, p]));
  const prevRoleById = new Map(input.prev.roles.map((r) => [r.id, r]));
  const prevSourceById = new Map(input.prev.sources.map((s) => [s.id, s]));
  for (const list of input.lists) {
    const { site } = list;
    if ("unread" in list) {
      const kept = prevPartyById.get(site.id);
      if (!kept) throw new Error(`前回のデータがないので、前回のままにできない：${site.name}`);
      const records = input.prev.partyMemberships.filter((pm) => pm.partyId === site.id);
      const open = records.filter((pm) => pm.to === null).map((pm) => pm.personId);
      parties.push({ ...kept, listUnread: true });
      partyMemberships.push(...records);
      for (const id of open) listedAnywhere.add(id);
      // 議員でなくなった人の党の役職は残さない
      const keptRoles = input.prev.roles.filter(
        (r) => r.orgId === site.id && pool.get(r.personId)?.former === false,
      );
      roles.push(...keptRoles);
      for (const id of new Set([
        kept.officialUrl.sourceId,
        kept.leader.sourceId,
        ...kept.memberListSourceIds,
        ...keptRoles.map((r) => r.sourceId),
      ])) {
        const s = prevSourceById.get(id);
        if (!s) problems.push(`${site.name}の前回の出典 ${id} がない`);
        else if (!sourceById.has(id)) {
          sources.push(s);
          sourceById.set(id, s);
        }
      }
      summary.push(`${site.name} 読めなかったので、前回のデータのまま（所属 ${open.length}人）`);
      continue;
    }
    const { pages, leader } = list;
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
    /** 当てた人 → 一覧の表記（一覧の2人が同じ議員に当たったことに気づくため） */
    const listedAs = new Map<string, string>();
    /** 一覧の表記（比べる形）→ 当てたいまの議員（代表者が一覧のだれかを決めるため） */
    const servingByListedName = new Map<string, Set<string>>();
    for (const { p, s } of pageSources)
      for (const e of p.page.members) {
        const r = match(e, p.page.house, listName, site.id);
        if (!r) continue;
        const id = r.c.person.id;
        const before = listedAs.get(id);
        if (before !== undefined) {
          // 同じ表記が2回載っているだけなら1人とみる。表記が違う2人が同じ議員に当たれば決められない
          if (comparableName(before) !== comparableName(e.name))
            partyProblem(
              site.id,
              `${listName}の「${before}」と「${e.name}」が、同じ議員（${r.c.person.name.value}）に当たって決められない`,
            );
          continue;
        }
        listedAs.set(id, e.name);
        listed.set(id, s);
        if (r.byKana) byKana.set(id, e.name);
        if (!r.c.former)
          for (const n of [e.name, ...e.altNames]) {
            const key = comparableName(n);
            servingByListedName.set(key, new Set([...(servingByListedName.get(key) ?? []), id]));
          }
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
    const endedNames: string[] = [];
    /** 前回まで載っていた人がいたのに、今回1人も読めなかったページ */
    const emptied = new Set<string>();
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
        endedNames.push(peopleById.get(pm.personId)?.name.value ?? pm.personId);
        if (pageSources.find(({ s }) => s.id === end.id)?.p.page.members.length === 0)
          emptied.add(end.title);
      }
    }
    let added = 0;
    for (const [personId, s] of listed) {
      if (stillOpen.has(personId)) continue;
      // この党を読めないあいだに、ほかの党の一覧に載ったので終わらせた人（決定事項83）が、終わらせた日より前から変わって
      // いない一覧に載っていれば、ずっと載っていたとみて、終わらせた記録を元に戻す（同じ日に始まる記録を重ねない）
      const closed = partyMemberships.findIndex(
        (pm) =>
          pm.partyId === site.id &&
          pm.personId === personId &&
          pm.to !== null &&
          pm.to >= s.retrievedAt &&
          isPartyMovedNote(pm.note),
      );
      const reopened = partyMemberships[closed];
      if (reopened) {
        partyMemberships[closed] = {
          ...reopened,
          to: null,
          sourceId: s.id,
          note: partyListedNote(listName, false),
        };
        notes.push(
          `${listName}がまた読めて、${peopleById.get(personId)?.name.value ?? personId}が前と変わらず載っていたので、終わらせていた所属を元に戻した`,
        );
        continue;
      }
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
    // 登録を直したのに見た日が前のままだと、終わりの日・始まりの日が前に見た日になってしまう（決定事項44）
    if (site.byHand && prevOfParty.some((pm) => pm.to === null)) {
      const beforeLeader = prevPartyById.get(site.id)?.leader.value;
      const leaderChanged =
        beforeLeader != null &&
        (beforeLeader.title !== leader.page.title || beforeLeader.name !== leader.page.name);
      const lastSeen = input.prev.sources.find(
        (x) => x.id === partyLeaderSourceId(site.slug),
      )?.retrievedAt;
      if (
        lastSeen !== undefined &&
        leader.retrievedOn <= lastSeen &&
        (ended > 0 || added > 0 || leaderChanged)
      )
        partyProblem(
          site.id,
          `${site.name}の登録の中身（か、議員との突き合わせの結果）が変わったのに、checkedAt が前の ${lastSeen} より後でない（${leader.retrievedOn}）。見直した日に直す`,
        );
    }
    if (ended > 0)
      notes.push(
        `${site.name}：前回まで一覧に載っていた ${ended}人（${endedNames.join("、")}）が載っていない（離党・党名の変更か、一覧の作りが変わって読めていないかを確かめる）`,
      );
    for (const title of emptied)
      notes.push(
        `${title}から、今回は1人も読めなかった（前回までは載っている人がいた）。ページが一時的に「該当なし」になっていないかを確かめる`,
      );
    const count = (h: House) => [...listed.keys()].filter((id) => pool.get(id)?.house === h).length;
    summary.push(
      `${site.name} 衆${count("衆議院")}・参${count("参議院")}（新たに載った ${added}・載らなくなった ${ended}）`,
    );

    const first = pageSources[0]?.s;
    if (!first) throw new Error(`一覧のページがない：${site.name}`);
    const leaderSource = sourceById.get(partyLeaderSourceId(site.slug));
    if (!leaderSource) throw new Error(`代表者の出典がない：${site.name}`);
    // 氏名はページの表記のまま入れる（空白や字体だけが変わったときも、新しい表記にする）
    const before = prevPartyById.get(site.id)?.leader.value;
    const leaderValue = { title: leader.page.title, name: leader.page.name };
    parties.push({
      id: site.id,
      slug: site.slug,
      name: site.name,
      shortName: site.shortName,
      colorToken: site.colorToken,
      officialUrl: { value: site.officialUrl, sourceId: first.id },
      leader: { value: leaderValue, sourceId: leaderSource.id },
      memberListSourceIds: pageSources.map(({ s }) => s.id),
      ...(site.byHand ? { listByHand: true as const } : {}),
    });
    // 代表者がその党の一覧に載っているいまの議員なら、党の役職にする。決め方は、まず一覧の表記か議員の氏名
    // （衆議院・参議院の表記）がそのまま合う人。いなければ、読みが同じで、かなの入った表記の漢字がもう一方に含まれる人
    // （読みで決めたら注意に出す）。2人以上が当たれば読みで絞り、それでも決まらなければ役職を作らずに注意に出す
    const leaderKey = comparableName(leader.page.name);
    const leaderKana = leader.page.kana === null ? "" : kanaKey(leader.page.kana);
    const servingListed = [...listed.keys()].filter((id) => pool.get(id)?.former === false);
    const exact = servingListed.filter(
      (id) =>
        servingByListedName.get(leaderKey)?.has(id) === true || pool.get(id)?.nameKey === leaderKey,
    );
    const leaderByKana = exact.length === 0;
    let found = leaderByKana
      ? servingListed.filter((id) => {
          const c = pool.get(id) as Candidate;
          return (
            leaderKana !== "" &&
            c.kanaKey === leaderKana &&
            kanjiCompatible(leader.page.name, c.person.name.value ?? "")
          );
        })
      : exact;
    if (found.length > 1 && leaderKana !== "")
      found = found.filter((id) => pool.get(id)?.kanaKey === leaderKana);
    const leaderPerson = found.length === 1 ? found[0] : undefined;
    if (leaderPerson) {
      const id = partyLeaderRoleId(site.slug, leaderPerson);
      const prevRole = prevRoleById.get(id);
      const same =
        prevRole !== undefined && prevRole.to === null && prevRole.title === leaderValue.title;
      // 始まりの日は、代表者のページと、その人がこの党の一覧に載っていると確かめた日の、遅いほう
      // （国会議員でない代表者が、あとで議員になったときに、議員になる前の日にしない）
      const listedFrom =
        partyMemberships.find(
          (pm) => pm.personId === leaderPerson && pm.partyId === site.id && pm.to === null,
        )?.from ?? leaderSource.retrievedAt;
      roles.push({
        id,
        personId: leaderPerson,
        kind: "party",
        title: leaderValue.title,
        orgId: site.id,
        from:
          same && prevRole
            ? prevRole.from
            : ([leaderSource.retrievedAt, listedFrom].sort().at(-1) ?? leaderSource.retrievedAt),
        to: null,
        sourceId: leaderSource.id,
        note:
          same && prevRole?.note
            ? prevRole.note
            : `就任日ではなく、${leaderSource.title}で確かめた日`,
      });
      summary.push(
        `${site.name} 代表者：${leaderValue.title} ${leaderValue.name}（一覧に載っている議員）`,
      );
      if (leaderByKana && !same)
        notes.push(
          `${site.name}の代表者「${leaderValue.name}」は、氏名の表記が違うので読みで一覧の議員（${peopleById.get(leaderPerson)?.name.value}、${leaderPerson}）に決めた`,
        );
    } else if (found.length > 1) {
      notes.push(
        `${site.name}の代表者「${leaderValue.name}」に当たる議員が${listName}に${found.length}人（${found.join("、")}）いて決められないので、党の役職は作らなかった。確かめる`,
      );
      summary.push(
        `${site.name} 代表者：${leaderValue.title} ${leaderValue.name}（一覧の議員を1人に決められないので、党の役職は作らない）`,
      );
    } else {
      // 一覧に載っていないが、氏名が同じいまの議員がいれば、人が確かめる（一覧に載っていない議員が代表のときなど）
      const sameName = candidates.filter((c) => !c.former && c.nameKey === leaderKey);
      if (sameName.length > 0)
        notes.push(
          `${site.name}の代表者「${leaderValue.name}」は、${listName}に載っていないが、氏名が同じ議員（${sameName.map((c) => c.person.id).join("、")}）がいる。党の役職は作らなかったので確かめる`,
        );
      summary.push(
        `${site.name} 代表者：${leaderValue.title} ${leaderValue.name}（一覧に載っている議員ではないので、党の役職は作らない）`,
      );
    }
    // 代表者が変わったら注意に出す（肩書きか氏名が違う、または党の役職の人が違う。空白や字体だけの違いは出さない）
    const prevLeaderRole = input.prev.roles.find((r) => r.orgId === site.id && r.to === null);
    const changed =
      before !== null &&
      before !== undefined &&
      (before.title !== leaderValue.title ||
        comparableName(before.name) !== comparableName(leaderValue.name) ||
        (prevLeaderRole !== undefined &&
          leaderPerson !== undefined &&
          prevLeaderRole.personId !== leaderPerson));
    if (changed && before)
      notes.push(
        `${site.name}の代表者が変わった（${before.title} ${before.name} → ${leaderValue.title} ${leaderValue.name}）。党のサイトの代表者のページを確かめる`,
      );
  }

  // 一覧を読めなかった党の人が、今回ほかの党の一覧に新しく載ったら、読めなかった党の所属をその日で終わらせる（決定事項83）。
  // 残したままだと、党を移った人が2つの党に出続けるため。次のときは、移ったとはいえないので終わらせない（両方に載るように
  // なった人として、下の注意に出る）：
  // - 前回から両方に載っている人（両方の党が載せている）
  // - 前回、その2つの党の両方に載っている議員がほかにいる（両方に載ることがある党の組）
  // - 移った先が、運営者が見て登録する党（決定事項44。見た日が、読めない党の一覧をまだ読めていた日より前のことがある）
  // - 読めない党の一覧を確かめた日のほうが後
  const openBefore = new Set(openPrev.map((pm) => `${pm.partyId} ${pm.personId}`));
  const unreadIds = new Set(input.lists.filter((l) => "unread" in l).map((l) => l.site.id));
  const byHandIds = new Set(input.lists.filter((l) => l.site.byHand).map((l) => l.site.id));
  const partyName = new Map(parties.map((p) => [p.id, p.name]));
  const newlyListed = partyMemberships.filter(
    (pm) =>
      pm.to === null &&
      !unreadIds.has(pm.partyId) &&
      !byHandIds.has(pm.partyId) &&
      !openBefore.has(`${pm.partyId} ${pm.personId}`),
  );
  const sharesMembers = (a: string, b: string) =>
    openPrev.some((pm) => pm.partyId === a && openBefore.has(`${b} ${pm.personId}`));
  const lastReadOn = (partyId: string) =>
    (prevPartyById.get(partyId)?.memberListSourceIds ?? [])
      .map((id) => prevSourceById.get(id)?.retrievedAt ?? "")
      .sort()
      .at(-1) ?? "";
  for (const [i, pm] of partyMemberships.entries()) {
    if (pm.to !== null || !unreadIds.has(pm.partyId)) continue;
    const joinedTo = newlyListed
      .filter(
        (x) =>
          x.personId === pm.personId &&
          !sharesMembers(pm.partyId, x.partyId) &&
          x.from >= lastReadOn(pm.partyId),
      )
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
    const to = joinedTo[0];
    if (!to) continue;
    const [left, joined] = [partyName.get(pm.partyId) ?? "", partyName.get(to.partyId) ?? ""];
    partyMemberships[i] = {
      ...pm,
      to: [pm.from, to.from].sort().at(-1) ?? pm.from,
      sourceId: to.sourceId,
      note: partyMovedNote(partyListName(left), partyListName(joined)),
    };
    // 代表者だった人でも、一覧に載っていない人と同じく、党の役職は残さない
    const role = roles.findIndex((r) => r.orgId === pm.partyId && r.personId === pm.personId);
    if (role >= 0) roles.splice(role, 1);
    notes.push(
      `${left}の一覧は今回読めなかったが、前回まで載っていた${peopleById.get(pm.personId)?.name.value ?? pm.personId}が${joinedTo.map((x) => partyName.get(x.partyId)).join("と")}の一覧に新しく載ったので、${left}の所属を終わらせた。${left}のページを見て確かめる`,
    );
  }

  // 終わった所属が、今回は作らなかった出典（一覧のページの分け方が変わったときなど）を指していれば、前回の出典を残す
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

  // 運営者が見て登録した一覧（決定事項44）と、読めずに前回のままにした一覧（決定事項70）は、いまのページを確かめていないので、
  // 古くなったおそれのある人を注意に出す
  const nameOf = (personId: string) => peopleById.get(personId)?.name.value ?? personId;
  const openOf = (partyId: string) =>
    new Set(
      partyMemberships
        .filter((pm) => pm.partyId === partyId && pm.to === null)
        .map((pm) => pm.personId),
    );
  for (const list of input.lists) {
    const { site } = list;
    const unread = "unread" in list;
    if (!unread && !site.byHand) continue;
    const checkedOn =
      (unread
        ? (prevPartyById.get(site.id)?.memberListSourceIds ?? []).map(
            (id) => prevSourceById.get(id)?.retrievedAt ?? "",
          )
        : list.pages.map((p) => p.retrievedOn)
      ).sort()[0] ?? "";
    const listLabel = `${site.name}の一覧（${
      site.byHand
        ? `${checkedOn} に運営者が見て登録`
        : `今回は読めず、前回のまま。取得日 ${checkedOn}`
    }）`;
    const todo = site.byHand
      ? `${site.name}の一覧を見直す`
      : `${site.name}のページを見て、いまの所属を確かめる`;
    const own = openOf(site.id);
    // 前回も両方に載っていた人は出さない（両方の党が載せているだけのことがあり、見直しても変わらないため）
    const both = parties
      .filter((p) => p.id !== site.id)
      .flatMap((p) =>
        [...openOf(p.id)]
          .filter(
            (id) =>
              own.has(id) &&
              !(openBefore.has(`${site.id} ${id}`) && openBefore.has(`${p.id} ${id}`)),
          )
          .map((id) => `${nameOf(id)}（${p.name}）`),
      );
    if (both.length > 0)
      notes.push(
        `${listLabel}と、ほかの党の一覧の両方に載るようになった議員がいる：${both.join("、")}。${todo}`,
      );
    // 議員でなくなったあとに見直しても、党の一覧に残っていることがある。見直したあとは出さない
    const lastDayOf = (id: string) =>
      input.memberships
        .filter((m) => m.personId === id)
        .map((m) => m.to ?? "")
        .sort()
        .at(-1) ?? "";
    const gone = [...own].filter(
      (id) => pool.get(id)?.former === true && checkedOn <= lastDayOf(id),
    );
    if (gone.length > 0)
      notes.push(
        `${listLabel}に、いまは議員でない人がいる：${gone.map(nameOf).join("、")}。${todo}`,
      );
    // どの一覧にも載っていない議員のうち、会派の名前が党名と同じ人と、登録のあとで議員になった人
    const missing = input.memberships
      .filter((m) => m.to === null && !listedAnywhere.has(m.personId))
      .flatMap((m) => {
        const aff = m.affiliations.find((a) => a.value?.to === null)?.value;
        if (aff && factionName.get(aff.factionId) === site.name)
          return [`${nameOf(m.personId)}（会派が${site.name}）`];
        return m.from > checkedOn
          ? [`${nameOf(m.personId)}（${site.byHand ? "登録" : "取得"}のあとで議員になった）`]
          : [];
      });
    if (missing.length > 0)
      notes.push(
        `${listLabel}に、その後に載ったかもしれない議員がいる：${missing.join("、")}。${todo}`,
      );
  }

  return { parties, partyMemberships, roles, sources, problems, partyProblems, notes, summary };
}
