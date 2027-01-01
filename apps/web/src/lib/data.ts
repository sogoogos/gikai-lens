/**
 * ビルド時にデータセットを読み込み、ページから使いやすい形にする。
 * 閲覧時には動かない（すべて静的HTMLに焼き込まれる）。
 */
import {
  affiliationAt,
  ageText,
  checkIntegrity,
  compareKana,
  currentFactions,
  currentMemberships,
  currentPartyMemberships,
  endedAtDissolution,
  type FundsContext,
  type FundsOverview,
  type FundsSpread,
  fundsContext,
  fundsOverview,
  fundsSpread,
  type MemberFunds,
  type MemberRelatedFunds,
  memberDate,
  memberFunds,
  partyMembershipsOn,
  relatedFundsByPerson,
  seatCountAt,
} from "@gikai-lens/core";
import { loadDataset } from "@gikai-lens/core/node";
import type {
  Chamber,
  Committee,
  District,
  Faction,
  Membership,
  Party,
  PartyMembership,
  Person,
  ResolvedSourced,
  Role,
  Source,
  Sourced,
} from "@gikai-lens/schema";
import { siteConfig } from "../../../../gikai-lens.config.ts";

const dir = process.env.GIKAI_DATA_DIR_ABS;
if (!dir) throw new Error("GIKAI_DATA_DIR_ABS が未設定（astro.config.mjs で設定される）");

export const ds = await loadDataset(dir);

/** データの基準日（年齢・在職の判定に使う） */
export const refDate = ds.manifest.generatedAt;
export const isSample = ds.manifest.mode === "sample";
/** アクセス解析（Cloudflare Web Analytics）のビーコンを入れるか（実データで、トークンを設定したときだけ） */
export const analyticsEnabled = !isSample && siteConfig.cfWebAnalyticsToken !== "";

const problems = checkIntegrity(ds, refDate);
if (problems.length > 0) {
  throw new Error(`データの整合性チェックに失敗:\n${problems.slice(0, 30).join("\n")}`);
}

// ---- 索引 ----
const by = <T, K>(items: T[], key: (t: T) => K) => new Map(items.map((t) => [key(t), t]));
export const sourceById = by(ds.sources, (s) => s.id);
export const assemblyById = by(ds.assemblies, (a) => a.id);
export const chamberById = by(ds.chambers, (c) => c.id);
export const personById = by(ds.people, (p) => p.id);
export const partyById = by(ds.parties, (p) => p.id);
export const factionById = by(ds.factions, (f) => f.id);
export const districtById = by(ds.districts, (d) => d.id);
/**
 * 議員のデータを載せている院か。参議院は、ウェブサイトの利用条件を確かめるまで議員のデータを載せていない（#20）。
 * 議員のデータがない院は、議席を「欠員」とせず「準備中」と書く
 */
export const hasMemberData = (c: Chamber): boolean =>
  ds.memberships.some((m) => m.chamberId === c.id);
/** 議員のデータがない院の説明 */
export const memberDataPending = (c: Chamber) =>
  `${c.name}の議員のデータは準備中です（まだ載せていません）`;

/** いまの区割りの選挙区（廃止された区は、過去の選挙の結果のためだけにあるので除く。決定事項25） */
export const currentDistricts = ds.districts.filter((d) => !d.abolished);
export const committeeById = by(ds.committees, (c) => c.id);
export const prefByCode = by(ds.prefectures, (p) => p.code);

const group = <T>(items: T[], key: (t: T) => string) => {
  const map = new Map<string, T[]>();
  for (const t of items) map.set(key(t), [...(map.get(key(t)) ?? []), t]);
  return map;
};
const membershipsByPerson = group(ds.memberships, (m) => m.personId);
const rolesByPerson = group(ds.roles, (r) => r.personId);

export function get<K, V>(map: Map<K, V>, key: K): V {
  const v = map.get(key);
  if (v === undefined) throw new Error(`見つからない: ${String(key)}`);
  return v;
}

// ---- 出典 ----
export function resolveSource(id: string): Source {
  return get(sourceById, id);
}

export function resolve<T>(s: Sourced<T>): ResolvedSourced<T> {
  const src = resolveSource(s.sourceId);
  return {
    value: s.value,
    source: {
      url: src.url,
      title: src.title,
      publisher: src.publisher,
      retrievedAt: src.retrievedAt,
    },
    locator: s.locator,
    note: s.note,
  };
}

// ---- 院・人・在職 ----
export function chamberBase(chamber: Chamber): string {
  const assembly = get(assemblyById, chamber.assemblyId);
  return `${assembly.urlBase}${chamber.slug ? `/${chamber.slug}` : ""}/`;
}

