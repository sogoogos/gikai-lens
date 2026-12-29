/**
 * 衆議院のウェブサイト（議員一覧・会派別の議員数・議員プロフィール）から、
 * 人（Person）・衆議院での在職（Membership）・会派（Faction）と、その出典を組み立てる。
 *
 * - 人の ID は前回のデータと「ふりがな＋生年月」で突き合わせて引き継ぐ。新しい人には次の連番を付ける
 * - 衆議院のサイトに載っていない項目（政党・性別・世襲・元官僚・経歴）は「データなし」
 * - 前回いた議員が一覧から外れたら、在職を終わらせて departed で返す（former-members.ts。決定事項35）
 * - 会派がなくなった、などの変化は、自動では扱わずに止める（人が確かめる）
 */
import { createHash } from "node:crypto";
import { personSlug } from "@gikai-lens/core";
import type {
  ColorToken,
  District,
  Election,
  Faction,
  Membership,
  Person,
  Role,
  Source,
} from "@gikai-lens/schema";
import { unregisteredHereditary } from "../curated/hereditary.ts";
import { PREFECTURES } from "../sources/koshoku/tables.ts";
import type {
  FactionCountsPage,
  ListedMember,
  MemberListPage,
  ProfileFacts,
} from "../sources/shugiin.ts";
import { kanjiNumber, SHUGIIN_SITE } from "../sources/shugiin.ts";
import { dayBefore } from "../util/date.ts";
import {
  closeDeparted,
  endMembership,
  firstConfirmed,
  frozenSourceId,
  listConfirmedOn,
  membershipId,
} from "./former-members.ts";
import { CHAMBER_IDS } from "./kokkai-districts.ts";

/** 取得して読んだページ */
export interface Fetched<T> {
  url: string;
  parsed: T;
  raw: { path: string; sha256: string };
  /** 取得日（YYYY-MM-DD） */
  retrievedOn: string;
  /**
   * 今回は取得せず、前回のデータから作った（議員プロフィールは議員ごとに週1回だけ取得する）。
   * このときは一覧との突き合わせを省く
   */
  fromPrevious?: boolean;
}

export interface ShugiinMembersInput {
  /** 議員一覧（50音順）。あ行から順に */
  lists: Fetched<MemberListPage>[];
  factionCounts: Fetched<FactionCountsPage>;
  /** 議員プロフィール（キーはプロフィールの URL） */
  profiles: Map<string, Fetched<ProfileFacts>>;
  /** 衆議院の選挙区 */
  districts: District[];
  /** 衆議院の選挙（総選挙） */
  elections: Election[];
  /** 前回のデータ */
  prev: {
    /** 発番済みの人の ID の最大の番号（manifest。前回のデータがなければ 0） */
    lastPersonNumber: number;
    people: Person[];
    memberships: Membership[];
    factions: Faction[];
    /** 前回の役職（議長・副議長の始まりの日を引き継ぐため） */
    roles?: Role[];
    /** 前回の出典（一覧から外れた議員が載っていた一覧の取得日を知るため） */
    sources?: Source[];
  };
  /** 会派名 → URL 用の名前 */
  factionSlugs: Record<string, string>;
  /**
   * 衆議院の解散の日と、その出典（院の記録の dissolution。決定事項47）。解散のあとの総選挙が elections にあり、
   * 一覧がその日以後のものなら、総選挙のあとの議員に切り替える（switchElectionOf）
   */
  dissolution?: { date: string; sourceId: string; locator?: string | undefined } | null;
  /**
   * 前回のデータの人すべて（参議院議員・元議員を含む）。一覧だけで作るとき、参議院から移った人をつなぐのと、
   * 同じふりがなの人を知らせるのに使う
   */
  noticePeople?: Person[];
}

/** 一覧だけで載せた議員の、当選の方法が推定であることの書き方（注記の中。個別のページができた晩に、これで見分ける） */
const GUESSED = "とみられる";

/** 切り替える晩に、当選回数が合わず別の人にしてよい人数（超えたら切り替えない。2026-12-22 決定） */
export const MAX_MISMATCHED_AT_SWITCH = 5;

export interface ShugiinMembers {
  people: Person[];
  memberships: Membership[];
  /** 前回いて、今回の一覧にいない議員の、終わらせた在職 */
  departed: Membership[];
  factions: Faction[];
  /** 院の役職（議長・副議長。議員プロフィールの見出しの肩書から） */
  roles: Role[];
  sources: Source[];
  /** 発番済みの人の ID の最大の番号（今回付けた ID を含む） */
  lastPersonNumber: number;
  /** 総選挙のあとの議員に切り替えた晩は、その総選挙。ほかの晩は null */
  switchedTo: Election | null;
  /** 切り替えた晩に、解散の日で終えた、解散したときの在職（元議員の手順に渡す） */
  endedAtDissolution: Membership[];
  /** 夜間の Pull Request の本文に出す知らせ */
  notes: string[];
  /** これがあれば書き出さない */
  problems: string[];
}

/**
 * 総選挙のあとの議員に切り替える総選挙（決定事項47⑤）。解散していて、解散の日より後の総選挙が選挙のデータにあり、
 * 一覧の「現在」の日付がその総選挙の日以後で、前回のいまの議員がまだその総選挙のものでなければ、その総選挙。ほかは null
 */
export function switchElectionOf(
  dissolution: { date: string } | null | undefined,
  elections: readonly Election[],
  asOf: string,
  prevMemberships: readonly Membership[] = [],
): Election | null {
  if (!dissolution) return null;
  const after = elections
    .filter(
      (e) =>
        e.chamberId === CHAMBER_IDS.shugiin && e.kind === "general" && e.date > dissolution.date,
    )
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .at(-1);
  if (!after || asOf < after.date) return null;
  // 前回のいまの議員が、もうその総選挙のもの（切り替えたあと）なら、もう一度は切り替えない
  const switched = prevMemberships.some(
    (m) => m.chamberId === CHAMBER_IDS.shugiin && m.to === null && m.electionId === after.id,
  );
  return switched ? null : after;
}

const GYO = ["あ行", "か行", "さ行", "た行", "な行", "は行", "ま行", "や行", "ら行", "わ行"];
const PALETTE: ColorToken[] = [
  "c1",
  "c2",
  "c3",
  "c4",
  "c5",
  "c6",
  "c7",
  "c8",
  "c9",
  "c10",
  "c11",
  "c12",
  "c13",
];
/** 会派別の議員数の表で、会派に属さない議員の行 */
const INDEPENDENT = "無所属";
/** 議員一覧の会派の欄での無所属の書き方（会派別の議員数の表では略称が空） */
const INDEPENDENT_SHORT = "無";

