/**
 * 取り込みの一部がうまくいかなかった晩に、その部分だけ前回のデータのまま進む（docs/plan.md の決定事項47）。
 *
 * 衆議院が解散すると、衆議院のサイトの議員一覧・会派別の議員数・委員名簿は、選挙のあとの国会の召集のころまで見られなくなる。
 * そのあいだも、もう一方の院や選挙区などの更新は続ける。取得の失敗や、確かめに通らないときも同じように進む。
 * 前回のデータは確かめ済みなので、混ざっても誤った値は出ない（その院の更新が遅れるだけ）。
 */
import type { Committee, Faction, Membership, Person, Role, Source } from "@gikai-lens/schema";
import { unregisteredHereditary } from "../curated/hereditary.ts";
import { sourceIdsOf } from "../normalize/former-members.ts";
import { CHAMBER_IDS } from "../normalize/kokkai-districts.ts";

/** 前回のデータのうち、院ごとに引き継ぐもの */
export interface PreviousData {
  people: Person[];
  memberships: Membership[];
  factions: Faction[];
  committees: Committee[];
  roles: Role[];
  sources: Source[];
}

/** 前回のデータのまま進んだ部分と、その理由 */
export interface Kept {
  /** 夜間の Pull Request の本文に出す文 */
  message: string;
  /**
   * 公式のサイトが「ご覧いただくことができません」と案内しているなど、起こると分かっていること。
   * そうでなければ人が直すまで続くので、夜間の取り込みを最後に失敗にする
   */
  expected: boolean;
  /** 理由のすべて（記録に出す） */
  details: string[];
}

/** 前回のデータのまま進んだ部分の知らせ方：notes は Pull Request の本文、fallbacks は夜間の取り込みを最後に失敗にするもの */
export function keptReport(kept: Kept | null): { notes: string[]; fallbacks: string[] } {
  if (!kept) return { notes: [], fallbacks: [] };
  return { notes: [kept.message], fallbacks: kept.expected ? [] : [kept.message] };
}

/** 議員が前回のままの院があるとき、その議員と突き合わせるほかの手順をどう進めるか */
export function planForKept(kept: { shugiin: boolean; sangiin: boolean }): {
  /** 新しい選挙の結果を、まだ載せずに待つ院 */
  holdElections: string[];
  /** 衆議院の委員名簿を取得しない */
  keepShugiinCommittees: boolean;
  /** 政党のサイトを取得しない */
  pauseParties: boolean;
} {
  return {
    holdElections: [
      ...(kept.shugiin ? [CHAMBER_IDS.shugiin] : []),
      ...(kept.sangiin ? [CHAMBER_IDS.sangiin] : []),
    ],
    keepShugiinCommittees: kept.shugiin,
    pauseParties: kept.shugiin,
  };
}

const MAX_REASONS = 5;

/** 理由の文：多ければ先の5件だけにする */
export function reasonText(details: readonly string[]): string {
  const more = details.length - MAX_REASONS;
  return `${details.slice(0, MAX_REASONS).join(" / ")}${more > 0 ? ` / ほか${more}件` : ""}`;
}

export const errorText = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).split("\n")[0] ?? "";

const servingIn = (memberships: readonly Membership[], chamberId: string) =>
  memberships.filter((m) => m.chamberId === chamberId && m.to === null);

/**
 * 1つの院の、いまの議員・在職・会派・院の役職（議長・副議長）と、それが使う出典。
 * 終わった在職と元議員は、元議員の手順（buildFormerMembers）で引き継ぐので入れない
 */
export function previousMembers(
  prev: Omit<PreviousData, "committees">,
  chamberId: string,
  /** その院のサイトの出典の ID の先頭（「src-shugiin-」） */
  sourcePrefix: string,
): Omit<PreviousData, "committees"> {
  const memberships = servingIn(prev.memberships, chamberId);
  const ids = new Set(memberships.map((m) => m.personId));
  // 世襲は、取り込めた晩と同じく「まだ登録していない」に戻し、あとで登録を反映する（取り下げた登録を残さないため）
  const people = prev.people
    .filter((p) => ids.has(p.id))
    .map((p) => ({ ...p, hereditary: unregisteredHereditary(p.gender.sourceId) }));
  const factions = prev.factions.filter((f) => f.chamberId === chamberId);
  const roles = prev.roles.filter((r) => r.kind === "chamber" && r.orgId === chamberId);
  // いまの議員のデータが使う出典だけ（元議員だけが使う出典は、元議員の手順で引き継ぐ）
  const used = sourceIdsOf([people, memberships, factions, roles]);
  return {
    people,
    memberships,
    factions,
    roles,
    sources: prev.sources.filter((s) => s.id.startsWith(sourcePrefix) && used.has(s.id)),
  };
}

/** 1つの院の委員会と委員会の役職。memberships は、今回の在職（議員でなくなった人の役職を残さないため） */
export function previousCommittees(
  prev: Pick<PreviousData, "committees" | "roles" | "sources">,
  memberships: readonly Membership[],
  chamberId: string,
  /** 委員名簿の出典の ID の先頭（「src-shugiin-iin-」） */
  sourcePrefix: string,
): Pick<PreviousData, "committees" | "roles" | "sources"> {
  const committees = prev.committees.filter((c) => c.chamberId === chamberId);
  const committeeIds = new Set(committees.map((c) => c.id));
  const serving = new Set(servingIn(memberships, chamberId).map((m) => m.personId));
  return {
    committees,
    roles: prev.roles.filter(
      (r) => r.kind === "committee" && committeeIds.has(r.orgId ?? "") && serving.has(r.personId),
    ),
    sources: prev.sources.filter((s) => s.id.startsWith(sourcePrefix)),
  };
}

/** 内閣の役職。memberships は、今回の両院の在職（議員でなくなった人の役職を残さないため） */
export function previousCabinetRoles(
  prev: Pick<PreviousData, "roles" | "sources">,
  memberships: readonly Membership[],
): Pick<PreviousData, "roles" | "sources"> {
  const serving = new Set(memberships.filter((m) => m.to === null).map((m) => m.personId));
  const roles = prev.roles.filter((r) => r.kind === "cabinet" && serving.has(r.personId));
  const used = new Set(roles.map((r) => r.sourceId));
  return { roles, sources: prev.sources.filter((s) => used.has(s.id)) };
}
