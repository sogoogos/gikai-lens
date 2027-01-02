import type { Dataset, Person } from "@gikai-lens/schema";
import { cabinetItems } from "./career.ts";
import {
  changesOfCommittee,
  changesOfFaction,
  changesOfParty,
  changesOfPerson,
} from "./changes.ts";
import {
  affiliationAt,
  currentFactions,
  currentMemberships,
  currentPartyMemberships,
  endedAtDissolution,
  memberDate,
} from "./dataset-helpers.ts";
import { electorsView, hasElectorCount } from "./electors.ts";
import { fundsOverview } from "./funds-overview.ts";
import { fundsSpread } from "./funds-spread.ts";
import { fundsContext, type MemberFunds, memberFunds, primaryChamberOf } from "./funds-view.ts";
import { type MemberRelatedFunds, relatedFundsByPerson } from "./related-funds.ts";

/** 委員会の長の役職か（委員会は委員長、調査会・審査会は会長。組織図にはこれだけを出す） */
export const isCommitteeChair = (title: string): boolean => title === "委員長" || title === "会長";

/** 世襲の登録を反映する前の値（登録のない議員は、このまま「データなし」） */
export const unregisteredHereditary = (sourceId: string): Person["hereditary"] => ({
  value: null,
  sourceId,
  note: "出典で確かめたものだけを載せる（まだ登録していない）",
});

/**
 * ページごとに「そのページが表示するデータ」を取り出す。
 * パイプラインがこれをハッシュし、変わったときだけ page-lastmod.json の更新日を進める
 * （sitemap の lastmod にビルド日時を入れないため）。
 *
 * 年齢のように基準日で変わる計算値は含めず、元のデータ（生年月日など）を含める。
 */