/** 議員一覧・委員名簿の会派の欄（略称。無所属は「無」）が、その会派を指すか */
export function factionMatches(f: Pick<Faction, "name" | "shortName">, listed: string): boolean {
  return (
    f.shortName === listed ||
    f.name === listed ||
    (f.name === INDEPENDENT && listed === INDEPENDENT_SHORT)
  );
}

/** 比例代表のブロックの名前をそろえる（一覧は「東京」、プロフィールは「東京都」、選挙区のデータは「東京都ブロック」） */
const blockKey = (name: string) => name.replace(/ブロック$/, "").replace(/都$/, "");

export const SHUGIIN_SOURCE_IDS = {
  list: (page: number) => `src-shugiin-giin-list-${page}`,
  factionCounts: "src-shugiin-kaiha",
  profile: (personId: string) => `src-shugiin-profile-${personId}`,
};

const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

/**
 * 議員プロフィールのうち、データに使う部分（生年月日・当選した回・府省庁・議長などの肩書）のハッシュ。
 * 前回のデータから作った場合も同じ値になるので、取得し直さなかった日に出典の記録が変わらない
 * （前回のデータから作るのは肩書のない議員だけ。議長・副議長は毎回取得する）。
 * 肩書は、就任して付いたときや外れたときに出典を新しい記録にするために入れる（役職の始まりの日より前の
 * 取得日の記録が残らないように。#47）。肩書のない議員はキーを入れず、これまでのハッシュのままにする。
 * 当選した回の全部が分からないとき（取り込む前の記録から作ったとき）も、キーを入れない
 */
export const profileDigest = (f: ProfileFacts) =>
  digest({
    birth: acceptedBirth(f),
    lastTerm: f.electedTerms?.at(-1) ?? null,
    ministries: f.ministries,
    ...(f.headingTitle ? { headingTitle: f.headingTitle } : {}),
    ...(allTerms(f) ? { electedTerms: f.electedTerms } : {}),
  });

/** 当選した回がすべてそろっていれば、その一覧（前回のデータから作ったときは、最後の回だけのことがある） */
export const allTerms = (f: Pick<ProfileFacts, "electedTerms" | "timesElected">) =>
  f.electedTerms && f.electedTerms.length === f.timesElected ? f.electedTerms : null;

/**
 * 元官僚（決定事項23）：経歴に書かれた府省庁での勤務。書かれていなければ「非該当」。
 * 経歴の文章そのものがないページは、非該当とせず「データなし」にする（確かめられないため。#103）
 */
export function exBureaucratOf(
  ministries: readonly string[] | null,
  sourceId: string,
  page: string,
): Person["exBureaucrat"] {
  if (ministries === null) return { value: null, sourceId, note: `${page}に経歴の記載がない` };
  return {
    value: { isExBureaucrat: ministries.length > 0, organizations: [...ministries] },
    sourceId,
    ...(ministries.length === 0 ? { note: "経歴に、府省庁で職員として勤務した記載がない" } : {}),
  };
}

/**
 * プロフィールから載せる生年（月日）。「昭和三十五年…出身」のように「出身」と書かれた年も、
 * 経歴の冒頭の年は生年を書く慣例なので生年として載せ、その旨を注記する（docs/plan.md の決定事項20）
 */
export function acceptedBirth(f: ProfileFacts): string | null {
  return f.birth?.date ?? null;
}

/** 生年の注記 */
export function birthNote(f: ProfileFacts): string | undefined {
  if (f.birth === null) return "生年の記載がない";
  return f.birth.wording === "origin" ? "経歴の冒頭に「…出身」と書かれた年" : undefined;
}

/** プロフィールの「〇〇選出」が一覧の選挙区と同じか（「小選挙区（岡山県第一区）」「比例代表（北関東）」） */
export function sameDistrict(m: ListedMember, electedFrom: string): boolean {
  const d = m.district;
  if (d.kind === "pr-block") {
    const pr = /^比例代表（(.+)）$/.exec(electedFrom);
    return pr?.[1] !== undefined && blockKey(pr[1]) === blockKey(d.block);
  }
  const smd = /^小選挙区（(.+?)第([一二三四五六七八九十]+)区）$/.exec(electedFrom);
  if (!smd?.[1] || !smd[2]) return false;
  const pref = smd[1] === d.pref || smd[1].replace(/[都府県]$/, "") === d.pref;
  return pref && kanjiNumber(smd[2]) === d.number;
}

/** 一覧の「選挙区」欄に当たる選挙区の ID */
export function listedDistrictId(m: ListedMember, districts: District[]): string | null {
  const d = m.district;
  if (d.kind === "pr-block") {
    const found = districts.find(
      (x) => x.kind === "pr-block" && blockKey(x.name) === blockKey(d.block),
    );
    return found?.id ?? null;
  }
  const pref = PREFECTURES.find(
    (p) => p.name === d.pref || p.name.replace(/[都府県]$/, "") === d.pref,
  );
  const found = districts.find(
    (x) =>
      x.kind === "single-member" &&
      x.number === d.number &&
      pref !== undefined &&
      x.prefCodes.includes(pref.code),
  );
  return found?.id ?? null;
}

/** 部分日付どうしが矛盾しないか（同じか、片方がもう片方を詳しくしたものか。分からないときは矛盾しない） */
const compatibleDates = (a: string | null, b: string | null) =>
  a === null || b === null || a.startsWith(b) || b.startsWith(a);

/**
 * 前回の人と突き合わせる：ふりがなが同じで、生年（月日）が矛盾しない人（漢字の表記が変わっても同じ人として扱う）。
 * 候補が複数なら、生年（月日）が同じ人に絞る。それでも決まらなければ undefined と ambiguous
 */
export function matchPerson(
  people: Person[],
  kana: string,
  birth: string | null,
): { person?: Person; ambiguous: boolean } {
  const candidates = people.filter(
    (p) => p.nameKana.value === kana && compatibleDates(p.birthDate.value, birth),
  );
  if (candidates.length <= 1) return { person: candidates[0], ambiguous: false };
  const exact = candidates.filter((p) => p.birthDate.value === birth);
  return exact.length === 1 ? { person: exact[0], ambiguous: false } : { ambiguous: true };
}

