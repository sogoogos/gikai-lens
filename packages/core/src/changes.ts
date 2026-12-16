/**
 * 最近の変更（決定事項36）を、議員・会派・委員会ごとに取り出す。画面（apps/web）とページの更新日（page-data.ts）で同じものを使う
 */
import type { Change } from "@gikai-lens/schema";

export const changesOfPerson = (changes: readonly Change[], personId: string): Change[] =>
  changes.filter((c) => c.kind !== "org" && c.personId === personId);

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
