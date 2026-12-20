/** 最近の変更（決定事項36）：サイトのデータと訂正の文章を、ページとフィードで使う形にする */

import { type CollectionEntry, getCollection } from "astro:content";
import {
  changesOfCommittee,
  changesOfFaction,
  changesOfParty,
  changesOfPerson,
} from "@gikai-lens/core";
import {
  type ChangeDay,
  type ChangeLinks,
  changeDays,
  monthsOf,
  personChanges,
} from "./changes.ts";
import { shownCorrections } from "./corrections.ts";
import {
  chamberById,
  committeeById,
  ds,
  factionById,
  get,
  isSample,
  partyById,
  personById,
  refDate,
} from "./data.ts";
import { urls } from "./urls.ts";

export type Correction = CollectionEntry<"corrections">;

export const changeLinks: ChangeLinks = {
  personName: (id) => get(personById, id).name.value ?? id,
  personHref: (id) => urls.member(get(personById, id)),
  chamberName: (id) => get(chamberById, id).name,
  committeeHref: (id) => {
    const c = committeeById.get(id);
    return c ? urls.committee(c) : null;
  },
  factionHref: (id) => {
    const f = factionById.get(id);
    return f ? urls.faction(f) : null;
  },
  partyHref: (id) => {
    const p = partyById.get(id);
    return p ? urls.party(p) : null;
  },
};

let cached: Promise<Correction[]> | undefined;
/** 議会レンズ側の訂正（新しい順） */
export function corrections(): Promise<Correction[]> {
  cached ??= getCollection("corrections").then((entries) =>
    shownCorrections(entries, isSample, refDate),
  );
  return cached;
}

/** 1日分：公式の資料の変更と、その日に直した訂正 */
export interface ChangesDay extends ChangeDay {
  corrections: Correction[];
}

/** 日付の新しい順 */
export async function allChangeDays(): Promise<ChangesDay[]> {
  const fixes = await corrections();
  const days = new Map(changeDays(ds.changes, changeLinks).map((d) => [d.date, d]));
  const dates = [...new Set([...days.keys(), ...fixes.map((c) => c.data.date)])].sort().reverse();
  return dates.map((date) => ({
    ...(days.get(date) ?? { date, count: 0, groups: [] }),
    corrections: fixes.filter((c) => c.data.date === date),
  }));
}

/** 変更か訂正のある月（新しい順） */
export async function changeMonths(): Promise<string[]> {
  return monthsOf((await allChangeDays()).map((d) => d.date));
}

export const changesForPerson = (id: string) =>
  personChanges(changesOfPerson(ds.changes, id), changeLinks);
export const changesForFaction = (id: string) =>
  changeDays(changesOfFaction(ds.changes, id), changeLinks);
export const changesForCommittee = (id: string) =>
  changeDays(changesOfCommittee(ds.changes, id), changeLinks);
/** 政党のページ（決定事項45）。見出しは自分のページへのリンクにしない */
export const changesForParty = (id: string) =>
  changeDays(changesOfParty(ds.changes, id), { ...changeLinks, partyHref: () => null });

/** 記録の始まりの日（サイトを公開した日。決定事項36）。サンプルは架空の日 */
export const CHANGES_SINCE = isSample ? "2026-10-01" : "2026-12-08";
/** 政党の変更があるページに添える読み方（決定事項45） */
export const PARTY_CHANGES_NOTE =
  "政党の変更は、党のページに載っているかどうかだけを書いています。載らなくなっても、離党や退任とは限りません。";
/** その議員に、政党の変更の記録があるか */
export const hasPartyChanges = (personId: string): boolean =>
  changesOfPerson(ds.changes, personId).some(
    (c) => c.kind === "party" || c.kind === "party-leader",
  );

/** 政党の分の記録の始まりの日（所属政党を初めて載せた日。決定事項45） */
export const PARTY_CHANGES_SINCE = isSample ? CHANGES_SINCE : "2026-12-20";
