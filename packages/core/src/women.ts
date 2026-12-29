/**
 * 女性のレンズ（docs/plan.md の決定事項21・60）。
 * 院が公表する会派別の女性議員数と、議員ごとに確かめて登録した人数を照らし、同じになった会派だけ、席と議員の一覧を出す
 */
import type { Chamber, Dataset, Faction, Person } from "@gikai-lens/schema";
import { affiliationAt, currentMemberships, memberDate } from "./dataset-helpers.ts";

/** その院の議員1人と、いまの会派 */
export interface ChamberMember {
  factionId: string | undefined;
  person: Pick<Person, "gender">;
}

/** データセットから、その院のいまの議員（解散中は、解散したときの議員）を取り出す */
export function chamberMembers(
  ds: Pick<Dataset, "memberships" | "people">,
  chamber: Pick<Chamber, "id" | "dissolution">,
  refDate: string,
): ChamberMember[] {
  const personById = new Map(ds.people.map((p) => [p.id, p]));
  const asOf = memberDate(chamber, refDate);
  return currentMemberships(ds, chamber.id, asOf).flatMap((m) => {
    const person = personById.get(m.personId);
    return person ? [{ factionId: affiliationAt(m, asOf)?.factionId, person }] : [];
  });
}

export interface WomenCheck {
  factionId: string;
  /** 院が公表する人数。公表がなければ null */
  official: number | null;
  /** 議員ごとに確かめて登録した人数 */
  confirmed: number;
  /** 2つが同じ（その会派の女性議員が、全員確かめられている） */
  complete: boolean;
}

/** 会派ごとの照らし合わせ。members は、その院のいまの議員（解散中は、解散したときの議員） */
export function checkWomen(
  factions: readonly Pick<Faction, "id" | "womenCount">[],
  members: readonly ChamberMember[],
): WomenCheck[] {
  const registered = members.some((m) => m.person.gender.value === "female");
  return factions.map((f) => {
    const official = f.womenCount?.value ?? null;
    const confirmed = members.filter(
      (m) => m.factionId === f.id && m.person.gender.value === "female",
    ).length;
    // その院で1人も登録していないあいだは、0人の会派も「そろった」とみなさない
    return {
      factionId: f.id,
      official,
      confirmed,
      complete: registered && official === confirmed,
    };
  });
}

/**
 * 登録した性別を外す（毎晩、登録ファイルから入れ直すため。取り下げた登録を残さない）。
 * 出典は議員プロフィール（生年の出典と同じ）に戻す
 */
export function clearRegisteredGender(p: Person): Person {
  if (p.gender.value === null) return p;
  const sourceId = p.birthDate.sourceId;
  const house = sourceId.startsWith("src-sangiin-") ? "参議院" : "衆議院";
  return {
    ...p,
    gender: { value: null, sourceId, note: `${house}のサイトに記載がない` },
  };
}