/** 人の在職記録（新しい順） */
export function membershipsOf(personId: string): Membership[] {
  return [...(membershipsByPerson.get(personId) ?? [])].sort((a, b) => (a.from < b.from ? 1 : -1));
}

/** 人のページを置く院：最新の在職先 */
export function primaryMembership(personId: string): Membership {
  const m = membershipsOf(personId)[0];
  if (!m) throw new Error(`在職記録がない: ${personId}`);
  return m;
}

/** 政治資金の欄（決定事項31）：衆議院議員全員がそろうまでは全員「準備中」 */
export const fundsCtx: FundsContext = fundsContext(ds, refDate);

/** 政治資金の全体のまとめ（決定事項48）。出せない院・準備中は null */
export const fundsOverviewOf = (chamber: Chamber): FundsOverview | null =>
  fundsOverview(ds, fundsCtx, chamber, refDate);

const relatedFundsOfPerson = relatedFundsByPerson(ds, fundsCtx.year);

/** ほかの国会議員関係政治団体を議員ページに出しているか */
export const relatedFundsShown = relatedFundsOfPerson !== null;

/** 議員ページの、ほかの国会議員関係政治団体（決定事項50）。出さないときは null */
export const relatedFundsOf = (personId: string): MemberRelatedFunds | null =>
  fundsOf(personId).kind === "pending" ? null : (relatedFundsOfPerson?.(personId) ?? null);

/** 団体ごとの金額の広がりの図（決定事項84）。出せないときは null */
export const fundsSpreadOf = (chamber: Chamber): FundsSpread | null =>
  fundsSpread(ds, fundsCtx, chamber, refDate, relatedFundsOfPerson);

/** 議員ページの政治資金の欄に出すもの（議員ページを置く院で決める） */
export function fundsOf(personId: string): MemberFunds {
  return memberFunds(fundsCtx, personId, primaryMembership(personId).chamberId);
}

export function rolesOf(personId: string): Role[] {
  return rolesByPerson.get(personId) ?? [];
}

export function currentRolesOf(personId: string): Role[] {
  return rolesOf(personId).filter((r) => r.from <= refDate && (r.to === null || refDate <= r.to));
}

export function isCurrent(m: Membership): boolean {
  return m.from <= refDate && (m.to === null || refDate <= m.to);
}

/** 在職の院の、議員を数える日での所属（解散中の院は、解散の日の所属。決定事項47②） */
export function currentAffiliation(m: Membership) {
  return affiliationAt(m, memberDateOf(get(chamberById, m.chamberId)));
}

export function factionOf(m: Membership): Faction | null {
  const a = currentAffiliation(m);
  return a ? (factionById.get(a.factionId) ?? null) : null;
}

/**
 * 政党のデータを載せていない（実データ。政党の所属を初めて取り込むまで）。
 * このあいだは、議員ページの政党と政党の役職、政党の一覧を「準備中」と出す（決定事項29・33）
 */
export const partyDataPending = ds.parties.length === 0;
/** 政党のデータが準備中のときの説明 */
export const PARTY_PENDING_NOTE =
  "政党の所属は、各政党の公式サイトの所属国会議員の一覧から載せます。いま取り込みを準備しています";

/**
 * 政党への所属（政党の一覧で確かめたもの。決定事項33）。ふつうは1つ。
 * 2つの党の一覧に載っていれば、両方を返す（どちらかに決めずに、そのまま示す）。
 * 在職中（servingUntil が null）は、終わりの日がない記録（ページの中身・整合性の検査と同じ決め方）。
 * 元議員は、在職の最後の日に一覧に載っていた記録
 */
export function partiesOf(
  personId: string,
  servingUntil: string | null,
): { party: Party; membership: PartyMembership }[] {
  return (
    servingUntil === null
      ? currentPartyMemberships(ds.partyMemberships, personId)
      : partyMembershipsOn(ds.partyMemberships, personId, servingUntil)
  ).flatMap((pm) => {
    const party = partyById.get(pm.partyId);
    return party ? [{ party, membership: pm }] : [];
  });
}