export function pageDataEntries(ds: Dataset, refDate: string): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const personById = new Map(ds.people.map((p) => [p.id, p]));
  const nameOf = (personId: string) => personById.get(personId)?.name.value ?? null;

  const chamberById = new Map(ds.chambers.map((c) => [c.id, c]));
  const fundsCtx = fundsContext(ds, refDate);
  const relatedOf = relatedFundsByPerson(ds, fundsCtx.year);
  // 世襲が「準備中」のあいだは、登録しても画面は変わらないので、登録を反映する前の値にする
  // （登録した晩に、見た目の変わらないページの更新日を進めない）
  const hereditaryPending = ds.lenses.some((l) => l.predicate === "hereditary" && l.pending);
  for (const chamber of ds.chambers) {
    // 政治資金の全体のまとめ（決定事項48）。出さない院・準備中は、ページがない
    const overview = fundsOverview(ds, fundsCtx, chamber, refDate);
    if (overview)
      out.set(`funds:${chamber.id}`, {
        overview,
        spread: fundsSpread(ds, fundsCtx, chamber, refDate, relatedOf),
        ...dissolutionData(chamber),
      });
    // 解散中は、解散したときの議員を、解散の日の所属で出す（決定事項47②）
    const asOf = memberDate(chamber, refDate);
    const current = currentMemberships(ds, chamber.id, asOf);
    const dissolution = dissolutionData(chamber);
    const moved = endedAtDissolution(ds, chamber).length;
    out.set(`chamber:${chamber.id}`, {
      chamber,
      factions: currentFactions(ds, chamber.id),
      lenses: ds.lenses.filter((l) => l.chamberIds.includes(chamber.id)),
      members: current.map((m) => {
        const p = personById.get(m.personId);
        return {
          membership: m,
          name: p?.name,
          nameKana: p?.nameKana,
          birthDate: p?.birthDate,
          gender: p?.gender,
          hereditary: hereditaryPending ? null : (p?.hereditary.value?.hasRelative ?? null),
          exBureaucrat: p?.exBureaucrat.value?.isExBureaucrat ?? null,
        };
      }),
    });

    const ev = electorsView(ds, chamber.id);
    const electors = ev && {
      asOf: ev.asOf,
      sourceId: ev.sourceId,
      districts: ev.districts.map((x) => [x.district.id, x.electors, x.seats]),
    };
    for (const d of ds.districts.filter((x) => x.chamberId === chamber.id)) {
      out.set(`district:${d.id}`, {
        district: d,
        members: current
          .filter((m) => m.districtId.value === d.id)
          .map((m) => ({ personId: m.personId, name: nameOf(m.personId) })),
        candidates: ds.candidateResults.filter((r) => r.districtId === d.id),
        // 有権者の数は、院の全部の区の分布と平均も出すので、院の分をまとめて入れる（なければ何も入れない）
        ...(electors && hasElectorCount(d) ? { electors } : {}),
        // 廃止された区のページも、選挙の結果の説明（「解散したときの議員」）が変わるので入れる
        ...dissolution,
      });
    }
    for (const f of ds.factions.filter((x) => x.chamberId === chamber.id)) {
      out.set(`faction:${f.id}`, {
        faction: f,
        members: current
          .filter((m) => affiliationAt(m, asOf)?.factionId === f.id)
          .map((m) => ({ personId: m.personId, name: nameOf(m.personId) })),
        ...changesData(changesOfFaction(ds.changes, f.id)),
        ...dissolution,
      });
    }
    // 選挙の結果（院の一覧と回ごとのページ）
    const elections = ds.elections
      .filter((e) => e.chamberId === chamber.id)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const resultsOf = (id: string) => ds.electionResults.filter((r) => r.electionId === id);
    /** 投票率のもとの数（あるときだけ入れる） */
    const turnoutData = (ids: string[]) => {
      const turnout = ds.electionTurnout.filter((t) => ids.includes(t.electionId));
      return turnout.length > 0 ? { turnout } : {};
    };
    // それより前の回の選挙の日（olderDates）は議員の経歴だけに使い、このページには出さないので除く
    const pastShown = () => {
      if (ds.pastElections?.chamberId !== chamber.id) return {};
      const { olderDates: _, ...past } = ds.pastElections;
      return { past };
    };
    out.set(`elections:${chamber.id}`, {
      elections,
      results: elections.map((e) => resultsOf(e.id)),
      ...turnoutData(elections.map((e) => e.id)),
      ...pastShown(),
    });
    elections.forEach((e, i) => {
      out.set(`election:${e.id}`, {
        election: e,
        results: resultsOf(e.id),
        ...turnoutData([e.id]),
        // 前後の回へのリンク
        prev: elections[i - 1]?.name ?? null,
        next: elections[i + 1]?.name ?? null,
      });
    });
    for (const c of ds.committees.filter((x) => x.chamberId === chamber.id)) {
      out.set(`committee:${c.id}`, {
        committee: c,
        roles: ds.roles
          .filter((r) => r.kind === "committee" && r.orgId === c.id)
          .map((r) => ({ ...r, name: nameOf(r.personId) })),
        ...changesData(changesOfCommittee(ds.changes, c.id)),
        ...dissolution,
        // 移った人の役職を載せていないことの断り書き（人数を書く）
        ...(moved > 0 ? { movedAtDissolution: moved } : {}),
      });
    }
  }

  // 政党交付金の一覧（決定事項75）
  if (ds.partySubsidies) out.set("party-subsidies", { partySubsidies: ds.partySubsidies });

  // 国会で出た言葉（決定事項78）：年のまとめと、月ごとのページ
  for (const y of ds.kokkaiWords?.years ?? []) {
    out.set(`kokkai-words:${y.year}`, { words: y, excluded: ds.kokkaiWords?.excluded });
    for (const m of y.months) out.set(`kokkai-words:${m.month}`, { month: m, entries: y.entries });
  }

  // 国会議員と人口（決定事項61）：議員の生年と、会派別の女性議員数、人口の表
  if (ds.population)
    out.set("population", {
      population: ds.population,
      chambers: ds.chambers.map((chamber) => ({
        chamberId: chamber.id,
        births: currentMemberships(ds, chamber.id, memberDate(chamber, refDate)).map((m) => {
          const p = personById.get(m.personId);
          return {
            personId: m.personId,
            birthDate: p?.birthDate.value ?? null,
            // 準備中（#162）の人がいるあいだは割合を出さないので、印が外れたら更新日を進める
            ...(p?.birthDate.pending ? { pending: true } : {}),
          };
        }),
        women: currentFactions(ds, chamber.id).map((f) => f.womenCount ?? null),
        ...dissolutionData(chamber),
      })),
    });

  // 同い年の国会議員（決定事項91）：議員の生まれた年と、席と一覧に出す氏名・会派・選挙区。
  // 会派の略称・色、ふりがな（一覧の並び）、選挙区の名前が変わっても、更新日を進める
  out.set("same-age", {
    chambers: ds.chambers
      .filter((c) => c.assemblyId === "kokkai")
      .map((chamber) => ({
        chamberId: chamber.id,
        members: currentMemberships(ds, chamber.id, memberDate(chamber, refDate)).map((m) => {
          const p = personById.get(m.personId);
          const factionId = affiliationAt(m, memberDate(chamber, refDate))?.factionId;
          const faction = ds.factions.find((f) => f.id === factionId);
          const district = ds.districts.find((d) => d.id === m.districtId.value);
          return {
            personId: m.personId,
            name: nameOf(m.personId),
            nameKana: p?.nameKana.value ?? null,
            born: p?.birthDate.value?.slice(0, 4) ?? null,
            ...(p?.birthDate.pending ? { pending: true } : {}),
            faction: faction ? [faction.shortName, faction.colorToken] : null,
            district: district ? [district.kind, district.name] : null,
          };
        }),
        ...dissolutionData(chamber),
      })),
  });

  // 国会と内閣の組織図（決定事項69）：内閣・議長など・委員長と会長・政党の代表者。
  // 出さないもの（ふつうの委員、役職を確かめた日）が変わっても、更新日は進めない
  const shownRoles = ds.roles.filter(
    (r) =>
      r.from <= refDate &&
      (r.to === null || refDate <= r.to) &&
      (r.kind !== "committee" || isCommitteeChair(r.title)),
  );
  if (shownRoles.length > 0) {
    const belongs = (personId: string) => {
      // 在職が2つ以上ある人は、新しい在職（ページに出すのと同じ）
      const m = ds.memberships
        .filter((x) => x.personId === personId)
        .sort((a, b) => (a.from < b.from ? 1 : -1))[0];
      const chamber = m && chamberById.get(m.chamberId);
      if (!m || !chamber) return null;
      const factionId = affiliationAt(m, memberDate(chamber, refDate))?.factionId;
      return {
        chamberId: chamber.id,
        serving: m.to === null || refDate <= m.to,
        faction: ds.factions.find((f) => f.id === factionId)?.shortName ?? null,
      };
    };
    out.set("organization", {
      roles: shownRoles.map((r) => ({
        kind: r.kind,
        title: r.title,
        orgId: r.orgId,
        sourceId: r.sourceId,
        personId: r.personId,
        name: nameOf(r.personId),
        ...belongs(r.personId),
      })),
      committees: ds.committees.map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
      parties: ds.parties.map((p) => ({
        id: p.id,
        name: p.name,
        leader: p.leader,
        // 一覧か代表者のページを読めていない党（決定事項70）には、代表者の行に断りを添える
        ...(p.listUnread ? { unread: true } : {}),
      })),
      chambers: ds.chambers.map((c) => ({ id: c.id, name: c.name, ...dissolutionData(c) })),
    });
  }

  // 解散中の院（政党・都道府県のページと地図は、院をまたいで出すので、まとめて入れる）
  const dissolved = ds.chambers.flatMap((c) =>
    c.dissolution ? [{ chamberId: c.id, ...c.dissolution }] : [],
  );
  const dissolvedChambers = dissolved.length > 0 ? { dissolved } : {};

  // 政党のページ：いまの所属議員（政党の一覧に載っている、在職中の議員。決定事項33）
  for (const party of ds.parties) {
    const inParty = new Set(
      ds.partyMemberships
        .filter((pm) => pm.partyId === party.id && pm.to === null) // いまの所属（currentPartyMemberships と同じ決め方）
        .map((pm) => pm.personId),
    );
    const members = ds.memberships
      .filter((m) => inParty.has(m.personId) && m.to === null)
      .map((m) => ({ personId: m.personId, chamberId: m.chamberId, name: nameOf(m.personId) }));
    // 解散中の院に、解散したときの議員がいる党だけ（そのページに断り書きを出す）
    const partyDissolved = dissolved.filter((x) =>
      currentMemberships(ds, x.chamberId, x.date).some((m) => inParty.has(m.personId)),
    );
    out.set(`party:${party.id}`, {
      party,
      members,
      // 政党交付金の欄（決定事項75）。資料の表にない党にも「載っていない」と出すので、年分が変われば更新日を進める
      ...(ds.partySubsidies
        ? {
            subsidy: {
              year: ds.partySubsidies.year,
              row: ds.partySubsidies.parties.find((x) => x.partyId === party.id) ?? null,
            },
          }
        : {}),
      ...changesData(changesOfParty(ds.changes, party.id)),
      ...(partyDissolved.length > 0 ? { dissolved: partyDissolved } : {}),
    });
  }

  for (const person of ds.people) {
    // 在職が2つ以上ある人（院を移った人など）は、ファイルから読んだときと順番が違っても同じ中身にする
    const memberships = ds.memberships
      .filter((m) => m.personId === person.id)
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const chamberId = primaryChamberOf(memberships);
    // 解散したときの議員のページ（「前衆議院議員」と断り書きを出す。決定事項47②）
    const primaryChamber = chamberId ? chamberById.get(chamberId) : undefined;
    const servingAtDissolution = memberships.some(
      (m) => m.chamberId === chamberId && m.to === null,
    );
    const districtIds = new Set(memberships.map((m) => m.districtId.value));
    const factionIds = new Set(
      memberships.flatMap((m) => m.affiliations.map((a) => a.value?.factionId)),
    );
    const roles = ds.roles.filter((r) => r.personId === person.id);
    out.set(`member:${person.id}`, {
      person: hereditaryPending
        ? { ...person, hereditary: unregisteredHereditary(person.birthDate.sourceId) }
        : person,
      // 「準備中」を外した日に、登録のない議員のページも「データなし」に変わるので、更新日を進める
      ...(hereditaryPending ? {} : { hereditaryShown: true }),
      memberships,
      // 政党の欄に出すもの（決定事項33）。政党を取り込む前は入れない（ページの更新日を進めない）
      ...partyPageData(ds, person.id, memberships),
      roles,
      // 数え直した日（checkedOn）は件数が変わらなくても進むので、ページの更新日には含めない
      speechStats: ds.speechStats
        .filter((s) => s.personId === person.id)
        .map(({ checkedOn: _, ...rest }) => rest),
      // 国会と内閣での経歴の、内閣での役職（決定事項90）。当選は memberships に入っている。役職のない人には入れない
      // （名簿を取り込んでも、その人のページのデータは変わらないので、更新日を進めない）
      ...cabinetPostsOf(ds, person.id),
      candidates: ds.candidateResults.filter((r) => r.personId === person.id),
      districts: ds.districts.filter((d) => districtIds.has(d.id)).map((d) => d.name),
      factions: ds.factions.filter((f) => factionIds.has(f.id)).map((f) => f.name),
      committees: ds.committees
        .filter((c) => roles.some((r) => r.orgId === c.id))
        .map((c) => c.name),
      // 政治資金の欄に出すもの。準備中のあいだは入れない（議員のデータは変わっていないので、更新日を進めない。
      // 数値か理由つきの「データなし」を出した日に進む）。読み取った日は数値が変わらなくても進むので含めない
      ...fundsPageData(
        chamberId ? memberFunds(fundsCtx, person.id, chamberId) : null,
        relatedOf?.(person.id) ?? null,
      ),
      ...changesData(changesOfPerson(ds.changes, person.id)),
      ...(servingAtDissolution ? dissolutionData(primaryChamber) : {}),
    });
  }

  // 地図（都道府県のタイル）と都道府県ごとのページ：その都道府県の選挙区と現職議員
  const districtMembers = new Map<
    string,
    { personId: string; name: string | null; factionId: string | null }[]
  >();
  for (const chamber of ds.chambers) {
    const asOf = memberDate(chamber, refDate);
    for (const m of currentMemberships(ds, chamber.id, asOf)) {
      const id = m.districtId.value;
      if (!id) continue;
      districtMembers.set(id, [
        ...(districtMembers.get(id) ?? []),
        {
          personId: m.personId,
          name: nameOf(m.personId),
          factionId: affiliationAt(m, asOf)?.factionId ?? null,
        },
      ]);
    }
  }
  for (const pref of ds.prefectures) {
    out.set(`prefecture:${pref.code}`, {
      prefecture: pref,
      districts: ds.districts
        .filter((d) => d.prefCodes.includes(pref.code) && !d.abolished)
        .map((d) => ({
          id: d.id,
          name: d.name,
          kind: d.kind,
          seats: d.seats.value,
          members: districtMembers.get(d.id) ?? [],
        })),
      ...dissolvedChambers,
    });
  }
  // 地図のタイルは、区ごとのいまの議員（氏名は四角の説明に出す）と会派の色を出すので、それも中身に入れる
  const factionById = new Map(ds.factions.map((f) => [f.id, f]));
  const memberOfDistrict = new Map<string, { personId: string; name: unknown; faction: unknown }>();
  for (const chamber of ds.chambers)
    for (const m of currentMemberships(ds, chamber.id, memberDate(chamber, refDate))) {
      if (!m.districtId.value) continue;
      const f = factionById.get(affiliationAt(m, memberDate(chamber, refDate))?.factionId ?? "");
      memberOfDistrict.set(m.districtId.value, {
        personId: m.personId,
        name: nameOf(m.personId),
        faction: f ? { id: f.id, shortName: f.shortName, colorToken: f.colorToken } : null,
      });
    }
  const mapData = ds.prefectures.map((p) => ({
    code: p.code,
    name: p.name,
    districts: ds.districts
      .filter((d) => d.prefCodes.includes(p.code) && !d.abolished)
      .map((d) => d.id),
    smdMembers: ds.districts
      .filter((d) => d.prefCodes.includes(p.code) && !d.abolished && d.kind === "single-member")
      .map((d) => ({ districtId: d.id, member: memberOfDistrict.get(d.id) ?? null })),
  }));
  // 解散していないときは、これまでと同じ中身にする（更新日を進めない）
  out.set("map", dissolved.length > 0 ? { prefectures: mapData, ...dissolvedChambers } : mapData);

  out.set("postal", ds.postal);
  return out;
}

