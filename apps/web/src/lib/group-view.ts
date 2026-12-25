/**
 * 政党・会派のページと、その共有用の画像（scripts/postbuild.ts）で同じ計算を使うもの。
 */
import type { Chamber, Faction, Membership, Party } from "@gikai-lens/schema";
import {
  byKana,
  chamberById,
  currentMembers,
  dissolutionOf,
  ds,
  factionOf,
  get,
  partiesOf,
  personById,
  resolveSource,
} from "./data.ts";

const sorted = (members: Membership[]) =>
  members.sort((a, b) => byKana(get(personById, a.personId), get(personById, b.personId)));

/** 政党の一覧に載っている、いまの議員（決定事項33）。院ごと。いない院は入れない */
export function partyMembers(party: Party): { chamber: Chamber; members: Membership[] }[] {
  return ds.chambers
    .map((chamber) => ({
      chamber,
      members: sorted(
        currentMembers(chamber).filter((m) =>
          partiesOf(m.personId, null).some((x) => x.party.id === party.id),
        ),
      ),
    }))
    .filter((x) => x.members.length > 0);
}

/** 解散中の院は、解散したときの議員（決定事項47②）。いまの国会議員とは分けて書く */
export const partyGroupName = (chamber: Chamber): string =>
  `${dissolutionOf(chamber) ? "解散したときの" : ""}${chamber.name}議員`;

/** 会派のいまの議員 */
export const factionMembers = (faction: Faction): Membership[] =>
  sorted(
    currentMembers(get(chamberById, faction.chamberId)).filter(
      (m) => factionOf(m)?.id === faction.id,
    ),
  );

/** 解散中は、解散したときの所属議員（決定事項47②） */
export const factionMembersWord = (faction: Faction): string =>
  dissolutionOf(get(chamberById, faction.chamberId)) ? "解散したときの所属議員" : "所属議員";

/** 政党の画像に書く、議員の数の行 */
export function partyCountLine(party: Party): string {
  const groups = partyMembers(party);
  if (groups.some((x) => dissolutionOf(x.chamber)))
    return groups.map((x) => `${partyGroupName(x.chamber)} ${x.members.length}人`).join("・");
  const total = groups.reduce((s, x) => s + x.members.length, 0);
  const each = groups.map((x) => `${x.chamber.name}${x.members.length}`).join("・");
  return `国会議員 ${total}人${each ? `（${each}）` : ""}`;
}

/**
 * 政党の画像に書く、一覧の取得日。院ごとに一覧が分かれていて取得日が違うときは、数えた議員が載っている一覧の、古いほうの日
 * （新しいほうの日を書くと、古い一覧から数えた人数がその日のものに見える）。議員がいなければ、一覧の古いほうの日
 */
export function partyListDate(party: Party): string | null {
  const counted = partyMembers(party).flatMap((x) =>
    x.members.flatMap((m) =>
      partiesOf(m.personId, null)
        .filter((p) => p.party.id === party.id)
        .map((p) => p.membership.sourceId),
    ),
  );
  const ids = counted.length > 0 ? counted : party.memberListSourceIds;
  return [...new Set(ids)].map((id) => resolveSource(id).retrievedAt).sort()[0] ?? null;
}

/** 共有用の画像を作る会派か（なくなった会派のページは検索に載せないので、共通の画像を使う） */
export const factionHasImage = (faction: Faction): boolean => faction.validTo === null;
