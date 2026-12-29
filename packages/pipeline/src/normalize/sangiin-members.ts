/**
 * 参議院のウェブサイト（議員一覧・会派別所属議員数一覧・参議院会派名一覧・参議院役員等一覧・議員個人の紹介ページ）から、
 * 人（Person）・参議院での在職（Membership）・会派（Faction）・院の役職（議長・副議長）と、その出典を組み立てる。
 * 決め方は衆議院（shugiin-members.ts）と同じ：
 * - 人の ID は前回のデータと「ふりがな＋生年月」で突き合わせて引き継ぐ。新しい人には次の連番を付ける
 * - 参議院のサイトに載っていない項目（政党・性別・世襲・経歴）は「データなし」
 * - 前回いた議員が一覧から外れたら、在職を終わらせて departed で返す（former-members.ts。決定事項35）
 * - 会派がなくなったら止める。運営者が確かめて登録した会派（endedFactions）だけは、一覧に載らなくなった日の前日までの会派として残す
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
import {
  type CouncillorFactionCounts,
  type CouncillorList,
  type CouncillorProfile,
  type FactionName,
  type ListedCouncillor,
  NON_FACTION,
  type Officer,
  SANGIIN_SITE,
} from "../sources/sangiin.ts";
import { dayBefore } from "../util/date.ts";
import {
  closeDeparted,
  firstConfirmed,
  frozenSourceId,
  listConfirmedOn,
  membershipId,
} from "./former-members.ts";
import { CHAMBER_IDS } from "./kokkai-districts.ts";
import { exBureaucratOf, type Fetched, matchPerson } from "./shugiin-members.ts";

export interface SangiinMembersInput {
  list: Fetched<CouncillorList>;
  factionNames: Fetched<FactionName[]>;
  factionCounts: Fetched<CouncillorFactionCounts>;
  officers: Fetched<{ asOf: string; officers: Officer[] }>;
  /** 議員個人の紹介ページ（キーはページの URL） */
  profiles: Map<string, Fetched<CouncillorProfile>>;
  /** 参議院の選挙区（選挙区・比例代表） */
  districts: District[];
  /** 参議院の選挙（通常選挙） */
  elections: Election[];
  prev: {
    /** 発番済みの人の ID の最大の番号（衆議院の議員に付けた ID を含む） */
    lastPersonNumber: number;
    /** 突き合わせる人（いまの衆議院議員は除いて渡す） */
    people: Person[];
    memberships: Membership[];
    factions: Faction[];
    roles?: Role[];
    /** 前回の出典（一覧から外れた議員の紹介ページの URL と、載っていた一覧の取得日を知るため） */
    sources?: Source[];
  };
  /** 会派名 → URL 用の名前 */
  factionSlugs: Record<string, string>;
  /** 会派別所属議員数一覧からなくなったことを、運営者が確かめた会派の名前 */
  endedFactions?: ReadonlySet<string>;
}

export interface SangiinMembers {
  people: Person[];
  memberships: Membership[];
  /** 前回いて、今回の一覧にいない議員の、終わらせた在職 */
  departed: Membership[];
  factions: Faction[];
  /** 院の役職（議長・副議長） */
  roles: Role[];
  sources: Source[];
  lastPersonNumber: number;
  /** 議員個人の紹介ページの URL → 人の ID（委員名簿の議員を見分けるため） */
  personIdByProfileUrl: Map<string, string>;
  /** 一覧から外れた議員（前からの元議員を含む）の紹介ページの URL（名簿に残っていても止めないため） */
  formerProfileUrls: Set<string>;
  /** 人が確かめる知らせ（夜間の Pull Request の本文に出す） */
  notes: string[];
  problems: string[];
}

export const SANGIIN_SOURCE_IDS = {
  list: "src-sangiin-giin-list",
  factionCounts: "src-sangiin-kaiha-giinsu",
  factionNames: "src-sangiin-kaiha-mei",
  officers: "src-sangiin-yakuin",
  profile: (personId: string) => `src-sangiin-profile-${personId}`,
};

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
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