export function buildShugiinMembers(input: ShugiinMembersInput): ShugiinMembers {
  const problems: string[] = [];
  const chamberId = CHAMBER_IDS.shugiin;
  const { lists, factionCounts: fc } = input;
  const asOfs = new Set([...lists.map((l) => l.parsed.asOf), fc.parsed.asOf]);
  if (asOfs.size !== 1)
    problems.push(
      `議員一覧と会派別の議員数の「現在」の日付がそろっていない（${[...asOfs].join("、")}）`,
    );
  const asOf = fc.parsed.asOf;
  const notes: string[] = [];
  /** 切り替える晩に、解散したときの議員とふりがなが同じで当選回数が合わず、別の人にした議員 */
  const mismatched: string[] = [];

  // ---- 総選挙のあとの切り替え（決定事項47⑤）----
  // 解散したときの在職は解散の日で終え、一覧の議員には新しい任期の在職を作る（同じ人も、在職は任期ごとに分ける）
  const dissolution = input.dissolution ?? null;
  const switchedTo = switchElectionOf(dissolution, input.elections, asOf, input.prev.memberships);
  const atDissolution = switchedTo
    ? input.prev.memberships.filter((x) => x.chamberId === chamberId && x.to === null)
    : [];

  // ---- 出典 ----
  const sources: Source[] = lists.map((l, i) => ({
    id: SHUGIIN_SOURCE_IDS.list(i + 1),
    url: l.url,
    title: `議員一覧（${GYO[i] ?? `${i + 1}`}）`,
    publisher: SHUGIIN_SITE.publisher,
    retrievedAt: l.retrievedOn,
    raw: { ...l.raw, contentSha256: digest(l.parsed) },
    licenseId: SHUGIIN_SITE.licenseId,
  }));
  sources.push({
    id: SHUGIIN_SOURCE_IDS.factionCounts,
    url: fc.url,
    title: "会派名及び会派別所属議員数",
    publisher: SHUGIIN_SITE.publisher,
    retrievedAt: fc.retrievedOn,
    raw: { ...fc.raw, contentSha256: digest(fc.parsed) },
    licenseId: SHUGIIN_SITE.licenseId,
  });

  // ---- 会派 ----
  const prevFactions = new Map(
    input.prev.factions
      .filter((f) => f.chamberId === chamberId && f.validTo === null)
      .map((f) => [f.id, f]),
  );
  const ordered = [...fc.parsed.factions].sort((a, b) => b.members - a.members);
  const used = new Set<ColorToken>();
  const factions: Faction[] = [];
  for (const row of ordered) {
    const slug = row.name === INDEPENDENT ? "independent" : input.factionSlugs[row.name];
    if (!slug) {
      problems.push(
        `会派「${row.name}」の URL 用の名前が決まっていない（SHUGIIN_FACTION_SLUGS に追加する）`,
      );
      continue;
    }
    const id = `${chamberId.replace(/^kokkai-/, "")}-${slug}`;
    const prev = prevFactions.get(id);
    const color: ColorToken =
      row.name === INDEPENDENT ? "neutral" : (prev?.colorToken ?? "neutral");
    if (color !== "neutral") used.add(color);
    factions.push({
      id,
      chamberId,
      slug,
      name: row.name,
      shortName: row.shortName || row.name,
      partyIds: [],
      colorToken: color,
      sourceId: SHUGIIN_SOURCE_IDS.factionCounts,
      womenCount: {
        value: row.women,
        sourceId: SHUGIIN_SOURCE_IDS.factionCounts,
        note: `${fc.parsed.asOf}現在`,
      },
      validFrom: prev?.validFrom ?? null,
      validTo: null,
    });
  }
  // 新しい会派には、議員の多い順に空いている色を割り当てる（前回からある会派の色は変えない）
  for (const f of factions) {
    if (f.colorToken !== "neutral" || f.name === INDEPENDENT || prevFactions.get(f.id)) continue;
    const free = PALETTE.find((c) => !used.has(c));
    if (free) {
      f.colorToken = free;
      used.add(free);
    }
  }
  // なくなった会派の記録（前からのものと、この晩に総選挙のあとの表から消えたもの）。解散したときの在職の会派として残す
  const closedFactions = input.prev.factions.filter(
    (f) =>
      f.chamberId === chamberId && f.validTo !== null && !factions.some((now) => now.id === f.id),
  );
  /** 前回の出典（なくなった会派の記録が使う） */
  const sourceBefore = new Map((input.prev.sources ?? []).map((s) => [s.id, s]));
  const keepSource = (id: string | undefined) => {
    const s = id === undefined ? undefined : sourceBefore.get(id);
    if (s && !sources.some((x) => x.id === s.id)) sources.push(s);
  };
  for (const f of closedFactions) {
    keepSource(f.sourceId);
    keepSource(f.womenCount?.sourceId);
  }
  for (const p of prevFactions.values()) {
    if (factions.some((f) => f.id === p.id)) continue;
    // 総選挙のあとに会派の顔ぶれが変わるのはふつうなので、切り替える晩は止めずに、解散の日までの会派として残す。
    // 会派別の議員数の表は中身が入れ替わるので、出典は載っていたときの版にする
    if (switchedTo && dissolution) {
      const freeze = (id: string) => {
        const s = sourceBefore.get(id);
        if (!s) return id;
        const frozen = { ...s, id: frozenSourceId(s) };
        if (!sources.some((x) => x.id === frozen.id)) sources.push(frozen);
        return frozen.id;
      };
      closedFactions.push({
        ...p,
        ...(p.sourceId ? { sourceId: freeze(p.sourceId) } : {}),
        ...(p.womenCount
          ? { womenCount: { ...p.womenCount, sourceId: freeze(p.womenCount.sourceId) } }
          : {}),
        validTo: dissolution.date,
      });
      notes.push(
        `解散したときの会派「${p.name}」（${p.id}）は、総選挙のあとの会派別の議員数の表にないので、解散の日（${dissolution.date}）までの会派として残した。名前が変わっただけの会派でも、別の会派になる`,
      );
    } else
      problems.push(
        `前回あった会派「${p.name}」が会派別の議員数の表にない（解散・改称など。人が確かめる）`,
      );
  }
  const factionByShort = new Map<string, Faction>();
  for (const f of factions) {
    factionByShort.set(f.shortName, f);
    factionByShort.set(f.name, f);
    if (f.name === INDEPENDENT) factionByShort.set(INDEPENDENT_SHORT, f);
  }

  /**
   * その議員の前の会派の名前か（決定事項56。参議院と同じ扱い）。いまの在職のあいだに所属した会派で、
   * いまもあるものだけ。総選挙のあとに切り替える晩は認めない
   */
  const isPastFaction = (personId: string, written: string): boolean =>
    !switchedTo &&
    factions.some((f) => f.name === written) &&
    (
      input.prev.memberships.find(
        (x) => x.personId === personId && x.chamberId === chamberId && x.to === null,
      )?.affiliations ?? []
    ).some((a) => input.prev.factions.find((f) => f.id === a.value?.factionId)?.name === written);
  /** 議員プロフィールの会派の欄が前の会派のままの議員（所属は議員一覧のほうを使う） */
  const lateProfiles: string[] = [];

  // ---- 一覧の人数 ----
  const listed = lists.flatMap((l, i) => l.parsed.members.map((m) => ({ m, page: i + 1 })));
  if (listed.length + fc.parsed.vacancies !== fc.parsed.total)
    problems.push(
      `議員一覧の人数 ${listed.length} と欠員 ${fc.parsed.vacancies} の合計が定数 ${fc.parsed.total} と合わない`,
    );

  // ---- 選挙区・選挙 ----
  const districtId = (m: ListedMember) => listedDistrictId(m, input.districts);
  const electionByTerm = new Map(
    input.elections
      .filter((e) => e.chamberId === chamberId && e.kind === "general")
      .map((e) => [e.slug, e]),
  );

  // ---- 人の ID の引き継ぎ ----
  // 次の ID は、発番済みの最大の番号の次から（データから消えた人の ID を使い回さない）
  let lastPersonNumber = Math.max(
    input.prev.lastPersonNumber,
    ...input.prev.people.map((p) => Number(p.id.slice(1))),
  );
  const matchedIds = new Set<string>();

  const people: Person[] = [];
  const memberships: Membership[] = [];
  const roles: Role[] = [];
  // 切り替える晩は、解散したときの議長・副議長の始まりの日を引き継がない（任期が分かれるため）
  const prevRoles = new Map(switchedTo ? [] : (input.prev.roles ?? []).map((r) => [r.id, r]));
  const memberCountByFaction = new Map<string, number>();

  const prevSources = new Map((input.prev.sources ?? []).map((s) => [s.id, s]));
  const prevPeopleById = new Map(input.prev.people.map((p) => [p.id, p]));
  /** 前の記録から引き継ぐ値（生年・性別・元官僚）の出典（議員プロフィールなど）を、前回の出典から入れる */
  const carrySources = (p: Person) => {
    for (const v of [p.birthDate, p.gender, p.exBureaucrat]) {
      const src = prevSources.get(v.sourceId);
      if (src && !sources.some((x) => x.id === src.id)) sources.push(src);
    }
  };
  /** その人の、その院での最後の在職 */
  const lastMembershipIn = (personId: string, chamber: string) =>
    input.prev.memberships
      .filter((x) => x.personId === personId && x.chamberId === chamber)
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
      .at(-1);
  /** 一覧の会派と選挙区（会派ごとの人数も数える） */
  const factionAndDistrict = (m: ListedMember, where: string) => {
    const faction = factionByShort.get(m.factionShort);
    if (!faction) problems.push(`会派「${m.factionShort}」が会派別の議員数の表にない：${where}`);
    else memberCountByFaction.set(faction.id, (memberCountByFaction.get(faction.id) ?? 0) + 1);
    const did = districtId(m);
    if (!did) problems.push(`選挙区が見つからない：${where}`);
    return { faction, did };
  };
  const timesOf = (m: ListedMember, listSourceId: string): Membership["timesElected"] => ({
    value: m.timesElected,
    sourceId: listSourceId,
    ...(m.councillorTimesElected
      ? { note: `ほかに参議院議員として${m.councillorTimesElected}回当選` }
      : {}),
  });
  const newAffiliation = (
    faction: Faction,
    listSourceId: string,
    seen: { date: string; label: string },
  ): Membership["affiliations"][number] => ({
    value: { factionId: faction.id, from: seen.date, to: null },
    sourceId: listSourceId,
    note: `会派に入った日ではなく、衆議院の議員一覧（${seen.label}）で確かめた日`,
  });

  /** 会派の所属を続ける。会派が変わっていれば、前の所属を「この一覧の前日」で閉じる（実際に変わった日は一覧からは分からない） */
  const nextAffiliations = (
    prev: readonly Membership["affiliations"][number][],
    faction: Faction | undefined,
    listSourceId: string,
    seen: { date: string; label: string },
  ): Membership["affiliations"] => {
    const affiliations = [...prev];
    const lastEntry = affiliations.at(-1);
    const last = lastEntry?.value;
    if (faction && last?.factionId !== faction.id) {
      if (lastEntry && last) {
        affiliations[affiliations.length - 1] = {
          ...lastEntry,
          value: { ...last, to: dayBefore(seen.date) },
          note: `${lastEntry.note ? `${lastEntry.note}。` : ""}終わりの日は、会派を離れた日ではなく、衆議院の議員一覧（${seen.label}）で変わっていたことを確かめた日の前日`,
        };
      }
      affiliations.push(newAffiliation(faction, listSourceId, seen));
    }
    return affiliations;
  };

  /** いまの衆議院議員ではない人の、衆議院での最後の在職 */
  const formerTerms = () =>
    input.prev.people.flatMap((p) => {
      const ms = lastMembershipIn(p.id, chamberId);
      return ms && ms.to !== null ? [ms] : [];
    });
  /**
   * 任期の途中に、リンクのない行で新しく載った議員の当選の方法（2026-12-22 決定）。任期の途中に議員になる道は、
   * 比例代表なら繰上当選、小選挙区なら補欠選挙とみて、推定であることを注記する。個別のページができた晩に確かめて書き直す
   */
  const midTermVia = (
    m: ListedMember,
    election: Election,
    listSourceId: string,
    seen: { label: string },
  ): Membership["electedVia"] => {
    const pr = m.district.kind === "pr-block";
    return {
      value: pr ? "pr-replacement" : "district",
      sourceId: listSourceId,
      note: `${pr ? "繰上当選" : "補欠選挙で当選"}${GUESSED}（${election.name}の後の任期の途中に、${pr ? "比例代表" : "小選挙区"}の議員として議員一覧に載ったため。議員個人のページができしだい確かめる）。在職の始まりの日は、議員になった日ではなく、衆議院の議員一覧（${seen.label}）で確かめた日`,
    };
  };

  /**
   * 一覧の行にリンクがない議員（総選挙のあと、個別のページができるまで）を、一覧だけで作る（決定事項47④）。
   * 生年が分からないので、解散したときの議員と同じ人かは、ふりがなが同じで、当選回数が前の回数＋1かで決める。
   * 同じ人なら生年・元官僚などを前の記録（前の議員プロフィールの出典ごと）から引き継ぎ、新しい人は「準備中」にする
   * （個別のページができた晩に埋める）。当選した回は書かない（準備中）。
   * midTerm は、切り替えたあと、個別のページができるまでに入った議員（繰上当選・補欠選挙）。前の在職と突き合わせる相手は、
   * 氏名も同じ元議員にする
   */
  const listOnly = (
    m: ListedMember,
    election: Election,
    listSourceId: string,
    seen: { date: string; label: string },
    midTerm = false,
  ) => {
    const sameKana = (midTerm ? formerTerms() : atDissolution).flatMap((ms) => {
      const p = prevPeopleById.get(ms.personId);
      return p && p.nameKana.value === m.nameKana && (!midTerm || p.name.value === m.name)
        ? [{ ms, p }]
        : [];
    });
    const before = midTerm ? "元衆議院議員" : "解散したときの議員";
    const fits = sameKana.filter(
      ({ ms }) => ms.timesElected.value !== null && ms.timesElected.value + 1 === m.timesElected,
    );
    if (fits.length > 1) {
      problems.push(
        `${before}に、ふりがなが同じで当選回数が前の回数＋1の人が複数いて、見分けられない：${m.name}（${fits.map(({ p }) => p.id).join("、")}）`,
      );
      return;
    }
    let prev = fits[0]?.p;
    // 参議院から移った人（2026-12-22 決定）：一覧に参議院での当選回数（「1（参2）」の 2）があり、氏名・ふりがなが同じで、
    // 参議院での最後の当選回数が同じ人（衆議院の当選回数も、前の回数＋1か、初めてなら1）を、同じ人として同じ ID につなぐ
    const councillorTimes = m.councillorTimesElected;
    if (!prev && councillorTimes) {
      const moved = (input.noticePeople ?? []).filter(
        (p) =>
          p.name.value === m.name &&
          p.nameKana.value === m.nameKana &&
          lastMembershipIn(p.id, CHAMBER_IDS.sangiin)?.timesElected.value === councillorTimes &&
          (lastMembershipIn(p.id, chamberId)?.timesElected.value ?? 0) + 1 === m.timesElected,
      );
      if (moved.length > 1) {
        problems.push(
          `参議院議員だった人に、氏名・ふりがな・参議院での当選回数が同じ人が複数いて、見分けられない：${m.name}（${moved.map((p) => p.id).join("、")}）`,
        );
        return;
      }
      prev = moved[0];
      // 前回のデータで、まだ参議院のいまの議員（参議院の一覧から外れるのが遅れている）なら、同じ人が両院の議員に
      // なってしまうので止める（衆議院だけ前回のまま進み、参議院の一覧から外れた晩に切り替わる）
      if (prev && lastMembershipIn(prev.id, CHAMBER_IDS.sangiin)?.to === null) {
        problems.push(
          `${m.name}（${prev.id}）は、参議院から移った人とみられるが、前回のデータではまだ参議院のいまの議員なので、つながない（参議院の一覧から外れた晩に、同じ ID につなぐ）`,
        );
        return;
      }
      if (prev)
        notes.push(
          `${m.name}（${prev.id}）は、参議院議員だった ${prev.name.value}（${prev.id}）と、氏名・ふりがなと参議院での当選回数（${councillorTimes}回）が同じなので、参議院から移った同じ人とみて、同じ ID につないだ。別の人なら、この Pull Request はマージしない`,
        );
    }
    if (prev && matchedIds.has(prev.id))
      problems.push(`前回の同じ人（${prev.id}）に、今回の議員が2人当たった：${m.name}`);
    if (prev) matchedIds.add(prev.id);
    const id = prev?.id ?? `m${++lastPersonNumber}`;
    const where = `${m.name}（${id}）`;
    if (!prev) {
      for (const { ms, p } of sameKana) {
        mismatched.push(where);
        notes.push(
          `${where}は、${before} ${p.name.value}（${p.id}）とふりがなが同じだが、当選回数が合わない（${midTerm ? "前の在職" : "解散したとき"} ${ms.timesElected.value ?? "データなし"}回、今回 ${m.timesElected}回）ので、別の人として新しい ID を付けた。個別のページができたら、生年で確かめる`,
        );
      }
      // 解散したときの議員のほか（参議院議員・元議員など）に、同じふりがなの人がいれば知らせる（突き合わせには使わない）
      const atDissolutionIds = new Set(sameKana.map(({ p }) => p.id));
      for (const p of input.noticePeople ?? [])
        if (p.nameKana.value === m.nameKana && !atDissolutionIds.has(p.id))
          notes.push(
            `${where}は、前のデータの ${p.name.value}（${p.id}。参議院議員や元議員など）とふりがなが同じだが、個別のページがなく生年で確かめられないので、別の人として新しい ID を付けた${m.councillorTimesElected ? `（一覧に、参議院議員として${m.councillorTimesElected}回当選とある）` : ""}。同じ人だと分かっていれば、この Pull Request はマージしない（マージすると、同じ人に2つの ID が付く）。分からなければ、個別のページができた晩に生年で確かめて、同じ人なら知らせる`,
          );
    }
    const { faction, did } = factionAndDistrict(m, where);

    // 前の記録の生年・元官僚などは、前の議員プロフィール（参議院から移った人は、参議院の紹介ページ）で確かめたものなので、
    // その出典ごと引き継ぐ
    if (prev) carrySources(prev);
    const pending = { value: null, sourceId: listSourceId, pending: true as const };
    people.push({
      id,
      slug: prev?.slug ?? personSlug(id, m.nameKana),
      name: { value: m.name, sourceId: listSourceId },
      nameKana: { value: m.nameKana, sourceId: listSourceId },
      birthDate: prev?.birthDate ?? pending,
      gender: prev?.gender ?? {
        value: null,
        sourceId: listSourceId,
        note: "衆議院のサイトに記載がない",
      },
      career: [],
      // 世襲：人が出典を調べて登録したもの（data/curated/hereditary/）を、あとで反映する（決定事項22）
      hereditary: unregisteredHereditary(prev?.gender.sourceId ?? listSourceId),
      exBureaucrat: prev?.exBureaucrat ?? pending,
      photo: null,
      selfReportedTags: prev?.selfReportedTags ?? [],
    });
    memberships.push({
      id: membershipId(id, chamberId, input.prev.memberships),
      personId: id,
      chamberId,
      ...(midTerm
        ? { electionId: m.district.kind === "pr-block" ? election.id : null, from: seen.date }
        : { electionId: election.id, from: election.date }),
      to: null,
      districtId: { value: did, sourceId: listSourceId },
      electedVia: midTerm
        ? midTermVia(m, election, listSourceId, seen)
        : { value: m.district.kind === "pr-block" ? "pr" : "district", sourceId: listSourceId },
      timesElected: timesOf(m, listSourceId),
      affiliations: faction ? [newAffiliation(faction, listSourceId, seen)] : [],
    });
  };

  /**
   * 一覧の行にリンクがない、いまの議員（切り替えたあと、個別のページができるまでの晩など）。氏名・ふりがな・当選回数が
   * 同じ前回のいまの議員を、前の記録で続ける（会派・選挙区は一覧で更新する）。前回いない人は作れないので止める
   */
  /** リンクのない行を、前の記録で続けた人数（本文で知らせる） */
  let continued = 0;
  const prevCurrentMs = new Map(
    input.prev.memberships
      .filter((x) => x.chamberId === chamberId && x.to === null)
      .map((x) => [x.personId, x]),
  );
  /**
   * 総選挙のあと、個別のページができるまでのあいだなら、その総選挙。いまの議員に、当選した回のない在職（一覧だけで
   * 作ったもの）があるかで決める。ふだんの晩に、新しい人の行のリンクだけが落ちていたら、作らずに止める
   */
  const listOnlyTerm =
    input.elections
      .filter((e) => e.chamberId === chamberId && e.kind === "general" && e.date <= asOf)
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .find((e) =>
        [...prevCurrentMs.values()].some((x) => x.electionId === e.id && !x.electedIn),
      ) ?? null;
  const continueWithoutProfile = (
    m: ListedMember,
    listSourceId: string,
    seen: { date: string; label: string },
  ) => {
    const hits = input.prev.people.filter(
      (p) =>
        p.name.value === m.name &&
        p.nameKana.value === m.nameKana &&
        prevCurrentMs.get(p.id)?.timesElected.value === m.timesElected,
    );
    const p = hits[0];
    const ms = p ? prevCurrentMs.get(p.id) : undefined;
    if (hits.length === 0 && listOnlyTerm) {
      const count = people.length;
      listOnly(m, listOnlyTerm, listSourceId, seen, true);
      const added = people[count];
      if (!added) return;
      notes.push(
        `${m.name}（${added.id}）が、個別のページがまだないあいだに議員一覧に新しく載ったので、一覧だけで載せた（${m.district.kind === "pr-block" ? "比例代表なので繰上当選" : "小選挙区なので補欠選挙で当選"}とみた）`,
      );
      return;
    }
    if (hits.length !== 1 || !p || !ms) {
      problems.push(
        `一覧の行に議員プロフィールへのリンクがなく、${hits.length > 1 ? "前回のいまの議員に、氏名・ふりがな・当選回数が同じ人が複数いる" : "前回のいまの議員に、氏名・ふりがな・当選回数が同じ人がいない"}：${m.name}（一覧だけで新しい議員を作るのは、総選挙のあと、個別のページができるまでのあいだだけ）`,
      );
      return;
    }
    if (matchedIds.has(p.id))
      problems.push(`前回の同じ人（${p.id}）に、今回の議員が2人当たった：${m.name}`);
    matchedIds.add(p.id);
    continued++;
    const where = `${m.name}（${p.id}）`;
    const { faction, did } = factionAndDistrict(m, where);
    if (did && did !== ms.districtId.value)
      problems.push(
        `一覧の選挙区が前回と違う：${where}（前回 ${ms.districtId.value}、今回 ${did}）`,
      );
    carrySources(p);
    people.push({
      ...p,
      name: { value: m.name, sourceId: listSourceId },
      nameKana: { value: m.nameKana, sourceId: listSourceId },
      // 世襲：人が出典を調べて登録したもの（data/curated/hereditary/）を、あとで反映する（決定事項22）
      hereditary: unregisteredHereditary(p.gender.sourceId),
    });
    // 議長・副議長は個別のページからしか分からないので、前の記録で続ける
    for (const r of prevRoles.values())
      if (
        r.kind === "chamber" &&
        r.orgId === chamberId &&
        r.personId === p.id &&
        r.to === null &&
        r.sourceId
      ) {
        keepSource(r.sourceId);
        roles.push(r);
      }
    memberships.push({
      ...ms,
      districtId: { value: did, sourceId: listSourceId },
      timesElected: timesOf(m, listSourceId),
      affiliations: nextAffiliations(ms.affiliations, faction, listSourceId, seen),
    });
  };

  for (const { m, page } of listed) {
    const listSourceId = SHUGIIN_SOURCE_IDS.list(page);
    // この一覧で確かめた日（新しい議員・会派の変化の日付に使う）
    const seen = listConfirmedOn({
      asOf,
      retrievedOn: fc.retrievedOn,
      lastVersionOn: prevSources.get(listSourceId)?.retrievedAt,
    });
    if (m.profileUrl === null) {
      if (switchedTo) listOnly(m, switchedTo, listSourceId, seen);
      else continueWithoutProfile(m, listSourceId, seen);
      continue;
    }
    const prof = input.profiles.get(m.profileUrl);
    if (!prof) {
      problems.push(`プロフィールがない：${m.name}（${m.profileUrl}）`);
      continue;
    }
    const f = prof.parsed;
    const birth = acceptedBirth(f);
    // 前回のいまの議員に、氏名・ふりがな・当選回数が同じ人が1人だけいれば、その人（生年が準備中の人と、生年まで同じ
    // 元議員の両方に当たっても、いまの議員の ID と URL を変えない）
    const serving = switchedTo
      ? []
      : input.prev.people.filter(
          (p) =>
            p.name.value === m.name &&
            p.nameKana.value === m.nameKana &&
            prevCurrentMs.get(p.id)?.timesElected.value === m.timesElected &&
            compatibleDates(p.birthDate.value, birth),
        );
    const [same] = serving;
    const match =
      same && serving.length === 1
        ? { person: same, ambiguous: false }
        : matchPerson(input.prev.people, m.nameKana, birth);
    if (birth !== null && match.person?.birthDate.pending)
      for (const p of input.noticePeople ?? [])
        if (
          p.id !== match.person.id &&
          p.nameKana.value === m.nameKana &&
          p.birthDate.value === birth
        )
          notes.push(
            `個別のページができて生年が分かった ${m.name}（${match.person.id}）は、前からいる ${p.name.value}（${p.id}）と、ふりがなと生年が同じ。同じ人に2つの ID が付いているおそれがある。同じ人なら、マージせずに、docs/data-pipeline.md の「在職が終わった議員」にある、ID を1つにまとめる手順で直す。別の人なら、そのままマージしてよい`,
          );
    if (match.ambiguous)
      problems.push(`前回のデータに、ふりがなと生年が同じで見分けられない人が複数いる：${m.name}`);
    const prev = match.person;
    if (prev && matchedIds.has(prev.id))
      problems.push(`前回の同じ人（${prev.id}）に、今回の議員が2人当たった：${m.name}`);
    if (prev) matchedIds.add(prev.id);
    const id = prev?.id ?? `m${++lastPersonNumber}`;
    const where = `${m.name}（${id}）`;

    const { faction, did } = factionAndDistrict(m, where);

    // 一覧とプロフィールの突き合わせ（今回取得したプロフィールだけ）
    if (!prof.fromPrevious) {
      // 一覧は姓と名の間に空白がないことがある（「山田タロウ」など）ので、空白を除いて比べる
      if (m.name.replace(/ /g, "") !== f.name.replace(/ /g, ""))
        problems.push(`氏名が一覧とプロフィールで違う：${where}「${f.name}」`);
      if (m.nameKana !== f.nameKana)
        problems.push(`ふりがなが一覧とプロフィールで違う：${where}「${f.nameKana}」`);
      if (f.timesElected !== null && f.timesElected !== m.timesElected)
        problems.push(
          `当選回数が一覧（${m.timesElected}）とプロフィール（${f.timesElected}）で違う：${where}`,
        );
      if (f.electedTerms && f.electedTerms.length !== m.timesElected)
        problems.push(
          `当選した回の数（${f.electedTerms.length}）が当選回数（${m.timesElected}）と違う：${where}`,
        );
      if (faction && faction.name !== f.factionName) {
        if (isPastFaction(id, f.factionName)) lateProfiles.push(`${where}「${f.factionName}」`);
        else
          problems.push(
            `会派が一覧（${faction.name}）とプロフィール（${f.factionName}）で違う：${where}`,
          );
      }
      if (!sameDistrict(m, f.electedFrom))
        problems.push(
          `選出が一覧の選挙区と合わない：${where}（一覧 ${JSON.stringify(m.district)}、プロフィール「${f.electedFrom}」）`,
        );
    }

    // 今の議席を得た選挙（最後に当選した回）。繰上当選は、その総選挙の比例代表の名簿から繰り上がる。
    // 補欠選挙は、選挙のデータとして取り込んでいないので結ばない（参議院と同じ）
    const lastTerm = f.electedTerms?.at(-1);
    const election = lastTerm ? electionByTerm.get(String(lastTerm.term)) : undefined;
    const via = lastTerm?.via ?? "general";
    if (!election)
      problems.push(
        `最後に当選した総選挙が分からない：${where}（${lastTerm ? `第${lastTerm.term}回` : "記載なし"}）`,
      );
    // 一覧の選挙区の欄と、当選の方法が合うか（繰上当選は比例代表、補欠選挙は小選挙区）
    if (
      (via === "replacement" && m.district.kind !== "pr-block") ||
      (via === "by-election" && m.district.kind === "pr-block")
    )
      problems.push(
        `最後の当選が${via === "by-election" ? "補欠選挙" : "繰上当選"}なのに、選挙区が合わない：${where}`,
      );

    const profileSourceId = SHUGIIN_SOURCE_IDS.profile(id);
    sources.push({
      id: profileSourceId,
      url: m.profileUrl,
      title: `議員プロフィール（${m.name}）`,
      publisher: SHUGIIN_SITE.publisher,
      retrievedAt: prof.retrievedOn,
      raw: { ...prof.raw, contentSha256: profileDigest(f) },
      licenseId: SHUGIIN_SITE.licenseId,
    });

    const notListed = { value: null, sourceId: profileSourceId };
    people.push({
      id,
      slug: prev?.slug ?? personSlug(id, m.nameKana),
      name: { value: m.name, sourceId: listSourceId },
      nameKana: { value: m.nameKana, sourceId: listSourceId },
      // 今回プロフィールを取得していなければ、前回の記録（値と注記）をそのまま使う
      birthDate:
        prof.fromPrevious && prev
          ? { ...prev.birthDate, sourceId: profileSourceId }
          : {
              value: birth,
              sourceId: profileSourceId,
              ...(birthNote(f) ? { note: birthNote(f) } : {}),
            },
      gender: { ...notListed, note: "衆議院のサイトに記載がない" },
      career: [],
      // 世襲：人が出典を調べて登録したもの（data/curated/hereditary/）を、あとで反映する（決定事項22）
      hereditary: unregisteredHereditary(profileSourceId),
      // 元官僚：経歴に書かれた府省庁での勤務（決定事項23）。今回プロフィールを取得していなければ前回の記録を使う
      exBureaucrat:
        prof.fromPrevious && prev
          ? { ...prev.exBureaucrat, sourceId: profileSourceId }
          : exBureaucratOf(f.ministries, profileSourceId, "議員プロフィール"),
      photo: null,
      selfReportedTags: prev?.selfReportedTags ?? [],
    });

    // 議長・副議長（見出しの「衆議院議長」などの肩書）
    if (f.headingTitle) {
      const title = f.headingTitle.replace(/^衆議院/, "");
      const roleId = `role-${chamberId}-${title === "議長" ? "gicho" : "fukugicho"}-${id}`;
      const prevRole = prevRoles.get(roleId);
      roles.push({
        id: roleId,
        personId: id,
        kind: "chamber",
        title,
        orgId: chamberId,
        from: prevRole?.from ?? prof.retrievedOn,
        to: null,
        sourceId: profileSourceId,
        note: prevRole?.note ?? "就任日ではなく、議員プロフィールで確かめた日",
      });
    }

    // 総選挙のあとに切り替える晩は、前の在職を続けず、新しい任期の在職を作る（前の在職は解散の日で終える）
    const prevMs = switchedTo
      ? undefined
      : input.prev.memberships.find(
          (x) => x.personId === id && x.chamberId === chamberId && x.to === null,
        );
    if (switchedTo && via === "general" && election && election.id !== switchedTo.id)
      problems.push(
        `議員プロフィールの当選した回に、${switchedTo.name}がまだない：${where}（最後は第${lastTerm?.term}回）`,
      );
    // 繰上当選・補欠選挙で議席を得た議員は、議員になった日が衆議院のサイトに書かれていない。在職の始まりは、
    // 議員一覧で初めて確かめた日にして、そのことを当選の方法に注記する（参議院と同じ。決定事項35）。
    // 今回プロフィールを取得していなければ、前回の記録をそのまま使う
    const first = firstConfirmed(prevMs, seen);
    const viaNote = (what: string) =>
      `${what}（第${lastTerm?.term}回総選挙の後）。在職の始まりの日は、議員になった日ではなく、衆議院の議員一覧（${first.label}）で確かめた日`;
    const placed: Pick<Membership, "electionId" | "from" | "electedVia"> =
      prof.fromPrevious && prevMs
        ? { electionId: prevMs.electionId, from: prevMs.from, electedVia: prevMs.electedVia }
        : via === "replacement"
          ? {
              electionId: election?.id ?? null,
              from: first.date,
              electedVia: {
                value: "pr-replacement",
                sourceId: profileSourceId,
                note: viaNote("繰上当選"),
              },
            }
          : via === "by-election"
            ? {
                electionId: null,
                from: first.date,
                electedVia: {
                  value: "district",
                  sourceId: profileSourceId,
                  note: viaNote("補欠選挙で当選"),
                },
              }
            : {
                electionId: election?.id ?? null,
                from: election?.date ?? asOf,
                electedVia: {
                  value: m.district.kind === "pr-block" ? "pr" : "district",
                  sourceId: profileSourceId,
                },
              };
    // 一覧だけで載せたときに推定した当選の方法（midTermVia）は、個別のページの記載で書き直す
    const guessed = !prevMs?.electedIn && prevMs?.electedVia.note?.includes(GUESSED);
    if (
      guessed &&
      (prevMs?.electionId !== placed.electionId ||
        prevMs.electedVia.value !== placed.electedVia.value)
    )
      notes.push(
        `${where}の当選の方法を、一覧だけで載せたときの推定から、議員プロフィールの記載（${lastTerm ? `第${lastTerm.term}回、${{ general: "総選挙", "by-election": "補欠選挙", replacement: "繰上当選" }[lastTerm.via]}` : "記載なし"}）に直した`,
      );
    else if (prevMs && prevMs.electionId !== placed.electionId)
      problems.push(
        `最後に当選した総選挙が前回（${prevMs.electionId}）から変わった：${where}（在職の切り替えはまだ作っていない）`,
      );
    const affiliations = nextAffiliations(prevMs?.affiliations ?? [], faction, listSourceId, seen);
    memberships.push({
      id: prevMs?.id ?? membershipId(id, chamberId, input.prev.memberships),
      personId: id,
      chamberId,
      electionId: placed.electionId,
      from: placed.from,
      to: null,
      districtId: { value: did, sourceId: listSourceId },
      electedVia: placed.electedVia,
      timesElected: timesOf(m, listSourceId),
      ...(allTerms(f) ? { electedIn: { value: allTerms(f), sourceId: profileSourceId } } : {}),
      affiliations,
    });
  }

  if (lateProfiles.length > 0)
    notes.push(
      `衆議院の議員プロフィールの会派の欄が、前の会派のままなので、所属は議員一覧のほうを使った：${lateProfiles.join("、")}`,
    );

  // 会派ごとの人数が表と合うか
  for (const row of fc.parsed.factions) {
    const f = factions.find((x) => x.name === row.name);
    if (!f) continue;
    const n = memberCountByFaction.get(f.id) ?? 0;
    if (n !== row.members)
      problems.push(
        `会派「${row.name}」の人数：議員一覧では ${n}、会派別の議員数の表では ${row.members}`,
      );
  }

  // 前回いて、一覧から外れた議員の在職を終わらせる（出典は、載っていた五十音の行のページ）
  const prevPeople = new Map(input.prev.people.map((p) => [p.id, p]));
  const listSourceId = (m: Membership) =>
    prevPeople.get(m.personId)?.name.sourceId ?? m.districtId.sourceId;
  if (continued > 0)
    notes.push(
      `衆議院の議員一覧の行に議員プロフィールへのリンクがない ${continued}人を、前回の記録で続けた（氏名・ふりがな・当選回数が前回と同じ人。会派の異動と選挙区は一覧で入れた）`,
    );

  // 当選回数が合わない人が多いのは、一覧の当選回数がまだ更新されていないおそれがある（再選した人全員に新しい ID が
  // 付いてしまう）ので、切り替えずに止める（2026-12-22 決定）
  if (mismatched.length > MAX_MISMATCHED_AT_SWITCH)
    problems.push(
      `解散したときの議員とふりがなが同じで当選回数が合わない人が ${mismatched.length}人いる（${MAX_MISMATCHED_AT_SWITCH}人を超えると、議員一覧の当選回数がまだ更新されていないおそれがあるので、切り替えない）：${mismatched.join("、")}`,
    );

  // 総選挙のあとに切り替える晩は、解散したときの在職をすべて解散の日で終える（出典は国会会期一覧）ので、外れた議員はいない
  const left = switchedTo
    ? { departed: [], problems: [] }
    : closeDeparted({
        chamberId,
        asOf,
        retrievedOn: fc.retrievedOn,
        lastVersionOn: (m) => prevSources.get(listSourceId(m))?.retrievedAt,
        prevMemberships: input.prev.memberships,
        listed: new Set(people.map((p) => p.id)),
        listSourceId,
      });
  problems.push(...left.problems);
  const endedAtDissolution =
    switchedTo && dissolution
      ? atDissolution.map((ms) =>
          endMembership(ms, dissolution.date, {
            sourceId: dissolution.sourceId,
            ...(dissolution.locator ? { locator: dissolution.locator } : {}),
            note: "衆議院の解散の日",
          }),
        )
      : [];

  return {
    people,
    memberships,
    departed: left.departed,
    factions: [...factions, ...closedFactions],
    roles,
    sources,
    lastPersonNumber,
    switchedTo,
    endedAtDissolution,
    notes,
    problems,
  };
}
