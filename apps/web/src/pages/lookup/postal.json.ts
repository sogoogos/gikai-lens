/**
 * 郵便番号 → 選挙区の対応表（静的ファイルとして出力）。
 * 入力した郵便番号を送らないため、全員に同じファイルを丸ごと配る（番号の一部で分けて配ると、その一部が伝わる）。
 */
import type { APIRoute } from "astro";
import {
  byKana,
  currentMembers,
  ds,
  factionOf,
  get,
  hasMemberData,
  personById,
  prefByCode,
  primaryMembership,
  resolveSource,
} from "../../lib/data.ts";
import {
  encodePostalAreas,
  type PostalAreaInput,
  type PostalPayload,
} from "../../lib/postal-lookup.ts";
import { urls } from "../../lib/urls.ts";

export const GET: APIRoute = () => {
  const members: PostalPayload["members"] = [];
  const memberIndex = new Map<string, number>();
  const districtIndex = new Map<string, number>();
  const districts: PostalPayload["districts"] = [];

  const membersOf = new Map<string, string[]>();
  for (const chamber of ds.chambers) {
    for (const m of currentMembers(chamber)) {
      const d = m.districtId.value;
      if (d) membersOf.set(d, [...(membersOf.get(d) ?? []), m.personId]);
    }
  }
  const memberIdx = (personId: string) => {
    const existing = memberIndex.get(personId);
    if (existing !== undefined) return existing;
    const p = get(personById, personId);
    const f = factionOf(primaryMembership(personId));
    members.push({
      name: p.name.value ?? "データなし",
      kana: p.nameKana.value ?? "",
      faction: f?.shortName ?? "データなし",
      color: f?.colorToken ?? "neutral",
      url: urls.member(p),
    });
    memberIndex.set(personId, members.length - 1);
    return members.length - 1;
  };
  const districtIdx = (id: string) => {
    const existing = districtIndex.get(id);
    if (existing !== undefined) return existing;
    const d = ds.districts.find((x) => x.id === id);
    if (!d) throw new Error(`選挙区がない: ${id}`);
    const chamber = ds.chambers.find((c) => c.id === d.chamberId);
    districts.push({
      name: d.name,
      kind: d.kind,
      chamber: chamber?.name ?? "",
      url: urls.district(d),
      members: (membersOf.get(d.id) ?? [])
        .map((pid) => get(personById, pid))
        .sort(byKana)
        .map((p) => memberIdx(p.id)),
      ...(chamber && !hasMemberData(chamber) ? { pending: true as const } : {}),
    });
    districtIndex.set(id, districts.length - 1);
    return districts.length - 1;
  };

  const areas: PostalAreaInput[] = ds.postal.flatMap((t) => {
    const pref = prefByCode.get(t.prefCode)?.name ?? "";
    return t.areas.map((a) => ({
      postal: a.postalCode,
      place: `${pref} ${a.municipalityName}`,
      town: a.townName,
      districts: a.districtIds.map(districtIdx),
      ambiguity: a.ambiguity,
      basis: a.basis,
    }));
  });

  const sourceIds = [...new Set(ds.postal.flatMap((t) => [t.sourceId, ...t.districtSourceIds]))];
  const payload: PostalPayload = {
    v: 4,
    sources: sourceIds.map((id) => {
      const s = resolveSource(id);
      return { title: s.title, url: s.url, retrievedAt: s.retrievedAt };
    }),
    districts,
    members,
    ...encodePostalAreas(areas),
  };
  return new Response(JSON.stringify(payload), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