/**
 * 任期の始まりの日。参議院議員の任期は6年（憲法46条）なので、任期満了の日の6年前の翌日
 * （令和10年7月25日満了 → 2022-07-26）。通常選挙の日ではない
 */
export function termStart(termEnds: string): string {
  const d = new Date(`${termEnds}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - 6);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** 議員個人の紹介ページのうち、データに使う部分のハッシュ（前回のデータから作った日も同じ値になる） */
export const councillorProfileDigest = (f: CouncillorProfile) =>
  digest({
    birth: f.birth?.date ?? null,
    ministries: f.ministries,
    termEnds: f.termEnds,
    timesElected: f.timesElected,
    // 当選した年がそろわないとき（取り込む前の記録から作ったとき）は、キーを入れず、これまでのハッシュのままにする
    ...(f.electedYears.length === f.timesElected ? { electedYears: f.electedYears } : {}),
  });

/**
 * 選挙区の名前をそろえる（一覧「鳥取・島根」「京都」、プロフィール「鳥取県・島根県」、選挙区のデータ「鳥取県・島根県選挙区」）。
 * 都府県を除くのは、都道府県の正式な名前のときだけ（「京都」の「都」は除かない）
 */
const PREF_NAMES = new Set(PREFECTURES.map((p) => p.name));
export const councillorDistrictKey = (name: string) =>
  name
    .replace(/選挙区$/, "")
    .split("・")
    .map((p) => (PREF_NAMES.has(p) && p !== "北海道" ? p.slice(0, -1) : p))
    .join("・");

/** 一覧の「選挙区」欄に当たる選挙区の ID */
export function listedCouncillorDistrictId(
  m: ListedCouncillor,
  districts: District[],
): string | null {
  if (m.district === "比例")
    return districts.find((d) => d.kind === "councillor-national-pr")?.id ?? null;
  const key = councillorDistrictKey(m.district);
  return (
    districts.find(
      (d) =>
        d.kind === "councillor-prefectural" &&
        !d.abolished &&
        councillorDistrictKey(d.name) === key,
    )?.id ?? null
  );
}

/** プロフィールの「選挙区（東京都）選出」「比例代表選出」が一覧の選挙区と同じか */
export function sameCouncillorDistrict(m: ListedCouncillor, electedFrom: string): boolean {
  if (m.district === "比例") return electedFrom === "比例代表選出";
  const d = /^選挙区（(.+)）選出$/.exec(electedFrom);
  return d?.[1] !== undefined && councillorDistrictKey(d[1]) === councillorDistrictKey(m.district);
}

/** いまの議席の得かた。通常選挙・比例の繰上補充・選挙区の補欠選挙。ほかは null（止める） */
export function seatOf(
  electionKind: string,
  m: Pick<ListedCouncillor, "district">,
): "regular" | "replacement" | "by-election" | null {
  if (electionKind === "通常選挙") return "regular";
  if (electionKind === "繰上補充" && m.district === "比例") return "replacement";
  if (electionKind === "補欠選挙" && m.district !== "比例") return "by-election";
  return null;
}

/**
 * 参議院会派名一覧にまだ載っていない会派の略称を、議員一覧から決める。会派名一覧にない会派と略称が
 * ちょうど1つずつあり、人数が合うときだけ（2つ以上あれば、どれがどれか決められないので null）
 */
export function shortNameFromList(
  counts: { name: string; members: number }[],
  shortOf: ReadonlyMap<string, string>,
  listed: Pick<ListedCouncillor, "factionShort">[],
): { name: string; shortName: string } | null {
  const known = new Set(shortOf.values());
  const names = counts.filter((c) => !shortOf.has(c.name));
  const shorts = [...new Set(listed.map((m) => m.factionShort))].filter((s) => !known.has(s));
  const [row] = names;
  const [shortName] = shorts;
  if (names.length !== 1 || shorts.length !== 1 || !row || !shortName) return null;
  return listed.filter((m) => m.factionShort === shortName).length === row.members
    ? { name: row.name, shortName }
    : null;
}

export function buildSangiinMembers(input: SangiinMembersInput): SangiinMembers {
  const problems: string[] = [];
  const chamberId = CHAMBER_IDS.sangiin;
  const { list, factionCounts: fc, factionNames: fn, officers } = input;
  const asOfs = new Set([list.parsed.asOf, fc.parsed.asOf]);
  if (asOfs.size !== 1)
    problems.push(
      `議員一覧と会派別所属議員数一覧の「現在」の日付がそろっていない（${[...asOfs].join("、")}）`,
    );
  const asOf = list.parsed.asOf;

  // ---- 出典（リンク先が参議院ホームページのコンテンツだと分かる発行者。決定事項32） ----
  const source = (id: string, f: Fetched<unknown>, title: string): Source => ({
    id,
    url: f.url,
    title,
    publisher: SANGIIN_SITE.publisher,
    retrievedAt: f.retrievedOn,
    raw: { ...f.raw, contentSha256: digest(f.parsed) },
    licenseId: SANGIIN_SITE.licenseId,
  });
  const sources: Source[] = [
    source(SANGIIN_SOURCE_IDS.list, list, "議員一覧（50音順）"),
    source(SANGIIN_SOURCE_IDS.factionCounts, fc, "会派別所属議員数一覧"),
    source(SANGIIN_SOURCE_IDS.factionNames, fn, "参議院会派名一覧"),
  ];

  // ---- 会派（正式名は会派別所属議員数一覧、略称は参議院会派名一覧） ----
  const shortOf = new Map(fn.parsed.map((f) => [f.name, f.shortName]));
  // 参議院会派名一覧の更新が、ほかの一覧より遅れることがある（決定事項56）。会派名一覧にない会派と、
  // 会派名一覧にない略称が1つずつで、人数も合うときだけ、略称を議員一覧から補う
  const lateShort = shortNameFromList(fc.parsed.factions, shortOf, list.parsed.members);
  const prevFactions = new Map(
    input.prev.factions
      .filter((f) => f.chamberId === chamberId && f.validTo === null)
      .map((f) => [f.id, f]),
  );
  const used = new Set<ColorToken>();
  const factions: Faction[] = [];
  for (const row of [...fc.parsed.factions].sort((a, b) => b.members - a.members)) {
    const independent = row.name === NON_FACTION;
    const slug = independent ? "independent" : input.factionSlugs[row.name];
    const late = lateShort?.name === row.name;
    const shortName = late ? lateShort.shortName : shortOf.get(row.name);
    if (!slug) {
      problems.push(
        `会派「${row.name}」の URL 用の名前が決まっていない（SANGIIN_FACTION_SLUGS に追加する）`,
      );
      continue;
    }
    if (!shortName) {
      problems.push(`会派「${row.name}」が参議院会派名一覧にない（略称が分からない）`);
      continue;
    }
    const id = `sangiin-${slug}`;
    const prev = prevFactions.get(id);
    const color: ColorToken = independent ? "neutral" : (prev?.colorToken ?? "neutral");
    if (color !== "neutral") used.add(color);
    factions.push({
      id,
      chamberId,
      slug,
      name: row.name,
      shortName,
      partyIds: [],
      colorToken: color,
      // 正式名と略称は参議院会派名一覧（人数・女性議員数は会派別所属議員数一覧）。
      // 会派名一覧にまだ載っていなければ、正式名が載っている会派別所属議員数一覧
      sourceId: late ? SANGIIN_SOURCE_IDS.factionCounts : SANGIIN_SOURCE_IDS.factionNames,
      womenCount: {
        value: row.women,
        sourceId: SANGIIN_SOURCE_IDS.factionCounts,
        note: `${fc.parsed.asOf}現在`,
      },
      validFrom: prev?.validFrom ?? null,
      validTo: null,
    });
  }
  // 新しい会派には、議員の多い順に空いている色を割り当てる（前回からある会派の色は変えない）
  for (const f of factions) {
    if (f.colorToken !== "neutral" || f.slug === "independent" || prevFactions.get(f.id)) continue;
    const free = PALETTE.find((c) => !used.has(c));
    if (free) {
      f.colorToken = free;
      used.add(free);
    }
  }
  const prevList = (input.prev.sources ?? []).find((s) => s.id === SANGIIN_SOURCE_IDS.list);
  // この一覧で確かめた日（新しい議員・会派の変化の日付に使う）
  const seen = listConfirmedOn({
    asOf,
    retrievedOn: list.retrievedOn,
    lastVersionOn: prevList?.retrievedAt,
  });
  const notes: string[] = [];
  if (lateShort && factions.some((f) => f.name === lateShort.name))
    notes.push(
      `参議院の会派「${lateShort.name}」は、参議院会派名一覧にまだ載っていないので、略称「${lateShort.shortName}」を議員一覧から補った（人数は会派別所属議員数一覧と合っている）`,
    );
  // なくなった会派の記録（前からのもの）。前の所属がその会派を指しているので残す
  const closedFactions = input.prev.factions.filter(
    (f) =>
      f.chamberId === chamberId && f.validTo !== null && !factions.some((now) => now.id === f.id),
  );
  /** 前回の出典（なくなった会派の記録が使う） */
  const sourceBefore = new Map((input.prev.sources ?? []).map((s) => [s.id, s]));
  const keepSource = (s: Source | undefined) => {
    if (s && !sources.some((x) => x.id === s.id)) sources.push(s);
  };
  for (const f of closedFactions) {
    keepSource(sourceBefore.get(f.sourceId ?? ""));
    keepSource(sourceBefore.get(f.womenCount?.sourceId ?? ""));
  }
  for (const p of prevFactions.values()) {
    if (factions.some((f) => f.id === p.id)) continue;
    if (!input.endedFactions?.has(p.name)) {
      problems.push(
        `前回あった会派「${p.name}」が会派別所属議員数一覧にない（解散・改称など。人が確かめて SANGIIN_ENDED_FACTIONS に追加する）`,
      );
      continue;
    }
    // 一覧は中身が入れ替わるので、出典は載っていたときの版にする
    const freeze = (id: string) => {
      const s = sourceBefore.get(id);
      if (!s) return id;
      const frozen = { ...s, id: frozenSourceId(s) };
      keepSource(frozen);
      return frozen.id;
    };
    const validTo = dayBefore(seen.date);
    closedFactions.push({
      ...p,
      ...(p.sourceId ? { sourceId: freeze(p.sourceId) } : {}),
      ...(p.womenCount
        ? { womenCount: { ...p.womenCount, sourceId: freeze(p.womenCount.sourceId) } }
        : {}),
      validTo,
    });
    notes.push(
      `参議院の会派「${p.name}」（${p.id}）は、会派別所属議員数一覧になく、運営者が確かめて登録してあるので、${validTo} までの会派として残した`,
    );
  }
  const factionByShort = new Map(factions.map((f) => [f.shortName, f]));

  // ---- 人数 ----
  const listed = list.parsed.members;
  if (listed.length !== fc.parsed.total || listed.length + fc.parsed.vacancies !== fc.parsed.seats)
    problems.push(
      `議員一覧の人数 ${listed.length} が、会派別所属議員数一覧の合計 ${fc.parsed.total}・欠員 ${fc.parsed.vacancies}・総定数 ${fc.parsed.seats} と合わない`,
    );

  // ---- 選挙（任期満了の日の6年前の通常選挙） ----
  const regular = input.elections.filter((e) => e.chamberId === chamberId && e.kind === "regular");
  const electionFor = (termEnds: string) => {
    const year = Number(termEnds.slice(0, 4)) - 6;
    return regular.find((e) => Number(e.date.slice(0, 4)) === year);
  };

  // ---- 人の ID の引き継ぎ（次の ID は、発番済みの最大の番号の次から） ----
  let lastPersonNumber = Math.max(
    input.prev.lastPersonNumber,
    ...input.prev.people.map((p) => Number(p.id.slice(1))),
  );
  const matchedIds = new Set<string>();
  const people: Person[] = [];
  const memberships: Membership[] = [];
  const personIdByProfileUrl = new Map<string, string>();
  const count = new Map<string, number>();

  /** 登録してあり、いまの一覧にもない会派 */
  const ended = new Set(
    [...(input.endedFactions ?? [])].filter((n) => !factions.some((f) => f.name === n)),
  );
  /**
   * その議員の前の会派の名前か（決定事項56）。いまの在職のあいだに所属した会派で、いまもあるか、
   * なくなったと登録してあるものだけ。前の会派がなくなっていれば、次の会派に入るまでの
   * 「各派に属しない議員」も認める。「各派に属しない議員」は、紹介ページに略称（無所属）で書かれることもある
   */
  const isPastFaction = (personId: string, written: string): boolean => {
    const name = written === shortOf.get(NON_FACTION) ? NON_FACTION : written;
    const past = (
      input.prev.memberships.find(
        (x) => x.personId === personId && x.chamberId === chamberId && x.to === null,
      )?.affiliations ?? []
    ).flatMap((a) => input.prev.factions.find((f) => f.id === a.value?.factionId)?.name ?? []);
    if (name === NON_FACTION && past.some((n) => ended.has(n))) return true;
    return past.includes(name) && (ended.has(name) || factions.some((f) => f.name === name));
  };
  /** 紹介ページの会派の欄が前の会派のままの議員（所属は議員一覧のほうを使う） */
  const lateProfiles: string[] = [];
  for (const m of listed) {
    const prof = input.profiles.get(m.profileUrl);
    if (!prof) {
      problems.push(`議員個人の紹介ページがない：${m.name}（${m.profileUrl}）`);
      continue;
    }
    const f = prof.parsed;
    const birth = f.birth?.date ?? null;
    const match = matchPerson(input.prev.people, m.nameKana, birth);
    if (match.ambiguous)
      problems.push(`前回のデータに、ふりがなと生年が同じで見分けられない人が複数いる：${m.name}`);
    const prev = match.person;
    if (prev && matchedIds.has(prev.id))
      problems.push(`前回の同じ人（${prev.id}）に、今回の議員が2人当たった：${m.name}`);
    if (prev) matchedIds.add(prev.id);
    const id = prev?.id ?? `m${++lastPersonNumber}`;
    const where = `${m.name}（${id}）`;
    personIdByProfileUrl.set(m.profileUrl, id);

    const faction = factionByShort.get(m.factionShort);
    if (!faction) problems.push(`会派「${m.factionShort}」が参議院会派名一覧にない：${where}`);
    const did = listedCouncillorDistrictId(m, input.districts);
    if (!did) problems.push(`選挙区が見つからない：${where}「${m.district}」`);
    const election = electionFor(m.termEnds);
    if (!election) problems.push(`任期満了 ${m.termEnds} に当たる通常選挙がない：${where}`);
    if (faction) {
      const key = `${faction.name}|${m.termEnds}|${m.district === "比例" ? "pr" : "district"}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }

    // 一覧とプロフィールの突き合わせ（今回取得したプロフィールだけ）
    if (!prof.fromPrevious) {
      if (m.name.replace(/ /g, "") !== f.name.replace(/ /g, ""))
        problems.push(`氏名が一覧とプロフィールで違う：${where}「${f.name}」`);
      if (m.nameKana !== f.nameKana)
        problems.push(`ふりがなが一覧とプロフィールで違う：${where}「${f.nameKana}」`);
      if (
        faction &&
        faction.name !== f.factionName &&
        !(faction.slug === "independent" && f.factionName === faction.shortName) &&
        // 会派がなくなったあと、紹介ページの更新が一覧より遅れることがある。所属は一覧のほうを使う
        !(faction.slug === "independent" && ended.has(f.factionName))
      ) {
        if (isPastFaction(id, f.factionName)) lateProfiles.push(`${where}「${f.factionName}」`);
        else
          problems.push(
            `会派が一覧（${faction.name}）とプロフィール（${f.factionName}）で違う：${where}`,
          );
      }
      if (!sameCouncillorDistrict(m, f.electedFrom))
        problems.push(
          `選出が一覧の選挙区と合わない：${where}（一覧「${m.district}」、プロフィール「${f.electedFrom}」）`,
        );
      if (f.termEnds !== m.termEnds)
        problems.push(
          `任期満了が一覧（${m.termEnds}）とプロフィール（${f.termEnds}）で違う：${where}`,
        );
      if (f.electedYears.length !== f.timesElected)
        problems.push(
          `当選年の数（${f.electedYears.length}）が当選回数（${f.timesElected}）と違う：${where}`,
        );
      // 今の議席を得た選挙。通常選挙・比例の繰上補充・選挙区の補欠選挙のほかは、まだ扱えない
      const kind = seatOf(f.electionKind, m);
      if (kind === null)
        problems.push(
          `選挙種類が「${f.electionKind}」：${where}（通常選挙・比例の繰上補充・選挙区の補欠選挙のほかは、まだ扱えない）`,
        );
      else if (
        kind === "regular" &&
        election &&
        f.electedYears.at(-1) !== Number(election.date.slice(0, 4))
      )
        problems.push(
          `最後の当選年（${f.electedYears.at(-1)}）が、任期満了に当たる通常選挙（${election.date}）と違う：${where}`,
        );
    }

    const profileSourceId = SANGIIN_SOURCE_IDS.profile(id);
    sources.push({
      id: profileSourceId,
      url: m.profileUrl,
      title: `議員個人の紹介（${m.name}）`,
      publisher: SANGIIN_SITE.publisher,
      retrievedAt: prof.retrievedOn,
      raw: { ...prof.raw, contentSha256: councillorProfileDigest(f) },
      licenseId: SANGIIN_SITE.licenseId,
    });
    const notListed = { value: null, sourceId: profileSourceId };
    people.push({
      id,
      slug: prev?.slug ?? personSlug(id, m.nameKana),
      name: { value: m.name, sourceId: SANGIIN_SOURCE_IDS.list },
      nameKana: { value: m.nameKana, sourceId: SANGIIN_SOURCE_IDS.list },
      // 今回プロフィールを取得していなければ、前回の記録（値と注記）をそのまま使う
      birthDate:
        prof.fromPrevious && prev
          ? { ...prev.birthDate, sourceId: profileSourceId }
          : {
              value: birth,
              sourceId: profileSourceId,
              ...(f.birth === null
                ? { note: "生年の記載がない" }
                : f.birth.wording === "origin"
                  ? { note: "経歴の冒頭に「…出身」と書かれた年" }
                  : {}),
            },
      gender: { ...notListed, note: "参議院のサイトに記載がない" },
      career: [],
      // 世襲：人が出典を調べて登録したもの（data/curated/hereditary/）を、あとで反映する（決定事項22）
      hereditary: unregisteredHereditary(profileSourceId),
      // 元官僚：経歴に書かれた府省庁での勤務（決定事項23）
      exBureaucrat:
        prof.fromPrevious && prev
          ? { ...prev.exBureaucrat, sourceId: profileSourceId }
          : exBureaucratOf(f.ministries, profileSourceId, "議員の紹介ページ"),
      photo: null,
      selfReportedTags: prev?.selfReportedTags ?? [],
    });

    const prevMs = input.prev.memberships.find(
      (x) => x.personId === id && x.chamberId === chamberId && x.to === null,
    );
    // 繰上補充・補欠選挙で議席を得た議員は、議員になった日が参議院のサイトに書かれていない（当選年だけ）。
    // 在職の始まりは、議員一覧で初めて確かめた日にして、そのことを当選の方法に注記する（2026-12-09 の運営者の決定）。
    // 今回プロフィールを取得していなければ、前回の記録をそのまま使う
    const seat = prof.fromPrevious ? null : seatOf(f.electionKind, m);
    const first = firstConfirmed(prevMs, seen);
    const viaNote = (what: string) =>
      `${what}（${f.electedYears.at(-1) ?? "年は不明"}年）。在職の始まりの日は、議員になった日ではなく、参議院の議員一覧（${first.label}）で確かめた日`;
    const placed: Pick<Membership, "electionId" | "from" | "electedVia"> =
      prof.fromPrevious && prevMs
        ? { electionId: prevMs.electionId, from: prevMs.from, electedVia: prevMs.electedVia }
        : seat === "replacement"
          ? {
              // 繰上補充は、その通常選挙の比例代表の名簿から繰り上がって当選する
              electionId: election?.id ?? null,
              from: first.date,
              electedVia: {
                value: "pr-replacement",
                sourceId: profileSourceId,
                note: viaNote("繰上補充"),
              },
            }
          : seat === "by-election"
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
                // 通常選挙で当選した議員の在職の始まりは、任期の始まりの日（任期満了の日から決まる）
                from: election ? termStart(m.termEnds) : asOf,
                electedVia: {
                  value: m.district === "比例" ? "pr" : "district",
                  sourceId: SANGIIN_SOURCE_IDS.list,
                },
              };
    if (prevMs && placed.electionId && prevMs.electionId !== placed.electionId)
      problems.push(
        `当選した通常選挙が前回（${prevMs.electionId}）から変わった：${where}（在職の切り替えはまだ作っていない）`,
      );
    const affiliations = prevMs ? [...prevMs.affiliations] : [];
    const lastEntry = affiliations.at(-1);
    const last = lastEntry?.value;
    if (faction && last?.factionId !== faction.id) {
      // 会派が変わった：前の所属を「この一覧の前日」で閉じる（実際に変わった日は一覧からは分からない）
      if (lastEntry && last) {
        affiliations[affiliations.length - 1] = {
          ...lastEntry,
          value: { ...last, to: dayBefore(seen.date) },
          note: `${lastEntry.note ? `${lastEntry.note}。` : ""}終わりの日は、会派を離れた日ではなく、参議院の議員一覧（${seen.label}）で変わっていたことを確かめた日の前日`,
        };
      }
      affiliations.push({
        value: { factionId: faction.id, from: seen.date, to: null },
        sourceId: SANGIIN_SOURCE_IDS.list,
        note: `会派に入った日ではなく、参議院の議員一覧（${seen.label}）で確かめた日`,
      });
    }
    memberships.push({
      id: prevMs?.id ?? membershipId(id, chamberId, input.prev.memberships),
      personId: id,
      chamberId,
      // 項目の並びはスキーマと同じにする（参議院を前回のまま進む晩や政治資金の取り込みは、スキーマで読み直した並びで
      // 書き出すので、違うと中身は同じでも在職のファイル全体が差分に出る）
      electionId: placed.electionId,
      from: placed.from,
      to: null,
      districtId: { value: did, sourceId: SANGIIN_SOURCE_IDS.list },
      electedVia: placed.electedVia,
      timesElected: {
        value: prof.fromPrevious && prevMs ? prevMs.timesElected.value : f.timesElected,
        sourceId: profileSourceId,
      },
      ...(f.electedYears.length === f.timesElected
        ? {
            electedIn: {
              value: f.electedYears.map((year) => ({ year })),
              sourceId: profileSourceId,
            },
          }
        : {}),
      affiliations,
    });
  }

  if (lateProfiles.length > 0)
    notes.push(
      `参議院の議員の紹介ページの会派の欄が、前の会派のままなので、所属は議員一覧のほうを使った：${lateProfiles.join("、")}`,
    );

  // 会派ごと・任期ごと・比例と選挙区ごとの人数が、会派別所属議員数一覧と合うか
  for (const row of fc.parsed.factions) {
    for (const [termEnds, t] of Object.entries(row.byTerm)) {
      for (const [kind, n] of [
        ["pr", t.pr],
        ["district", t.district],
      ] as const) {
        const got = count.get(`${row.name}|${termEnds}|${kind}`) ?? 0;
        if (got !== n)
          problems.push(
            `会派「${row.name}」の任期満了 ${termEnds}・${kind === "pr" ? "比例" : "選挙区"}の人数：議員一覧では ${got}、会派別所属議員数一覧では ${n}`,
          );
      }
    }
  }

  // 前回いて、一覧から外れた議員の在職を終わらせる
  const left = closeDeparted({
    chamberId,
    asOf,
    retrievedOn: list.retrievedOn,
    lastVersionOn: () => prevList?.retrievedAt,
    prevMemberships: input.prev.memberships,
    listed: new Set(people.map((p) => p.id)),
    listSourceId: () => SANGIIN_SOURCE_IDS.list,
  });
  problems.push(...left.problems);
  // 一覧から外れた議員が、役員等一覧や委員名簿にまだ残っていることがある（ページごとに更新の時期が違う）
  const profilePrefix = SANGIIN_SOURCE_IDS.profile("");
  const formerProfileUrls = new Set(
    (input.prev.sources ?? [])
      .filter((s) => s.id.startsWith(profilePrefix) && !personIdByProfileUrl.has(s.url))
      .map((s) => s.url),
  );

  // ---- 議長・副議長（参議院役員等一覧） ----
  const roles: Role[] = [];
  const prevRoles = new Map((input.prev.roles ?? []).map((r) => [r.id, r]));
  if (officers.parsed.officers.length > 0)
    sources.push(source(SANGIIN_SOURCE_IDS.officers, officers, "参議院役員等一覧"));
  for (const o of officers.parsed.officers) {
    const personId = personIdByProfileUrl.get(o.profileUrl);
    if (!personId) {
      if (formerProfileUrls.has(o.profileUrl))
        notes.push(
          `参議院役員等一覧の${o.title}は、議員一覧にいないので役職を載せない（一覧の更新の時期が違うとみられる。${o.profileUrl}）`,
        );
      else problems.push(`${o.title}が議員一覧にいない（${o.profileUrl}）`);
      continue;
    }
    const roleId = `role-${chamberId}-${o.title === "議長" ? "gicho" : "fukugicho"}-${personId}`;
    const prevRole = prevRoles.get(roleId);
    roles.push({
      id: roleId,
      personId,
      kind: "chamber",
      title: o.title,
      orgId: chamberId,
      from: prevRole?.from ?? officers.parsed.asOf,
      to: null,
      sourceId: SANGIIN_SOURCE_IDS.officers,
      note:
        prevRole?.note ??
        `就任日ではなく、参議院役員等一覧（${officers.parsed.asOf}現在）で確かめた日`,
    });
  }

  return {
    people,
    memberships,
    departed: left.departed,
    factions: [...factions, ...closedFactions],
    roles,
    sources,
    lastPersonNumber,
    personIdByProfileUrl,
    formerProfileUrls,
    notes,
    problems,
  };
}
