/** 組織図のページ（決定事項69）に出すデータ */
import { isCommitteeChair } from "@gikai-lens/core";
import type { Chamber, Role } from "@gikai-lens/schema";
import { committeeRoles } from "./committee-view.ts";
import {
  chamberById,
  currentAffiliation,
  ds,
  factionOf,
  get,
  hasMemberData,
  personById,
  primaryMembership,
  refDate,
} from "./data.ts";
import { cabinetView } from "./organization-view.ts";

const currentRoles = (kind: Role["kind"]) =>
  ds.roles.filter(
    (r) => r.kind === kind && r.from <= refDate && (r.to === null || refDate <= r.to),
  );

const cabinetRoles = currentRoles("cabinet");
export const cabinet = cabinetView(cabinetRoles);
export const cabinetSourceIds = [...new Set(cabinetRoles.map((r) => r.sourceId))];

export const kokkaiChambers = ds.chambers.filter((c) => c.assemblyId === "kokkai");

const OFFICERS = ["議長", "副議長"];
/** 院の議長・副議長（仮議長など、ほかの役職があれば、そのあとに続ける） */
export const officersOf = (chamber: Chamber): Role[] => {
  const rank = (r: Role) => OFFICERS.indexOf(r.title) + 1 || 99;
  return currentRoles("chamber")
    .filter((r) => r.orgId === chamber.id)
    .sort((a, b) => rank(a) - rank(b));
};

/** 院の委員会と、その委員長・会長 */
export const committeesOf = (chamber: Chamber) =>
  ds.committees
    .filter((c) => c.chamberId === chamber.id)
    .map((committee) => ({
      committee,
      chairs: committeeRoles(committee).filter((r) => isCommitteeChair(r.title)),
    }));

/** 出すものがあるか（内閣と、両院の議員のデータ）。ないあいだは、入口を出さず、検索にも載せない */
export const hasOrganization = cabinetRoles.length > 0 && kokkaiChambers.every(hasMemberData);

/** 名前の横に書く院と会派（「衆・自民」）。在職が終わっている人は「元衆議院議員」 */
export function belonging(personId: string): { text: string; sourceId: string | null } {
  const m = primaryMembership(personId);
  const chamber = get(chamberById, m.chamberId);
  if (m.to !== null && m.to < refDate) return { text: `元${chamber.name}議員`, sourceId: null };
  const affiliation = currentAffiliation(m);
  return {
    text: `${chamber.name.slice(0, 1)}・${factionOf(m)?.shortName ?? "会派のデータなし"}`,
    sourceId: m.affiliations.find((a) => a.value && a.value === affiliation)?.sourceId ?? null,
  };
}

export const personOf = (personId: string) => get(personById, personId);
