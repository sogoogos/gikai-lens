/**
 * 最近の変更（docs/plan.md の決定事項36）：前回のデータと今回のデータを比べて、公式の資料の変更を1件ずつ記録する。
 *
 * - 記録するのは、院の解散（決定事項47⑥）、総選挙のあとの議員への切り替え（1件だけ）、議員一覧に載った・外れた、会派の異動、委員会・院・内閣の役職、
 *   委員会・会派ができた・なくなった、政党の一覧に載った・載らなくなった、政党の代表者（決定事項45）だけ
 * - 日付は、取り込みで確かめた日。実際に変わった日は資料から分からないことが多い
 * - 出典の原本が前回と同じなのに値が変わったものは、公式の資料の変更ではない（取り込みの側の変更）。記録せずに知らせる。
 *   議会レンズ側の訂正は、docs/corrections/ に文で書く
 * - 初めて取り込んだ院の議員・役職、政党は、変更として数えない
 */
import type {
  Change,
  ChangeOrg,
  ChangeSource,
  Dataset,
  Election,
  Source,
} from "@gikai-lens/schema";
import { comparableName } from "../util/japanese-name.ts";

export type ChangeInput = Pick<
  Dataset,
  | "chambers"
  | "people"
  | "memberships"
  | "factions"
  | "committees"
  | "roles"
  | "sources"
  | "parties"
  | "partyMemberships"
>;

const ROLE_KINDS = ["committee", "chamber", "cabinet"] as const;
type RoleKind = (typeof ROLE_KINDS)[number];

const snapshot = (s: Source): ChangeSource => ({
  url: s.url,
  title: s.title,
  publisher: s.publisher,
  retrievedAt: s.retrievedAt,
  licenseId: s.licenseId,
});

