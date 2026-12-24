/**
 * 委員会のいまの委員と、会派ごとの人数。委員会のページと、その共有用の画像（scripts/postbuild.ts）で同じ計算を使う。
 */
import { orderFactionsBySize } from "@gikai-lens/core";
import type { Chamber, Committee, Faction, Membership, Role } from "@gikai-lens/schema";
import {
  byKana,
  chamberById,
  currentMembers,
  ds,
  factionOf,
  get,
  personById,
  primaryMembership,
  refDate,
} from "./data.ts";

const TITLE_ORDER = ["委員長", "会長", "理事", "幹事", "委員"];
const titleRank = (title: string) => TITLE_ORDER.indexOf(title) + 1 || 99;

/** いまの委員（役職の順、同じ役職の中は五十音順） */
export function committeeRoles(committee: Committee): Role[] {
  return ds.roles
    .filter((r) => r.kind === "committee" && r.orgId === committee.id)
    .filter((r) => r.from <= refDate && (r.to === null || refDate <= r.to))
    .sort(
      (a, b) =>
        titleRank(a.title) - titleRank(b.title) ||
        byKana(get(personById, a.personId), get(personById, b.personId)),
    );
}

export type CommitteeFaction = { faction: Faction | null; count: number };

/** 院の会派を、議席図と同じ順（院での議員の数の順）に並べる */
function chamberFactions(chamber: Chamber): Faction[] {
  const counts = new Map<string, number>();
  const add = (m: Membership) => {
    const id = factionOf(m)?.id;
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  };
  currentMembers(chamber).forEach(add);
  return orderFactionsBySize(
    ds.factions.filter((f) => f.chamberId === chamber.id),
    counts,
  );
}

/**
 * 会派ごとの委員の数。並びは委員会の中の人数の順ではなく、議席図と同じ順にする（どの委員会の画像でも同じ並びになる）。
 * 委員のいない会派は入れない。会派のデータがない委員は、最後に faction: null でまとめる
 */
export function committeeFactions(committee: Committee): CommitteeFaction[] {
  const counts = new Map<string | null, number>();
  for (const personId of new Set(committeeRoles(committee).map((r) => r.personId))) {
    const id = factionOf(primaryMembership(personId))?.id ?? null;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const rows: CommitteeFaction[] = [];
  for (const faction of chamberFactions(get(chamberById, committee.chamberId))) {
    const count = counts.get(faction.id);
    if (count) rows.push({ faction, count });
    counts.delete(faction.id);
  }
  const unknown = [...counts.values()].reduce((a, b) => a + b, 0);
  if (unknown > 0) rows.push({ faction: null, count: unknown });
  return rows;
}

/**
 * 画像に大きく書くときの、委員会の名前の行。長い名前は「特別委員会」「調査会」の前で分ける
 * （字の数だけで折り返すと「特／別委員会」のように、言葉の途中で切れるため）
 */
export function committeeNameLines(name: string): string[] {
  const m = name.length > 10 ? /^(.+)(特別委員会|調査会)$/.exec(name) : null;
  return m?.[1] && m[2] ? [m[1], m[2]] : [name];
}
