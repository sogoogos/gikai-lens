import type { Dataset } from "@gikai-lens/schema";
import { currentMemberships, seatCountAt } from "./dataset-helpers.ts";
import { agreesWithElectedTerms, electedTermsOf, electedYearsOf } from "./elected-in.ts";
import { unexpectedCandidateChars } from "./elections.ts";
import { hasElectorCount } from "./electors.ts";
import { fundValuesProblems } from "./funds-view.ts";
import { relatedFundTargets } from "./related-funds.ts";

/** オブジェクトの中の sourceId をすべて集める */
function collectSourceIds(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const v of value) collectSourceIds(v, out);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "sourceId" && typeof v === "string") out.add(v);
      else if (k === "sourceIds" && Array.isArray(v)) {
        for (const id of v) if (typeof id === "string") out.add(id);
      } else collectSourceIds(v, out);
    }
  }
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const v of values) {
    if (seen.has(v)) dup.add(v);
    seen.add(v);
  }
  return [...dup];
}

/**
 * スキーマ検証（zod）の後に行う、ファイルをまたいだ整合性チェック。
 * 問題があればメッセージの配列を返す（空なら合格）。
 */
export function checkIntegrity(ds: Dataset, refDate: string): string[] {
  const errors: string[] = [];
  const err = (m: string) => errors.push(m);

  // --- ID の重複 ---
  const idSets: [string, string[]][] = [
    ["sources", ds.sources.map((x) => x.id)],
    ["assemblies", ds.assemblies.map((x) => x.id)],
    ["prefectures", ds.prefectures.map((x) => x.code)],
    ["chambers", ds.chambers.map((x) => x.id)],
    ["parties", ds.parties.map((x) => x.id)],
    ["elections", ds.elections.map((x) => x.id)],
    ["elections.slug", ds.elections.map((x) => `${x.chamberId}/${x.slug}`)],
    ["lenses", ds.lenses.map((x) => x.id)],
    ["factions", ds.factions.map((x) => x.id)],
    ["districts", ds.districts.map((x) => x.id)],
    ["committees", ds.committees.map((x) => x.id)],
    ["memberships", ds.memberships.map((x) => x.id)],
    ["people", ds.people.map((x) => x.id)],
    ["people.slug", ds.people.map((x) => x.slug)],
    ["roles", ds.roles.map((x) => x.id)],
    ["politicalOrganizations", ds.politicalOrganizations.map((x) => x.id)],
    ["relatedOrganizations", ds.relatedOrganizations.map((x) => x.id)],
    ["fundReports", ds.fundReports.map((x) => x.id)],
    ["fundReports.orgYear", ds.fundReports.map((x) => `${x.orgId}/${x.year}`)],
    ["relatedFundReports", ds.relatedFundReports.map((x) => x.id)],
    ["relatedFundReports.orgYear", ds.relatedFundReports.map((x) => `${x.orgId}/${x.year}`)],
  ];
  for (const [name, ids] of idSets) {
    for (const d of duplicates(ids)) err(`${name}: ID が重複 ${d}`);
  }

  // --- サンプルと実データの混在防止 ---
  for (const s of ds.sources) {
    const isSample = s.id.startsWith("src-sample-") || s.licenseId === "sample";
    if (
      ds.manifest.mode === "sample" &&
      !(s.id.startsWith("src-sample-") && s.licenseId === "sample")
    ) {
      err(`sample モードに実データの出典が混在: ${s.id}`);
    }
    if (ds.manifest.mode === "real" && isSample) {
      err(`real モードにサンプルの出典が混在: ${s.id}`);
    }
  }

  // --- 出典の参照 ---
  const sourceIds = new Set(ds.sources.map((s) => s.id));
  const used = new Set<string>();
  collectSourceIds(
    [
      ds.prefectures,
      ds.chambers,
      ds.parties,
      ds.partyMemberships,
      ds.elections,
      ds.electionResults,
      ds.electionTurnout,
      ds.candidateResults,
      ds.districts,
      ds.factions,
      ds.committees,
      ds.memberships,
      ds.people,
      ds.roles,
      ds.speechStats,
      ds.politicalOrganizations,
      ds.relatedOrganizations,
      ds.fundReports,
      ds.relatedFundReports,
      ds.population,
      ds.electors,
      ds.pastElections,
      ds.partySubsidies,
      ds.kokkaiWords,
      ds.cabinetHistory,
      ds.postal,
    ],
    used,
  );
  for (const t of ds.postal) for (const id of t.districtSourceIds) used.add(id);
  for (const p of ds.parties) for (const id of p.memberListSourceIds) used.add(id);
  if (ds.partySubsidies) used.add(ds.partySubsidies.breakdownSourceId);
  for (const p of ds.cabinetHistory?.posts ?? []) if (p.fromSourceId) used.add(p.fromSourceId);
  for (const id of used) if (!sourceIds.has(id)) err(`未登録の出典ID: ${id}`);
  for (const id of sourceIds) if (!used.has(id)) err(`どこからも使われていない出典: ${id}`);

  // --- エンティティ間の参照 ---
  const assemblyIds = new Set(ds.assemblies.map((x) => x.id));
  const chamberIds = new Set(ds.chambers.map((x) => x.id));
  const partyIds = new Set(ds.parties.map((x) => x.id));
  const personIds = new Set(ds.people.map((x) => x.id));
  // 発番済みの最大の番号より大きい ID があると、次に付ける ID が重なる
  for (const p of ds.people) {
    if (Number(p.id.slice(1)) > ds.manifest.lastPersonNumber)
      err(
        `person ${p.id}: manifest の lastPersonNumber（${ds.manifest.lastPersonNumber}）より大きい`,
      );
  }
  const factionById = new Map(ds.factions.map((x) => [x.id, x]));
  const districtById = new Map(ds.districts.map((x) => [x.id, x]));
  const committeeIds = new Set(ds.committees.map((x) => x.id));
  const electionIds = new Set(ds.elections.map((x) => x.id));

  for (const c of ds.chambers) {
    if (!assemblyIds.has(c.assemblyId)) err(`chamber ${c.id}: 議会 ${c.assemblyId} がない`);
  }
  for (const f of ds.factions) {
    if (!chamberIds.has(f.chamberId)) err(`faction ${f.id}: 院 ${f.chamberId} がない`);
    for (const p of f.partyIds) if (!partyIds.has(p)) err(`faction ${f.id}: 政党 ${p} がない`);
  }
  const prefCodes = new Set(ds.prefectures.map((x) => x.code));
  for (const d of ds.districts) {
    if (!chamberIds.has(d.chamberId)) err(`district ${d.id}: 院 ${d.chamberId} がない`);
    for (const p of d.prefCodes)
      if (!prefCodes.has(p)) err(`district ${d.id}: 都道府県 ${p} がない`);
    if (d.parentId !== null && !districtById.has(d.parentId)) {
      err(`district ${d.id}: 親 ${d.parentId} がない`);
    }
    // 廃止された区（過去の選挙の結果のためだけに置く）は、区域を持たない
    if (d.abolished && d.municipalities.value !== null)
      err(`district ${d.id}: 廃止された区に区域がある`);
    if (!d.abolished && d.validFrom === null) err(`district ${d.id}: いまの区割りの開始日がない`);
  }
  for (const y of ds.kokkaiWords?.years ?? []) {
    const entries = new Map(y.entries.map((e) => [e.word, e]));
    for (const d of duplicates(y.entries.map((e) => e.word)))
      err(`kokkaiWords: ${y.year}年の「${d}」が重複`);
    for (const p of [y.whole, ...y.months])
      for (const w of p.words) {
        const monthly = entries.get(w.word)?.monthly;
        const at = "month" in p ? monthly?.[Number(String(p.month).slice(5)) - 1] : undefined;
        if (!monthly) err(`kokkaiWords: 「${w.word}」の読みと月ごとの数がない`);
        else if (
          "month" in p
            ? at !== w.speeches
            : monthly.reduce<number>((n, k) => n + (k ?? 0), 0) !== w.speeches
        )
          err(`kokkaiWords: 「${w.word}」の月ごとの数が、発言の数と合わない`);
      }
    // まだ読んでいない月（null）は、どの言葉でも同じ
    const unread = new Set(
      y.entries.map((e) => e.monthly.map((n) => (n === null ? 1 : 0)).join("")),
    );
    if (unread.size > 1) err(`kokkaiWords: ${y.year}年の、まだ読んでいない月が言葉によって違う`);
  }
  if (ds.partySubsidies) {
    const rows = ds.partySubsidies.parties;
    for (const d of duplicates(rows.map((x) => x.name))) err(`partySubsidies: 党の名前が重複 ${d}`);
    for (const d of duplicates(rows.flatMap((x) => x.partyId ?? [])))
      err(`partySubsidies: 同じ政党に2つの行がある ${d}`);
    for (const x of rows)
      if (x.partyId !== null && !partyIds.has(x.partyId))
        err(`partySubsidies: 政党 ${x.partyId} がない`);
  }
  if (ds.cabinetHistory) {
    const { cabinets, posts } = ds.cabinetHistory;
    const personIds = new Set(ds.people.map((p) => p.id));
    const startOf = new Map(cabinets.map((c) => [c.id, c.startedOn]));
    for (const d of duplicates(cabinets.map((c) => c.id)))
      err(`cabinetHistory: 内閣の ID が重複 ${d}`);
    for (const [i, c] of cabinets.entries())
      if (i > 0 && (cabinets[i - 1]?.startedOn ?? "") > c.startedOn)
        err(`cabinetHistory: 内閣が始まった順でない（${c.name}）`);
    for (const p of posts) {
      const where = `cabinetHistory: ${p.personId} の ${p.cabinetId}`;
      const start = startOf.get(p.cabinetId);
      if (!personIds.has(p.personId)) err(`${where}：人がいない`);
      if (!start) err(`${where}：内閣がない`);
      // 就いた日は年月だけのことがあるので、書かれている桁まで比べる
      else if (p.from && p.from < start.slice(0, p.from.length))
        err(`${where}：就いた日が内閣の始まりより前`);
      if (p.to && p.to < (p.from ?? start ?? "")) err(`${where}：退いた日が就いた日より前`);
      if (p.basis === "speech" && !p.from) err(`${where}：会議録の役職に日付がない`);
    }
  }
  if (ds.pastElections) {
    const { chamberId, rounds } = ds.pastElections;
    if (!ds.chambers.some((c) => c.id === chamberId)) err(`pastElections: 院 ${chamberId} がない`);
    rounds.forEach((r, i) => {
      if (r.parties.reduce((n, p) => n + p.seats, 0) !== r.total)
        err(`pastElections: ${r.name}の党派別の合計が計（${r.total}）と合わない`);
      for (const d of duplicates(r.parties.map((p) => p.party)))
        err(`pastElections: ${r.name}に${d}が2回ある`);
      if (i > 0 && (rounds[i - 1]?.date ?? "") >= r.date) err("pastElections: 古い順でない");
      // 結果のページのある選挙と重なると、同じ回が2度出る
      if (ds.elections.some((e) => e.chamberId === chamberId && e.date <= r.date))
        err(`pastElections: ${r.name}より前か同じ日の選挙が elections にある`);
    });
  }
  if (ds.electors) {
    const seen = new Set<string>();
    for (const { districtId } of ds.electors.districts) {
      const d = districtById.get(districtId);
      if (!d) err(`electors: 選挙区 ${districtId} がない`);
      else if (!hasElectorCount(d)) err(`electors: ${districtId} は有権者の数を出す選挙区でない`);
      if (seen.has(districtId)) err(`electors: ${districtId} が2回ある`);
      seen.add(districtId);
    }
    // 一部の区だけだと、平均や分布が違うものになる
    for (const c of ds.chambers) {
      const all = ds.districts.filter((d) => d.chamberId === c.id && hasElectorCount(d));
      const n = all.filter((d) => seen.has(d.id)).length;
      if (n > 0 && n < all.length)
        err(`electors: ${c.name}の選挙区の一部（${n}/${all.length}）にしか有権者の数がない`);
    }
  }
  for (const c of ds.committees) {
    if (!chamberIds.has(c.chamberId)) err(`committee ${c.id}: 院 ${c.chamberId} がない`);
  }
  for (const e of ds.elections) {
    if (!chamberIds.has(e.chamberId)) err(`election ${e.id}: 院 ${e.chamberId} がない`);
  }
  for (const m of ds.memberships) {
    const where = `membership ${m.id}`;
    if (!personIds.has(m.personId)) err(`${where}: 人 ${m.personId} がない`);
    if (!chamberIds.has(m.chamberId)) err(`${where}: 院 ${m.chamberId} がない`);
    if (m.electionId !== null && !electionIds.has(m.electionId)) {
      err(`${where}: 選挙 ${m.electionId} がない`);
    }
    const d = m.districtId.value ? districtById.get(m.districtId.value) : undefined;
    if (m.districtId.value && !d) err(`${where}: 選挙区 ${m.districtId.value} がない`);
    if (d?.abolished && m.to === null) err(`${where}: 在職中なのに選挙区 ${d.id} が廃止された区`);
    if (d && d.chamberId !== m.chamberId) err(`${where}: 選挙区 ${d.id} が別の院`);
    for (const a of m.affiliations) {
      if (!a.value) continue;
      const f = factionById.get(a.value.factionId);
      if (!f) err(`${where}: 会派 ${a.value.factionId} がない`);
      else if (f.chamberId !== m.chamberId) err(`${where}: 会派 ${f.id} が別の院`);
    }
    // 当選した回（決定事項39）：当選回数と同じ数を古い順に。衆議院は総選挙の回次、参議院は年
    if (m.electedIn?.value) {
      const terms = electedTermsOf(m.electedIn.value).map((x) => x.term);
      const years = electedYearsOf(m.electedIn.value);
      const list = terms.length > 0 ? terms : years;
      if (terms.length > 0 && years.length > 0)
        err(`${where}: 当選した回に、総選挙の回次と年が混ざっている`);
      if (m.electedIn.value.length !== m.timesElected.value)
        err(`${where}: 当選した回の数が、当選回数 ${m.timesElected.value} と違う`);
      if (list.some((x, i) => i > 0 && x < (list[i - 1] as number)))
        err(`${where}: 当選した回が古い順になっていない`);
    }
    // 在職の終わり（決定事項35）：出典を必ず書き、会派の所属もその日までに終える（「〜現在」の所属が残らないように）
    if ((m.to !== null) !== (m.end !== undefined))
      err(`${where}: 在職の終わりの日と、その出典（end）がそろっていない`);
    if (m.to !== null) {
      if (m.to < m.from) err(`${where}: 在職の終わりの日が始まりの日より前`);
      for (const a of m.affiliations)
        if (a.value && (a.value.to === null || a.value.to > m.to))
          err(`${where}: 会派 ${a.value.factionId} の所属が、在職の終わり（${m.to}）より後に続く`);
    }
  }
  // いまの役職（終わりの日がないもの）は、その院で在職中の人だけ。内閣の役職は、どちらかの院で在職中の人だけ。
  // 党の代表者は、国会議員でなくてもよい
  const servingIn = new Set(
    ds.memberships
      .filter((m) => m.to === null)
      .flatMap((m) => [m.personId, `${m.personId}|${m.chamberId}`]),
  );
  const committeeChamber = new Map(ds.committees.map((c) => [c.id, c.chamberId]));
  for (const r of ds.roles) {
    if (r.to !== null || r.kind === "party") continue;
    const chamberId =
      r.kind === "chamber"
        ? r.orgId
        : r.kind === "committee"
          ? committeeChamber.get(r.orgId ?? "")
          : null;
    if (!servingIn.has(chamberId ? `${r.personId}|${chamberId}` : r.personId))
      err(`role ${r.id}: 在職が終わった人（${r.personId}）の役職が続いている`);
  }
  // 政党への所属（決定事項33）。同じ人・同じ政党のいまの所属（終わりの日がない）は1つだけ
  const partyKeys = new Set<string>();
  for (const pm of ds.partyMemberships) {
    const where = `party-membership ${pm.personId}/${pm.partyId}/${pm.from}`;
    if (!personIds.has(pm.personId)) err(`${where}: 人 ${pm.personId} がない`);
    if (!partyIds.has(pm.partyId)) err(`${where}: 政党 ${pm.partyId} がない`);
    if (pm.to !== null && pm.to < pm.from) err(`${where}: 終わりの日が始まりの日より前`);
    if (pm.to === null) {
      const key = `${pm.personId}|${pm.partyId}`;
      if (partyKeys.has(key)) err(`${where}: 同じ人・政党のいまの所属が2つある`);
      partyKeys.add(key);
    }
  }
  // 党の代表者（決定事項33。党の役職は代表者だけを載せる）。いまの党の役職は党ごとに1つで、肩書きが代表者と同じ
  // （代表者が代わったのに役職が閉じられていないと、政党のページで新しい代表者の名前が前の代表者のページへのリンクになる）
  const partyById = new Map(ds.parties.map((x) => [x.id, x]));
  const leaderRoles = new Map<string, number>();
  for (const r of ds.roles) {
    if (r.kind !== "party" || r.to !== null || r.orgId === null) continue;
    leaderRoles.set(r.orgId, (leaderRoles.get(r.orgId) ?? 0) + 1);
    const leader = partyById.get(r.orgId)?.leader.value;
    if (!leader) err(`role ${r.id}: 政党 ${r.orgId} の代表者がないのに、党の役職がある`);
    else if (leader.title !== r.title)
      err(
        `role ${r.id}: 肩書き「${r.title}」が政党 ${r.orgId} の代表者の肩書き「${leader.title}」と違う`,
      );
  }
  for (const [id, n] of leaderRoles)
    if (n > 1) err(`政党 ${id}: いまの党の役職（代表者）が ${n}人いる`);
  // 最近の変更（決定事項36）：人・院があること、日付が古い順で、資料の取得日より前でないこと、役職の書き方
  let lastChange = "";
  for (const c of ds.changes) {
    const where = `change ${c.date}/${c.kind}/${c.kind === "org" ? c.org.id : "personId" in c ? c.personId : c.chamberId}`;
    if ("personId" in c && c.personId !== null && !personIds.has(c.personId))
      err(`${where}: 人 ${c.personId} がない`);
    if (c.kind === "general-election" && !electionIds.has(c.electionId))
      err(`${where}: 選挙 ${c.electionId} がない`);
    if (c.kind === "dissolution" && c.dissolvedOn > c.date)
      err(`${where}: 解散の日 ${c.dissolvedOn} が、確かめた日より後`);
    if ("chamberId" in c && c.chamberId !== null && !chamberIds.has(c.chamberId))
      err(`${where}: 院 ${c.chamberId} がない`);
    if (c.date < lastChange) err(`${where}: 日付が古い順に並んでいない`);
    if (c.source.retrievedAt > c.date)
      err(`${where}: 資料の取得日 ${c.source.retrievedAt} より前の日付`);
    lastChange = c.date;
    if (c.kind === "party-leader" && c.from === c.to) err(`${where}: 代表者の肩書きの前と後が同じ`);
    if (c.kind !== "role") continue;
    if (c.from === c.to) err(`${where}: 役職の前と後が同じ`);
    if ((c.roleKind === "committee") !== (c.committee !== null))
      err(`${where}: 委員会の名前は、委員会の役職のときだけ書く`);
    if ((c.roleKind === "cabinet") !== (c.chamberId === null))
      err(`${where}: 院は、内閣の役職のときだけ書かない`);
  }
  const speechKeys = new Set<string>();
  for (const s of ds.speechStats) {
    const key = `${s.personId}|${s.chamberId}`;
    if (speechKeys.has(key)) err(`speech-stats ${s.personId}: 同じ議員・院の記録が2つある`);
    speechKeys.add(key);
    if (!ds.memberships.some((m) => m.personId === s.personId && m.chamberId === s.chamberId))
      err(`speech-stats ${s.personId}: ${s.chamberId} での在職がない`);
    for (const r of s.recent)
      if (r.date < s.period.from || r.date > s.period.to)
        err(`speech-stats ${s.personId}: 最近の会議の日付 ${r.date} が期間の外`);
    if (s.checkedOn < s.period.to)
      err(`speech-stats ${s.personId}: 数え直した日が数えた期間の終わりより前`);
    if (!personIds.has(s.personId)) err(`speech-stats ${s.personId}: 人がいない`);
    if (!chamberIds.has(s.chamberId)) err(`speech-stats ${s.personId}: 院 ${s.chamberId} がない`);
    if (s.period.from > s.period.to) err(`speech-stats ${s.personId}: 期間の始まりが終わりより後`);
  }
  // 議員の政治団体：人がいること、資金管理団体は1人に1つ、届出先の都道府県があること
  const fundOrgsOf = new Map<string, number>();
  for (const o of ds.politicalOrganizations) {
    if (!personIds.has(o.personId)) err(`politicalOrganization ${o.id}: 人 ${o.personId} がない`);
    if (o.kind === "fund-management")
      fundOrgsOf.set(o.personId, (fundOrgsOf.get(o.personId) ?? 0) + 1);
    if (o.filedWith.kind === "prefecture" && !prefCodes.has(o.filedWith.prefCode))
      err(`politicalOrganization ${o.id}: 届出先の都道府県 ${o.filedWith.prefCode} がない`);
  }
  for (const [personId, n] of fundOrgsOf)
    if (n > 1) err(`人 ${personId} の資金管理団体が ${n} つある（1人に1つ）`);
  // 議員に関係する政治団体：人がいること、届出先の都道府県があること、議員の立場は政策研究団体（第3号）だけに書くこと
  for (const o of ds.relatedOrganizations) {
    if (!personIds.has(o.personId)) err(`relatedOrganization ${o.id}: 人 ${o.personId} がない`);
    if (o.filedWith.kind === "prefecture" && !prefCodes.has(o.filedWith.prefCode))
      err(`relatedOrganization ${o.id}: 届出先の都道府県 ${o.filedWith.prefCode} がない`);
    if (o.categories.includes("3") !== (o.role !== undefined))
      err(`relatedOrganization ${o.id}: 区分3（政策研究団体）と議員の立場がそろっていない`);
  }
  // 収支報告書の読み取り結果：団体があり、人が団体の人と同じ。数値は照合が合ったもの（ok）だけ、ほかは理由を書く
  const orgById = new Map(ds.politicalOrganizations.map((o) => [o.id, o]));
  for (const r of ds.fundReports) {
    const org = orgById.get(r.orgId);
    if (!org) err(`fundReport ${r.id}: 団体 ${r.orgId} がない`);
    else if (org.personId !== r.personId)
      err(`fundReport ${r.id}: 人 ${r.personId} が団体の人 ${org.personId} と違う`);
  }
  const relatedIds = new Set(relatedFundTargets(ds).map((t) => t.id));
  for (const r of ds.relatedFundReports)
    if (!relatedIds.has(r.orgId)) err(`fundReport ${r.id}: 団体 ${r.orgId} がない`);
  for (const r of [...ds.fundReports, ...ds.relatedFundReports]) {
    if (r.status === "ok" && (!r.values || !r.pdf))
      err(`fundReport ${r.id}: 照合が合ったのに数値か報告書の情報がない`);
    // 載せる数値の内訳が報告書の合計と合っていること（画面の内訳の図の合計が、報告書の合計と食い違わないように）
    if (r.values)
      for (const p of fundValuesProblems(r.values))
        err(`fundReport ${r.id}: 内訳が合計と合わない：${p}`);
    if (r.status !== "ok" && r.values) err(`fundReport ${r.id}: 照合が合っていないのに数値がある`);
    if (r.status !== "ok" && !r.note) err(`fundReport ${r.id}: 照合が合っていない理由がない`);
    if ((r.status === "not-found" || r.status === "not-collected") && r.pdf)
      err(`fundReport ${r.id}: 報告書がないのに報告書の情報がある`);
  }
  for (const y of ds.manifest.fundsPublishedYears ?? [])
    if (!ds.fundReports.some((r) => r.year === y))
      err(`manifest: 政治資金を公開した年分 ${y} の読み取り結果がない`);
  for (const y of ds.manifest.relatedFundsPublishedYears ?? [])
    if (!ds.relatedFundReports.some((r) => r.year === y))
      err(`manifest: ほかの国会議員関係政治団体を公開した年分 ${y} の読み取り結果がない`);
  for (const r of ds.roles) {
    if (!personIds.has(r.personId)) err(`role ${r.id}: 人 ${r.personId} がない`);
    if (r.kind === "committee" && (r.orgId === null || !committeeIds.has(r.orgId))) {
      err(`role ${r.id}: 委員会 ${r.orgId} がない`);
    }
    if (r.kind === "party" && (r.orgId === null || !partyIds.has(r.orgId))) {
      err(`role ${r.id}: 政党 ${r.orgId} がない`);
    }
  }
  for (const l of ds.lenses) {
    for (const c of l.chamberIds) if (!chamberIds.has(c)) err(`lens ${l.id}: 院 ${c} がない`);
    // 「すべて」は院のトップ（議場ビュー）なので、準備中にできない
    if (l.predicate === "all" && l.pending)
      err(`lens ${l.id}: 「すべて」のレンズは準備中にできない`);
  }
  for (const c of ds.chambers) {
    const all = ds.lenses.filter((l) => l.predicate === "all" && l.chamberIds.includes(c.id));
    const hasAnyLens = ds.lenses.some((l) => l.chamberIds.includes(c.id));
    if (hasAnyLens && all.length !== 1) err(`chamber ${c.id}: 「すべて」レンズがちょうど1つ必要`);
  }
  for (const t of ds.postal) {
    if (!prefCodes.has(t.prefCode)) err(`postal/${t.prefCode}: 都道府県がない`);
    for (const a of t.areas) {
      const where = `postal/${t.prefCode} ${a.postalCode}`;
      if (!a.municipalityCode.startsWith(t.prefCode)) {
        err(`${where}: 市区町村コード ${a.municipalityCode} が都道府県 ${t.prefCode} のものでない`);
      }
      const kinds = new Map<string, number>();
      for (const d of a.districtIds) {
        const district = districtById.get(d);
        if (!district) err(`${where}: 選挙区 ${d} がない`);
        else if (district.abolished) err(`${where}: 選挙区 ${d} が廃止された区`);
        else kinds.set(district.kind, (kinds.get(district.kind) ?? 0) + 1);
      }
      // 候補が複数（同じ種類の選挙区が2つ以上）なら理由を書く。1つなら書かない
      const multiple = [...kinds.values()].some((n) => n > 1);
      if (multiple !== (a.ambiguity !== undefined)) {
        err(`${where}: 候補が複数${multiple ? "なのに理由がない" : "でないのに理由がある"}`);
      }
      // 決め方は、1つに決めたときだけ書く
      if (a.basis !== undefined && multiple) err(`${where}: 候補が複数なのに決め方がある`);
    }
  }

  // --- 選挙の党派別の結果 ---
  const electionById = new Map(ds.elections.map((e) => [e.id, e]));
  const KINDS: Record<string, string[]> = {
    "kokkai-shugiin": ["single-member", "pr-block"],
    "kokkai-sangiin": ["councillor-prefectural", "councillor-national-pr"],
  };
  const seenResult = new Set<string>();
  for (const r of ds.electionResults) {
    const e = electionById.get(r.electionId);
    const where = `election-results ${r.electionId} ${r.party} ${r.kind}`;
    if (!e) err(`${where}: 選挙がない`);
    else if (KINDS[e.chamberId] && !KINDS[e.chamberId]?.includes(r.kind)) {
      err(`${where}: この院の選挙区の種類ではない`);
    }
    const key = `${r.electionId}|${r.party}|${r.kind}`;
    if (seenResult.has(key)) err(`${where}: 重複`);
    seenResult.add(key);
  }

  // --- 投票率のもとの数 ---
  const seenTurnout = new Set<string>();
  const prefOrder = ds.prefectures.map((p) => p.code).join();
  for (const t of ds.electionTurnout) {
    const e = electionById.get(t.electionId);
    const where = `election-turnout ${t.electionId}`;
    if (!e) err(`${where}: 選挙がない`);
    else if (KINDS[e.chamberId] && !KINDS[e.chamberId]?.includes(t.kind))
      err(`${where}: この院の選挙区の種類ではない`);
    if (seenTurnout.has(t.electionId)) err(`${where}: 重複`);
    seenTurnout.add(t.electionId);
    if (t.prefectures.map((p) => p.prefCode).join() !== prefOrder)
      err(`${where}: 都道府県がそろっていないか、順が違う`);
    for (const key of ["electors", "voters"] as const) {
      const sum = t.prefectures.reduce((n, p) => n + p.counts[key], 0);
      if (sum !== t.national[key])
        err(
          `${where}: 都道府県の${key === "electors" ? "有権者数" : "投票者数"}の合計が全国と合わない`,
        );
    }
  }

  // --- 候補者ごとの結果 ---
  const winners = new Map<string, number>();
  const seenCandidate = new Set<string>();
  const linked = new Set<string>();
  // 同じ院の在職が2つあれば、新しいほうの記録でみる。総選挙のあと、議員個人のページができるまでは、いまの在職に
  // 当選した回がないので前の在職の記録を使うが、それより後の選挙は確かめられない（until）
  const electedTermsByPerson = new Map(
    [...ds.memberships]
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
      .flatMap((m) => {
        const terms = electedTermsOf(m.electedIn?.value);
        return terms.length > 0
          ? [[`${m.personId}|${m.chamberId}`, { terms, until: m.to }] as const]
          : [];
      }),
  );
  for (const r of ds.candidateResults) {
    const e = electionById.get(r.electionId);
    const d = districtById.get(r.districtId);
    const where = `candidate-results ${r.electionId} ${r.districtId} ${r.name}`;
    if (!e) err(`${where}: 選挙がない`);
    if (!d) err(`${where}: 選挙区がない`);
    else {
      if (e && d.chamberId !== e.chamberId) err(`${where}: 選挙区が選挙と別の院`);
      if (d.kind !== r.kind) err(`${where}: 選挙区の種類（${d.kind}）と違う`);
    }
    // 参議院の比例代表は、特定枠の人だけ得票数がない
    const votesRequired = r.kind === "single-member" || r.kind === "councillor-prefectural";
    if (votesRequired && r.votes === null) err(`${where}: 得票数がない`);
    if (r.kind === "pr-block" && r.votes !== null)
      err(`${where}: 衆議院の比例代表には得票数を書かない`);
    if ((r.kind === "pr-block" || r.kind === "councillor-national-pr") && !r.elected)
      err(`${where}: 比例代表は当選人だけを記録する`);
    if (r.substitute && (r.kind !== "councillor-prefectural" || !r.elected))
      err(`${where}: 補欠の印は、参議院の選挙区の当選人だけに付ける`);
    if (r.kind.startsWith("councillor-") && r.dualCandidacy)
      err(`${where}: 参議院に重複立候補はない`);
    // 比例復活の対応：比例代表の当選人の落選した小選挙区と、小選挙区の落選者の印
    if (r.lostInDistrictId !== undefined) {
      const ld = districtById.get(r.lostInDistrictId);
      if (r.kind !== "pr-block" || !r.dualCandidacy)
        err(`${where}: 落選した小選挙区は、比例復活の当選人だけに書く`);
      if (ld?.kind !== "single-member" || ld.parentId !== r.districtId)
        err(`${where}: 落選した小選挙区 ${r.lostInDistrictId} が、このブロックの小選挙区でない`);
      const losers = ds.candidateResults.filter(
        (x) =>
          x.electionId === r.electionId &&
          x.districtId === r.lostInDistrictId &&
          x.prWinner === true &&
          x.party === r.party,
      );
      if (losers.length === 0)
        err(`${where}: 落選した小選挙区に、比例代表で当選した落選者がいない`);
    }
    if (r.prWinner && (r.kind !== "single-member" || r.elected || !r.dualCandidacy))
      err(`${where}: 比例代表で当選した印は、重複立候補した小選挙区の落選者だけに付ける`);
    const odd = [
      ...unexpectedCandidateChars(r.name, "name"),
      ...unexpectedCandidateChars(r.party, "party"),
    ];
    if (odd.length > 0)
      err(
        `${r.electionId} ${r.districtId}: 候補者の名前か党派に入るはずのない字（${odd.join("・")}）がある（本名の括弧書きや年齢が混ざったか、読めなかった字がある）`,
      );
    const key = `${r.electionId}|${r.districtId}|${r.name}|${r.party}`;
    if (seenCandidate.has(key)) err(`${where}: 重複`);
    seenCandidate.add(key);
    if (r.personId !== null) {
      if (!personIds.has(r.personId)) err(`${where}: 人 ${r.personId} がない`);
      const lk = `${r.electionId}|${r.kind}|${r.personId}`;
      if (linked.has(lk))
        err(`${where}: ${r.personId} が同じ選挙・区分で2人の候補者にひも付いている`);
      linked.add(lk);
      // 衆議院のサイトの「当選した回」と食い違う候補者には結ばない（決定事項39）
      const known = electedTermsByPerson.get(`${r.personId}|${e?.chamberId}`);
      if (
        e &&
        known &&
        (known.until === null || e.date <= known.until) &&
        !agreesWithElectedTerms(r, Number(e.slug), known.terms)
      )
        err(`${where}: ${r.personId} の当選した回と食い違う`);
    }
    if (r.elected && !r.substitute)
      winners.set(
        `${r.electionId}|${r.districtId}`,
        (winners.get(`${r.electionId}|${r.districtId}`) ?? 0) + 1,
      );
  }
  // 定数は、いまの区割りで行われた回だけと比べる（比例代表のブロックの定数は変わってきた）
  const electionDate = new Map(ds.elections.map((e) => [e.id, e.date]));
  for (const [key, n] of winners) {
    const [eid = "", did = ""] = key.split("|");
    const d = districtById.get(did);
    const seats = d?.seats.value ?? null;
    const date = electionDate.get(eid) ?? "";
    const sameMap =
      d?.abolished || (d?.validFrom !== null && d?.validFrom !== undefined && date >= d.validFrom);
    if (d && seats !== null && sameMap && n > seats)
      err(`candidate-results ${key}: 当選 ${n}人が定数 ${seats} を超える`);
  }

  // --- 定数との整合 ---
  for (const c of ds.chambers) {
    const seats = seatCountAt(c, refDate);
    const current = currentMemberships(ds, c.id, refDate);
    if (!seats) {
      if (current.length > 0) err(`chamber ${c.id}: 基準日 ${refDate} の定数がない`);
      continue;
    }
    if (current.length > seats.total) {
      err(`chamber ${c.id}: 現員 ${current.length} が定数 ${seats.total} を超える`);
    }
    const perPerson = duplicates(current.map((m) => m.personId));
    for (const p of perPerson) err(`chamber ${c.id}: ${p} が同時に複数の在職記録を持つ`);
  }

  return errors;
}
