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

/**
 * もう一方の院の、名前がまったく同じ委員会。名前が少しでも違う委員会は、扱うことが同じとは限らないので結ばない。
 * 委員名簿をまだ取り込んでいない委員会（noindex のページ）も結ばない
 */
export function sameNameCommittee(committee: Committee): Committee | null {
  const assemblyId = get(chamberById, committee.chamberId).assemblyId;
  return (
    ds.committees.find(
      (c) =>
        c.name === committee.name &&
        c.chamberId !== committee.chamberId &&
        get(chamberById, c.chamberId).assemblyId === assemblyId &&
        committeeRoles(c).length > 0,
    ) ?? null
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

/** 画像の委員会の名前の、字の大きさの候補（大きい順） */
const NAME_SIZES = [56, 46, 40, 36, 32, 28];

/** 言葉の途中で切れないように、名前を分けてよい所：「・」「及び」のあと、「に関する」「特別委員会」「調査会」の前 */
const nameParts = (name: string) =>
  name.split(/(?<=・|及び)|(?=に関する|特別委員会$|調査会$)/).filter((x) => x !== "");

/**
 * 画像に大きく書く委員会の名前の、行と字の大きさ。幅（px）に収まるいちばん大きい字で、3行まで（最大の字は2行まで）にする。
 * 「に関する」だけの行になるときは、1つ小さい字にする
 */
export function committeeNameLayout(
  name: string,
  width: number,
): { size: number; lines: string[] } {
  const parts = nameParts(name);
  for (const size of NAME_SIZES) {
    const max = Math.floor(width / size);
    if (name.length <= max) return { size, lines: [name] };
    const lines: string[] = [];
    for (const part of parts) {
      const last = lines.at(-1);
      if (last !== undefined && last.length + part.length <= max)
        lines[lines.length - 1] = last + part;
      else lines.push(part);
    }
    // いちばん大きい字の3行は、画像の枠の高さに収まらない
    const maxLines = size === NAME_SIZES[0] ? 2 : 3;
    const fits = lines.length <= maxLines && lines.every((l) => l.length <= max);
    if (fits && !lines.includes("に関する")) return { size, lines };
  }
  // 分けられる所がない長い名前は、いちばん小さい字で折り返しに任せる
  return { size: NAME_SIZES.at(-1) ?? 28, lines: [name] };
}