/**
 * 解散中の院の、解散の日と出典（ページに断り書きを出す。決定事項47②）。解散していなければ何も入れない
 * （これまでと同じ中身にして、更新日を進めない）
 */
const dissolutionData = (chamber: Pick<Dataset["chambers"][number], "dissolution"> | undefined) =>
  chamber?.dissolution ? { dissolution: chamber.dissolution } : {};

/** ページに出す最近の変更。なければ何も入れない（記録を始めても、変更のないページの更新日を進めない） */
const changesData = (changes: Dataset["changes"]) => (changes.length > 0 ? { changes } : {});

/** キー順を固定した JSON（ハッシュ用） */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return v;
  });
}

/** 議員ページの経歴の、内閣での役職（ページの更新日用） */
function cabinetPostsOf(ds: Dataset, personId: string) {
  const items = ds.cabinetHistory ? cabinetItems(ds.cabinetHistory, personId) : [];
  return items.length > 0 ? { cabinetPosts: items } : {};
}

/** 議員ページの政治資金の欄の中身（ページの更新日用）。準備中なら何も入れない。読み取った日（checkedOn）は除く */
function fundsPageData(
  f: MemberFunds | null,
  related: MemberRelatedFunds | null,
): { funds?: unknown; relatedFunds?: unknown } {
  if (f === null || f.kind === "pending") return {};
  const withoutDate = <T extends { checkedOn: string }>({ checkedOn: _, ...report }: T) => report;
  const items = (xs: MemberRelatedFunds["own"]) =>
    xs.map((x) => ({ ...x, report: x.report && withoutDate(x.report) }));
  return {
    funds: f.kind === "report" ? { ...f, report: withoutDate(f.report) } : f,
    // ほかの国会議員関係政治団体は、出しているときだけ入れる（出すまで、ページの更新日を進めない）
    ...(related
      ? { relatedFunds: { ...related, own: items(related.own), groups: items(related.groups) } }
      : {}),
  };
}

