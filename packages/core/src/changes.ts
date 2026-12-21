/**
 * 最近の変更（決定事項36）を、議員・会派・委員会・政党ごとに取り出す。画面（apps/web）とページの更新日（page-data.ts）で同じものを使う
 */
import type { Change } from "@gikai-lens/schema";

/** 議員：その人の変更（院の解散は、議員ごとには書かないので入らない） */
export const changesOfPerson = (changes: readonly Change[], personId: string): Change[] =>
  changes.filter((c) => c.kind !== "org" && c.kind !== "dissolution" && c.personId === personId);

/** 会派：その会派への異動・その会派からの異動と、会派ができた・なくなった */
export const changesOfFaction = (changes: readonly Change[], factionId: string): Change[] =>
  changes.filter(
    (c) =>
      (c.kind === "faction" && (c.from.id === factionId || c.to.id === factionId)) ||
      (c.kind === "org" && c.orgKind === "faction" && c.org.id === factionId),
  );

/** 委員会：委員・役の変更と、委員会ができた・なくなった */
export const changesOfCommittee = (changes: readonly Change[], committeeId: string): Change[] =>
  changes.filter(
    (c) =>
      (c.kind === "role" && c.committee?.id === committeeId) ||
      (c.kind === "org" && c.orgKind === "committee" && c.org.id === committeeId),
  );

/** 政党：その党の一覧に載った・載らなくなった議員と、代表者（決定事項45） */
export const changesOfParty = (changes: readonly Change[], partyId: string): Change[] =>
  changes.filter(
    (c) => (c.kind === "party" || c.kind === "party-leader") && c.party.id === partyId,
  );