/** 政党への所属の記録（古い順） */
export function partyHistoryOf(personId: string): PartyMembership[] {
  return ds.partyMemberships
    .filter((pm) => pm.personId === personId)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

/**
 * どの政党の一覧にも載らない議員に添える、確かめた日と、確かめた政党の数。政党のデータがなければ null。
 * 確かめた日は、一覧の取得日のうち最も新しい日。一覧の取得日は、中身が前回と同じなら前回の日のままなので、
 * どの一覧もその日には今の中身だった（最も古い日にすると、その後に一覧から消えた人が、まだ載っていた日になる）。
 * 運営者が一覧を見て登録した党（決定事項44）と、いま一覧を読めていない党（決定事項70）は、その日の中身を確かめていないので、
 * これに入れず、党ごとに確かめた日を出す
 */
const listDateOf = (parties: readonly Party[]): string | undefined =>
  parties
    .flatMap((p) => p.memberListSourceIds.map((id) => resolveSource(id).retrievedAt))
    .sort()
    .at(-1);
const checkedNightly = (p: Party) => !p.listByHand && !p.listUnread;
export const partyListCheck: {
  date: string;
  parties: number;
  separately: { name: string; date: string }[];
} | null = partyDataPending
  ? null
  : {
      date: listDateOf(ds.parties.filter(checkedNightly)) ?? refDate,
      parties: ds.parties.filter(checkedNightly).length,
      separately: ds.parties
        .filter((p) => !checkedNightly(p))
        .map((p) => ({ name: p.name, date: listDateOf([p]) ?? refDate })),
    };

/** 政党の代表者が国会議員なら、その人（役職の kind: "party" から引く） */
export function partyLeaderPerson(party: Party): Person | null {
  const role = ds.roles.find((r) => r.kind === "party" && r.orgId === party.id && r.to === null);
  return role ? (personById.get(role.personId) ?? null) : null;
}

export function districtOf(m: Membership): District | null {
  return m.districtId.value ? (districtById.get(m.districtId.value) ?? null) : null;
}

/** 年齢の表示用の文字（「72」、生年だけなどで決まらなければ「65〜66」）。分からなければ null */
export function ageOf(p: Person): string | null {
  return ageText(p.birthDate.value, refDate);
}

/** 院の議員を数える日：解散中の院は解散の日、そうでなければ基準日（決定事項47②） */
export function memberDateOf(chamber: Chamber): string {
  return memberDate(chamber, refDate);
}

/** 院のいまの議員。解散中の院は、解散したときの議員（解散の日に在職していた人） */
export function currentMembers(chamber: Chamber): Membership[] {
  return currentMemberships(ds, chamber.id, memberDateOf(chamber));
}

/**
 * 解散中に、ほかの院の議員になった人の、この院の在職（解散の日で終えたもの）。解散したときの議員には入るが、
 * 取り込みが役職を消しているので、この院の委員会と院の役職には入っていない（総選挙のあとの切り替えで、役職の終え方と一緒に決める）
 */
export function movedAtDissolution(chamber: Chamber): Membership[] {
  return endedAtDissolution(ds, chamber);
}

/**
 * 解散中の院の、解散の日と出典（国会会期一覧）。解散していなければ null。
 * 解散中は、議席図・一覧・議員のページなどを解散したときの姿のまま残し、断り書きを出す（決定事項47②）
 */
export function dissolutionOf(chamber: Chamber): { date: string; source: Source } | null {
  const d = chamber.dissolution;
  return d ? { date: d.date, source: resolveSource(d.sourceId) } : null;
}

export function seatTotal(chamber: Chamber): number {
  return seatCountAt(chamber, refDate)?.total ?? 0;
}

/** いまの定数の出典ID（公職選挙法など）。なければ null */
export function seatTotalSourceId(chamber: Chamber): string | null {
  const v = seatCountAt(chamber, refDate);
  return chamber.seatCounts.find((s) => s.value === v)?.sourceId ?? null;
}

/** 院の会派（名前・人数）の出典ID（衆議院の「会派名及び会派別所属議員数」など） */
export function factionSourceIds(chamber: Chamber): string[] {
  const ids = currentFactions(ds, chamber.id).map((f) => f.sourceId);
  return [...new Set(ids.filter((id): id is string => id !== undefined))];
}

export function byKana(a: Person, b: Person): number {
  return compareKana(a.nameKana.value ?? "", b.nameKana.value ?? "");
}

/** 国会での発言件数（いまの院での。なければ null） */
export function speechStatsOf(personId: string, chamberId: string) {
  return ds.speechStats.find((s) => s.personId === personId && s.chamberId === chamberId) ?? null;
}

export function committeesOf(personId: string): { committee: Committee; title: string }[] {
  return currentRolesOf(personId)
    .filter((r) => r.kind === "committee" && r.orgId)
    .map((r) => ({ committee: get(committeeById, r.orgId as string), title: r.title }));
}

/** ページのデータ更新日（page-lastmod.json） */
export function lastmodOf(key: string): string | null {
  return ds.pageLastmod[key]?.updatedAt ?? null;
}

/** サイト全体で最も新しいデータ更新日 */
export const latestUpdate: string | null =
  Object.values(ds.pageLastmod)
    .map((e) => e.updatedAt)
    .sort()
    .at(-1) ?? null;

export const chambers = ds.chambers;
export const shugiin = get(chamberById, "kokkai-shugiin");