/**
 * 議員ページの政党の欄に出すもの（決定事項33）。政党のデータがない（準備中）ときは何も入れない。
 * 政党のデータがあれば、記録がなくても空の記録を入れる（元議員のページが「準備中」から「データなし」に
 * 変わる日にも更新日が進むように）。どの政党の一覧にも載っていない在職中の議員は、そのことと調べた党の数を
 * 入れる。確かめた日は入れない（一覧を取り直すたびに、全員の更新日が進んでしまうため）
 */
function partyPageData(
  ds: Pick<Dataset, "parties" | "partyMemberships">,
  personId: string,
  memberships: Pick<Dataset["memberships"][number], "to">[],
) {
  if (ds.parties.length === 0) return {};
  const partyMemberships = ds.partyMemberships.filter((pm) => pm.personId === personId);
  const serving = memberships.some((m) => m.to === null);
  const listed = currentPartyMemberships(partyMemberships, personId).length > 0;
  const unread = ds.parties.filter((p) => p.listUnread).map((p) => p.id);
  return {
    partyMemberships,
    ...(serving && !listed
      ? {
          partyUnlisted: {
            parties: ds.parties.length,
            // 一覧を読めていない党（決定事項70）は、確かめた日を分けて書くので、付いた日と外れた日に更新日を進める
            ...(unread.length > 0 ? { unread } : {}),
          },
        }
      : {}),
  };
}
