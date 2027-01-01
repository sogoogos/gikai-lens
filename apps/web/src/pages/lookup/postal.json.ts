/**
 * 郵便番号 → 選挙区の対応表（静的ファイルとして出力）。
 * 入力した郵便番号を送らないため、全員に同じファイルを丸ごと配る（番号の一部で分けて配ると、その一部が伝わる）。
 */

import type { Membership } from "@gikai-lens/schema";
import type { APIRoute } from "astro";
import {
  byKana,
  currentAffiliation,
  currentMembers,
  dissolutionOf,
  ds,
  factionOf,
  get,
  hasMemberData,
  partiesOf,
  partyDataPending,
  partyListCheck,
  personById,
  prefByCode,
  resolveSource,
} from "../../lib/data.ts";
import { dissolutionText, dissolvedCardText } from "../../lib/dissolution.ts";
import { formatDate } from "../../lib/format.ts";
import { partyListCheckNote } from "../../lib/notes.ts";
import {
  encodePostalAreas,
  type PostalAreaInput,
  type PostalPayload,
  UNLISTED_TEXT,
} from "../../lib/postal-lookup.ts";
import { OFFICE_SOURCE_PREFIX } from "../../lib/source-groups.ts";
import { urls } from "../../lib/urls.ts";

export const GET: APIRoute = () => {
  const members: PostalPayload["members"] = [];
  const memberIndex = new Map<string, number>();
  const districtIndex = new Map<string, number>();
  const districts: PostalPayload["districts"] = [];

  // 区ごとの議員の在職。解散中の院は、解散したときの議員（解散中に参議院へ移った人は、衆議院の区では衆議院の在職で出す）
  const membersOf = new Map<string, Membership[]>();
  for (const chamber of ds.chambers) {
    for (const m of currentMembers(chamber)) {
      const d = m.districtId.value;
      if (d) membersOf.set(d, [...(membersOf.get(d) ?? []), m]);
    }
  }
  const memberSources: PostalPayload["memberSources"] = [];
  const memberSourceIndex = new Map<string, number>();
  const memberSourceIdx = (sourceId: string) => {
    const s = resolveSource(sourceId);
    const party = s.licenseId === "party-site";
    // 画像には発行者と取得日だけを書くので、同じものはまとめる
    const key = JSON.stringify([s.publisher, s.retrievedAt, party]);
    const existing = memberSourceIndex.get(key);
    if (existing !== undefined) return existing;
    memberSources.push({
      publisher: s.publisher,
      retrievedAt: s.retrievedAt,
      ...(party ? { party: true as const } : {}),
    });
    memberSourceIndex.set(key, memberSources.length - 1);
    return memberSources.length - 1;
  };
  const memberIdx = (m: Membership) => {
    const personId = m.personId;
    const existing = memberIndex.get(m.id);
    if (existing !== undefined) return existing;
    const p = get(personById, personId);
    const f = factionOf(m);
    const affiliation = currentAffiliation(m);
    const parties = partiesOf(personId, null);
    const unlisted = parties.length === 0 && partyListCheck !== null;
    const times = m.timesElected;
    const sourceIds = [
      p.name.sourceId,
      p.nameKana.sourceId,
      m.districtId.sourceId,
      times.sourceId,
      m.affiliations.find((a) => a.value === affiliation)?.sourceId,
      // 会派の名前（会派の一覧による）
      f?.sourceId,
      ...parties.map((x) => x.membership.sourceId),
    ].filter((id): id is string => id !== undefined);
    members.push({
      name: p.name.value ?? "データなし",
      kana: p.nameKana.value ?? "",
      faction: f?.shortName ?? "データなし",
      factionName: f?.name ?? "データなし",
      color: f?.colorToken ?? "neutral",
      party: partyDataPending
        ? "準備中"
        : unlisted
          ? UNLISTED_TEXT
          : parties.map((x) => x.party.name).join("・"),
      ...(unlisted ? { unlisted: true as const } : {}),
      times:
        times.value === null
          ? "データなし"
          : `${times.value}回${times.note ? `（${times.note}）` : ""}`,
      url: urls.member(p),
      src: [...new Set(sourceIds.map(memberSourceIdx))].sort((a, b) => a - b),
    });
    memberIndex.set(m.id, members.length - 1);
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
        .sort((a, b) => byKana(get(personById, a.personId), get(personById, b.personId)))
        .map(memberIdx),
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

  // 参議院の比例代表（全国）は郵便番号によらないので、対応表には入れず、人数だけを配る
  const national = ds.districts.find((d) => d.kind === "councillor-national-pr" && !d.abolished);
  const nationalChamber = ds.chambers.find((c) => c.id === national?.chamberId);
  const nationalMembers = nationalChamber
    ? currentMembers(nationalChamber).filter((m) => m.districtId.value === national?.id)
    : [];

  // 解散中の院（決定事項47②③）
  const dissolved: NonNullable<PostalPayload["dissolved"]> = ds.chambers.flatMap((chamber) => {
    const d = dissolutionOf(chamber);
    if (!d) return [];
    return [
      {
        chamber: chamber.name,
        notice: dissolutionText(chamber.name, d.date, "list"),
        card: dissolvedCardText(chamber.name, d.date),
        source: {
          title: d.source.title,
          publisher: d.source.publisher,
          url: d.source.url,
          retrievedAt: d.source.retrievedAt,
        },
      },
    ];
  });

  // 市区町村の条例（決定事項86）は、どの市区町村のものかを付けて配る
  const ordinancePlace = new Map(
    ds.postal.flatMap((t) =>
      t.areas
        .filter((a) => a.basis?.some((b) => b !== "census-town"))
        .map((a): [string, string] => [
          `${OFFICE_SOURCE_PREFIX}${a.municipalityCode}`,
          `${prefByCode.get(t.prefCode)?.name ?? ""} ${a.municipalityName}`,
        ]),
    ),
  );
  const sourceIds = [...new Set(ds.postal.flatMap((t) => [t.sourceId, ...t.districtSourceIds]))];
  const payload: PostalPayload = {
    v: 5,
    sources: sourceIds.map((id) => {
      const s = resolveSource(id);
      const place = ordinancePlace.get(id);
      return {
        title: s.title,
        url: s.url,
        retrievedAt: s.retrievedAt,
        ...(place ? { place } : {}),
      };
    }),
    districts,
    members,
    memberSources,
    ...(national && nationalChamber && hasMemberData(nationalChamber)
      ? {
          nationalPr: {
            chamber: nationalChamber.name,
            members: nationalMembers.length,
            src: [...new Set(nationalMembers.map((m) => memberSourceIdx(m.districtId.sourceId)))],
          },
        }
      : {}),
    ...(partyListCheck ? { partyCheck: partyListCheckNote(partyListCheck, formatDate) } : {}),
    ...(dissolved.length > 0 ? { dissolved } : {}),
    ...encodePostalAreas(areas),
  };
  return new Response(JSON.stringify(payload), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
