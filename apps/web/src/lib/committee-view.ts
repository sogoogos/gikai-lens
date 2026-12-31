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
const NAME_SIZES = [50, 44, 40, 36, 32];
/** これより大きい字の2行だと、下の会派の一覧に残る高さが足りない */
const TWO_LINES_UP_TO = 44;
/** これより大きい字の3行だと、下の会派の一覧に残る高さが足りない */
const THREE_LINES_UP_TO = 32;

/** 言葉の途中で切れないように、名前を分けてよい所：「・」「及び」のあと、「に関する」「特別委員会」「調査会」の前 */
const nameParts = (name: string) =>
  name.split(/(?<=・|及び)|(?=に関する|特別委員会$|調査会$)/).filter((x) => x !== "");

/**
 * 画像に大きく書く委員会の名前の、行と字の大きさ。幅（px）に収まるいちばん大きい字で、3行まで（44px より大きい字は1行、32px より大きい字は2行まで）にする。
 * 「に関する」だけの行になるときは、1つ小さい字にする
 */
export function committeeNameLayout(
  name: string,
  width: number,
  maxSize = Number.POSITIVE_INFINITY,
): { size: number; lines: string[] } {
  const parts = nameParts(name);
  for (const size of NAME_SIZES.filter((x) => x <= maxSize)) {
    const max = Math.floor(width / size);
    if (name.length <= max) return { size, lines: [name] };
    const lines: string[] = [];
    for (const part of parts) {
      const last = lines.at(-1);
      if (last !== undefined && last.length + part.length <= max)
        lines[lines.length - 1] = last + part;
      else lines.push(part);
    }
    const maxLines = size > TWO_LINES_UP_TO ? 1 : size > THREE_LINES_UP_TO ? 2 : 3;
    const fits = lines.length <= maxLines && lines.every((l) => l.length <= max);
    if (fits && !lines.includes("に関する")) return { size, lines };
  }
  // 分けられる所がない長い名前は、いちばん小さい字で折り返しに任せる
  return { size: NAME_SIZES.at(-1) ?? 32, lines: [name] };
}

/** 委員会の画像の幅（LINE が切り取る真ん中の正方形に収まる幅。px） */
export const COMMITTEE_IMAGE_WIDTH = 600;

/** 会派の一覧に使える幅と高さ（px）。高さは、ロゴ・名前・人数・帯・いちばん下の行の残り */
export const factionListBox = (title: { size: number; lines: string[] }) => ({
  width: COMMITTEE_IMAGE_WIDTH - 20,
  height: 222 - Math.ceil(title.lines.length * title.size * 1.2),
});

/** 画像の会派の一覧の、色の四角とすき間の幅（px）、字と行のいちばん大きい値 */
const LIST = { chip: 46, maxSize: 32, maxRow: 48 };

/** 字の幅の目安（全角を1とする）。数字と半角の字は 0.62 で見積もる */
export const textUnits = (text: string) =>
  [...text].reduce((a, c) => a + ((c.codePointAt(0) ?? 0) < 0x100 ? 0.62 : 1), 0);

/**
 * 画像の会派の一覧の、列の数・字の大きさ・行の高さ。どの行も折り返さず、幅と高さ（px）に収まる大きさにする。
 * 1〜3列のうち、字がいちばん大きくなるものを選ぶ（同じなら列の少ないほう）
 */
export function factionListLayout(
  rows: { label: string; count: number }[],
  box: { width: number; height: number },
): { columns: number; size: number; rowHeight: number } {
  const units = Math.max(...rows.map((r) => textUnits(`${r.label}${r.count}人`)));
  const layout = (columns: number) => {
    const rowHeight = Math.min(
      LIST.maxRow,
      Math.floor(box.height / Math.ceil(rows.length / columns)),
    );
    const fit = Math.floor((Math.floor(box.width / columns) - LIST.chip) / units);
    return { columns, size: Math.min(LIST.maxSize, fit, rowHeight - 6), rowHeight };
  };
  return [1, 2, 3].map(layout).reduce((a, b) => (b.size > a.size ? b : a));
}

/** 共有画像の字の大きさの下限（px）。小さく表示される LINE や X でも読めるように */
export const MIN_IMAGE_TEXT = 30;

/**
 * 委員会の画像の、名前と会派の一覧の字の大きさ。会派が増えて一覧の字が下限より小さくなるときは、名前の字を小さくして場所を空ける。
 * それでも下限に届かなければ、一覧の字がいちばん大きくなる組み合わせにする（画像を作るときに知らせる）
 */
export function committeeImageLayout(name: string, rows: { label: string; count: number }[]) {
  const layouts = NAME_SIZES.map((max) => {
    const title = committeeNameLayout(name, COMMITTEE_IMAGE_WIDTH, max);
    return { title, list: factionListLayout(rows, factionListBox(title)) };
  });
  return (
    layouts.find((l) => l.list.size >= MIN_IMAGE_TEXT) ??
    layouts.reduce((a, b) => (b.list.size > a.list.size ? b : a))
  );
}