export function recordChanges(
  prev: ChangeInput,
  next: ChangeInput,
  /** 取り込んだ日（YYYY-MM-DD） */
  date: string,
  /**
   * 総選挙のあとの議員に切り替えた晩は、その総選挙。その院の議員・会派・委員会・役職の変更は1つずつ書かずに、
   * 「切り替えた」の1件にする（決定事項47）
   */
  switchedTo: Pick<Election, "id" | "name" | "chamberId"> | null = null,
): { changes: Change[]; notes: string[] } {
  const switched = (chamberId: string | null) =>
    switchedTo !== null && chamberId === switchedTo.chamberId;
  const prevSources = new Map(prev.sources.map((s) => [s.id, s]));
  const nextSources = new Map(next.sources.map((s) => [s.id, s]));
  /** 今回の資料のうち、原本が前回と違うもの。同じなら（中身が変わっていないので）undefined */
  const renewed = (id: string | undefined): Source | undefined => {
    const s = id === undefined ? undefined : nextSources.get(id);
    const before = id === undefined ? undefined : prevSources.get(id);
    if (!s) return undefined;
    return before?.raw && s.raw && before.raw.sha256 === s.raw.sha256 ? undefined : s;
  };

  const name = new Map(
    [...prev.people, ...next.people].map((p) => [p.id, p.name.value ?? p.id] as const),
  );
  const kana = new Map(
    [...prev.people, ...next.people].map((p) => [p.id, p.nameKana.value ?? ""] as const),
  );
  const committees = new Map([...prev.committees, ...next.committees].map((c) => [c.id, c]));
  const factions = new Map([...prev.factions, ...next.factions].map((f) => [f.id, f]));
  const orgOf = (x: { id: string; name: string } | undefined, id: string): ChangeOrg => ({
    id,
    name: x?.name ?? id,
  });

  const changes: Change[] = [];
  /** 公式の資料の変更ではないもの（何が、どの資料で） */
  const ours: string[] = [];
  const add = (what: string, source: Source | undefined, make: (s: ChangeSource) => Change) => {
    if (source) changes.push(make(snapshot(source)));
    else ours.push(what);
  };

  // ---- 院の解散（決定事項47⑥）。解散したときの議員ごとには書かずに、院ごとに1件で書く ----
  for (const c of next.chambers) {
    const d = c.dissolution;
    if (!d || prev.chambers.find((x) => x.id === c.id)?.dissolution?.date === d.date) continue;
    add(`${c.name}の解散（${d.date}）`, nextSources.get(d.sourceId), (source) => ({
      kind: "dissolution",
      date,
      source,
      chamberId: c.id,
      dissolvedOn: d.date,
    }));
  }

  // ---- 議員一覧と会派 ----
  const open = (ds: ChangeInput) =>
    new Map(
      ds.memberships
        .filter((m) => m.to === null)
        .map((m) => [`${m.personId}|${m.chamberId}`, m] as const),
    );
  const before = open(prev);
  const after = open(next);
  /** 前回、その院の議員を取り込んでいたか */
  const hadMembers = new Set([...before.values()].map((m) => m.chamberId));
  if (switchedTo) {
    const listed = [...after.values()].find((m) => switched(m.chamberId));
    add(`${switchedTo.name}のあとの議員`, renewed(listed?.districtId.sourceId), (source) => ({
      kind: "general-election",
      date,
      source,
      chamberId: switchedTo.chamberId,
      electionId: switchedTo.id,
      electionName: switchedTo.name,
    }));
  }
  /** 今回、議員一覧から外れた人 → 一覧の出典 */
  const leftBy = new Map<string, Source | undefined>();
  /**
   * 衆議院の解散の日で終えた在職（解散中に参議院へ移った人。決定事項47）。一覧から外れたのではないので、在職の終わりと、
   * その院の役職がなくなったことは記録しない（「公式の資料の変更ではない」にも数えない）。解散は、院ごとに1件で書く
   */
  const dissolvedKeys = new Set<string>();
  for (const [key, m] of after) {
    if (!hadMembers.has(m.chamberId) || switched(m.chamberId)) continue;
    const old = before.get(key);
    const who = name.get(m.personId) ?? m.personId;
    if (!old) {
      add(`${who}：議員一覧に載った`, renewed(m.districtId.sourceId), (source) => ({
        kind: "member",
        date,
        source,
        chamberId: m.chamberId,
        personId: m.personId,
        change: "joined",
      }));
      continue;
    }
    const a = old.affiliations.at(-1);
    const b = m.affiliations.at(-1);
    if (!a?.value || !b?.value || a.value.factionId === b.value.factionId) continue;
    const from = orgOf(factions.get(a.value.factionId), a.value.factionId);
    const to = orgOf(factions.get(b.value.factionId), b.value.factionId);
    add(`${who}：会派 ${from.name} → ${to.name}`, renewed(b.sourceId), (source) => ({
      kind: "faction",
      date,
      source,
      chamberId: m.chamberId,
      personId: m.personId,
      from,
      to,
    }));
  }
  for (const [key, m] of before) {
    if (after.has(key)) continue;
    if (switched(m.chamberId)) {
      dissolvedKeys.add(key);
      continue;
    }
    // 終わりの日の出典（載っていないことを確かめた一覧か、運営者が登録した資料）
    const ended = next.memberships.find((x) => x.id === m.id);
    const dissolution = next.chambers.find((c) => c.id === m.chamberId)?.dissolution;
    if (
      dissolution &&
      ended?.to === dissolution.date &&
      ended.end?.sourceId === dissolution.sourceId
    ) {
      dissolvedKeys.add(key);
      continue;
    }
    const source = renewed(ended?.end?.sourceId ?? m.districtId.sourceId);
    leftBy.set(key, source);
    add(`${name.get(m.personId) ?? m.personId}：議員一覧から外れた`, source, (s) => ({
      kind: "member",
      date,
      source: s,
      chamberId: m.chamberId,
      personId: m.personId,
      change: "left",
    }));
  }

  // ---- 委員会・会派ができた・なくなった ----
  const orgs = [
    { orgKind: "committee" as const, a: prev.committees, b: next.committees },
    {
      orgKind: "faction" as const,
      // なくなった会派の記録（解散したときの在職の会派として残すもの）は、もうない会派として比べる
      a: prev.factions.filter((f) => f.validTo === null),
      b: next.factions.filter((f) => f.validTo === null),
    },
  ];
  for (const { orgKind, a, b } of orgs) {
    const had = new Set(a.map((x) => x.chamberId));
    const ids = (xs: typeof a) => new Set(xs.map((x) => x.id));
    const was = ids(a);
    const is = ids(b);
    const label = orgKind === "committee" ? "委員会" : "会派";
    const push = (x: (typeof a)[number], change: "added" | "removed") => {
      if (switched(x.chamberId)) return;
      // 出典は、委員会の一覧・会派の一覧（なくなったときも、今回の一覧に載っていないことが根拠）
      add(
        `${label}「${x.name}」が${change === "added" ? "できた" : "なくなった"}`,
        // 会派があるかどうかは、人数の表（女性議員数の出典）で決まる。参議院は、会派の名前の一覧とは別の資料
        renewed("womenCount" in x ? x.womenCount?.sourceId : undefined) ?? renewed(x.sourceId),
        (source) => ({
          kind: "org",
          date,
          source,
          chamberId: x.chamberId,
          orgKind,
          org: orgOf(x, x.id),
          change,
        }),
      );
    };
    for (const x of b) if (had.has(x.chamberId) && !was.has(x.id)) push(x, "added");
    for (const x of a) if (!is.has(x.id)) push(x, "removed");
  }

  // ---- 役職（党の代表者は、国会議員でない人もいるので、下の「政党」で記録する） ----
  type Role = ChangeInput["roles"][number];
  const tracked = (r: Role): r is Role & { kind: RoleKind } =>
    (ROLE_KINDS as readonly string[]).includes(r.kind);
  const chamberOf = (r: Role) =>
    r.kind === "committee"
      ? (committees.get(r.orgId ?? "")?.chamberId ?? null)
      : r.kind === "chamber"
        ? r.orgId
        : null;
  /**
   * 前回、委員会の役職を取り込んでいた院。総選挙のあとに切り替えてから名簿を取り込めるまでは、委員会だけがあって役職がない。
   * そのあと初めて載る役職を、1つずつ変更として書かない
   */
  const hadCommittees = new Set(
    prev.roles.filter((r) => r.kind === "committee").map((r) => chamberOf(r)),
  );
  /** 前回も、その役職の資料を取り込んでいたか（初めて取り込んだ院の分を、変更として数えない） */
  const comparable = (r: Role) => {
    const chamberId = chamberOf(r);
    if (r.kind === "committee") return chamberId !== null && hadCommittees.has(chamberId);
    if (r.kind === "chamber") return chamberId !== null && hadMembers.has(chamberId);
    // 内閣の役職は、その人の院の議員を前回も取り込んでいたとき
    return [...hadMembers].some(
      (c) => after.has(`${r.personId}|${c}`) || before.has(`${r.personId}|${c}`),
    );
  };
  const prevRoles = new Map(prev.roles.filter(tracked).map((r) => [r.id, r]));
  const nextRoles = new Map(next.roles.filter(tracked).map((r) => [r.id, r]));
  const roleChange = (
    r: Role & { kind: RoleKind },
    from: string | null,
    to: string | null,
    source: Source | undefined,
  ) => {
    const committee =
      r.kind === "committee" && r.orgId ? orgOf(committees.get(r.orgId), r.orgId) : null;
    add(
      `${name.get(r.personId) ?? r.personId}：${committee ? `${committee.name} ` : ""}${from ?? "（なし）"} → ${to ?? "（なし）"}`,
      source,
      (s) => ({
        kind: "role",
        date,
        source: s,
        chamberId: chamberOf(r),
        personId: r.personId,
        roleKind: r.kind,
        committee,
        from,
        to,
      }),
    );
  };
  for (const r of nextRoles.values()) {
    if (!comparable(r) || switched(chamberOf(r))) continue;
    const old = prevRoles.get(r.id);
    if (!old) roleChange(r, null, r.title, renewed(r.sourceId));
    else if (old.title !== r.title) roleChange(r, old.title, r.title, renewed(r.sourceId));
  }
  for (const r of prevRoles.values()) {
    if (nextRoles.has(r.id)) continue;
    const chamberId = chamberOf(r);
    if (switched(chamberId)) continue;
    if (chamberId !== null && dissolvedKeys.has(`${r.personId}|${chamberId}`)) continue;
    const departed =
      [...leftBy.keys()].some((key) => key.startsWith(`${r.personId}|`)) ||
      (switchedTo !== null && dissolvedKeys.has(`${r.personId}|${switchedTo.chamberId}`));
    // 内閣の役職は、議員一覧から外れると載せなくなるだけで、内閣の名簿から外れたとは限らないので、変更として書かない
    if (r.kind === "cabinet" && departed) continue;
    // 議員一覧から外れた人の委員会・院の役職は、名簿がまだ前のままでも外れたとみる。根拠は、名簿ではなく議員一覧
    const left = chamberId === null ? undefined : leftBy.get(`${r.personId}|${chamberId}`);
    // 委員会がなくなって名簿もなくなったときの根拠は、委員会の一覧
    const list = nextSources.has(r.sourceId ?? "")
      ? undefined
      : renewed(committees.get(r.orgId ?? "")?.sourceId);
    roleChange(r, r.title, null, left ?? renewed(r.sourceId) ?? list);
  }

  // ---- 政党（決定事項45）：前回も一覧を確かめていた党だけ。新しく足した党の分は、変更として数えない ----
  /**
   * 党のページは毎回どこかが変わるものがあるので、読んだ中身（一覧の人・代表者）が前回と同じなら、新しくなったとみない。
   * 運営者が見て登録した党（決定事項44）には原本がないので、確かめた日で比べる
   */
  const renewedParty = (id: string | undefined): Source | undefined => {
    const a = prevSources.get(id ?? "");
    const b = nextSources.get(id ?? "");
    const same =
      a?.raw && b?.raw
        ? a.raw.contentSha256 !== undefined && a.raw.contentSha256 === b.raw.contentSha256
        : a !== undefined && !a.raw && !b?.raw && a.retrievedAt === b?.retrievedAt;
    return same ? undefined : renewed(id);
  };
  const prevParties = new Map(prev.parties.map((p) => [p.id, p]));
  /** いまの議員 */
  const serving = new Set([...after.values()].map((m) => m.personId));
  const listedIn = (ds: ChangeInput, partyId: string) =>
    new Map(
      ds.partyMemberships
        .filter((pm) => pm.partyId === partyId && pm.to === null)
        .map((pm) => [pm.personId, pm] as const),
    );
  const leaderIn = (ds: ChangeInput, partyId: string) =>
    ds.roles.find((r) => r.kind === "party" && r.orgId === partyId && r.to === null)?.personId ??
    null;
  for (const p of next.parties) {
    const old = prevParties.get(p.id);
    if (!old) continue;
    const party = orgOf(p, p.id);
    const was = listedIn(prev, p.id);
    const is = listedIn(next, p.id);
    const push = (personId: string, sourceId: string, change: "listed" | "delisted") =>
      add(
        `${name.get(personId) ?? personId}：${p.name}の一覧に${change === "listed" ? "載った" : "載らなくなった"}`,
        renewedParty(sourceId),
        (source) => ({ kind: "party", date, source, personId, party, change }),
      );
    for (const [id, pm] of is) {
      // 総選挙で新しく議員になった人が、国会議員の一覧に載るのは当たり前なので、切り替えた晩は1人ずつ書かない
      const newcomer =
        switchedTo !== null &&
        after.has(`${id}|${switchedTo.chamberId}`) &&
        ![...before.values()].some((m) => m.personId === id);
      if (!was.has(id) && !newcomer) push(id, pm.sourceId, "listed");
    }
    for (const id of was.keys()) {
      // 議員でなくなった人が国会議員の一覧から外れるのは当たり前で、離党と読み違えられるので書かない
      if (is.has(id) || !serving.has(id)) continue;
      const ended = next.partyMemberships
        .filter((pm) => pm.partyId === p.id && pm.personId === id && pm.to !== null)
        .sort((x, y) => ((x.to ?? "") < (y.to ?? "") ? 1 : -1))[0];
      // 一覧を読めない党の所属を、ほかの党の一覧に載ったので終わらせた人（決定事項83）。この党の一覧に載っていないことは
      // 確かめていないので「載らなくなった」と書かない（ほかの党の一覧に載ったことは、その党の変更に出る）
      if (ended && p.listUnread && !p.memberListSourceIds.includes(ended.sourceId)) continue;
      push(id, ended?.sourceId ?? was.get(id)?.sourceId ?? "", "delisted");
    }

    // 代表者。同じ人かは、どちらも議員に当たっていれば人で、そうでなければ氏名（空白と字体の違いは除く）で決める
    const a = old.leader.value;
    const b = p.leader.value;
    if (!a || !b) continue;
    const from = leaderIn(prev, p.id);
    const to = leaderIn(next, p.id);
    const same = from && to ? from === to : comparableName(a.name) === comparableName(b.name);
    if (same && a.title === b.title) continue;
    const source = renewedParty(p.leader.sourceId);
    const leader = (
      x: { title: string; name: string },
      personId: string | null,
      titles: { from: string | null; to: string | null },
    ) =>
      add(
        `${p.name}の代表者 ${x.name}：${titles.from ?? "（なし）"} → ${titles.to ?? "（なし）"}`,
        source,
        (s) => ({
          kind: "party-leader",
          date,
          source: s,
          personId,
          name: x.name,
          party,
          ...titles,
        }),
      );
    if (same) leader(b, to, { from: a.title, to: b.title });
    else {
      leader(b, to, { from: null, to: b.title });
      leader(a, from, { from: a.title, to: null });
    }
  }

  // 並び：院（内閣、政党は最後）→ 種類 → 委員会・政党の並び → 五十音。順位や評価にならないように、件数などでは並べない
  const chamberOrder = new Map(next.chambers.map((c, i) => [c.id, i]));
  const committeeOrder = new Map([...committees.keys()].map((id, i) => [id, i]));
  const kindOrder = {
    dissolution: 0,
    "general-election": 1,
    member: 2,
    org: 3,
    faction: 4,
    role: 5,
  } as const;
  const partyOrder = new Map(next.parties.map((p, i) => [p.id, i]));
  const orderOf = (x: { from: string | null; to: string | null }) =>
    x.from === null ? 0 : x.to === null ? 1 : 2;
  const partyKey = (c: Extract<Change, { kind: "party" | "party-leader" }>) => [
    100,
    partyOrder.get(c.party.id) ?? 999,
    c.kind === "party" ? 0 : 1,
    c.kind === "party" ? (c.change === "listed" ? 0 : 1) : orderOf(c),
    0,
    c.personId === null ? "" : (kana.get(c.personId) ?? ""),
    c.personId ?? (c.kind === "party-leader" ? c.name : ""),
  ];
  const keyOf = (c: Change): (number | string)[] => {
    if (c.kind === "party" || c.kind === "party-leader") return partyKey(c);
    if (c.kind === "dissolution" || c.kind === "general-election")
      return [chamberOrder.get(c.chamberId) ?? 98, kindOrder[c.kind], 0, 0, 0, "", ""];
    return [
      c.chamberId === null ? 99 : (chamberOrder.get(c.chamberId) ?? 98),
      kindOrder[c.kind],
      c.kind === "role" ? ROLE_KINDS.indexOf(c.roleKind) : 0,
      c.kind === "role" && c.committee ? (committeeOrder.get(c.committee.id) ?? 999) : 0,
      c.kind === "role" ? orderOf(c) : 0,
      c.kind === "org" ? c.org.id : (kana.get(c.personId) ?? ""),
      c.kind === "org" ? "" : c.personId,
    ];
  };
  changes.sort((x, y) => {
    const [a, b] = [keyOf(x), keyOf(y)];
    for (let i = 0; i < a.length; i++) {
      const p = a[i] as number | string;
      const q = b[i] as number | string;
      if (p !== q) return p < q ? -1 : 1;
    }
    return 0;
  });

  const notes =
    ours.length > 0
      ? [
          `出典の原本が前回と同じなのに変わったものが ${ours.length}件ある（${ours.slice(0, 5).join("、")}${ours.length > 5 ? " ほか" : ""}）。公式の資料の変更ではないので、「最近の変更」に載せていない。議会レンズ側の誤りを直したものなら、docs/corrections/ に訂正を書く`,
        ]
      : [];
  return { changes, notes };
}
