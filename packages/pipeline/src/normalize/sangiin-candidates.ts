/**
 * 参議院議員通常選挙の候補者ごとの結果を、サイトが読む形にし、議員と突き合わせる（docs/plan.md の決定事項72）。
 *
 * - 選挙区は候補者全員、比例代表は当選人だけを読む。比例代表には、その人の名前の得票数がある（特定枠の人はない）
 * - 参議院は3年ごとに半数を選ぶので、いまの議員は直近の2回で選ばれている。直近の2回の当選人は、その回・その区で
 *   当選した議員のうち名前の合う人と結ぶ
 * - それより前の回は、参議院のサイトの「当選した年」と合い、名前（分かれば読みも）が合う人が1人のときだけ結ぶ
 * - いまの選挙区にない区（合区の前の鳥取県・島根県・徳島県・高知県）は、廃止された区として置く
 * - どの回も、区ごとの当選人数と定数、党派ごとの得票数・当選人数を、党派別の表と照らし合わせる
 */
import { electedYearsOf, FULL_CANDIDATE_ROUNDS } from "@gikai-lens/core";
import type {
  CandidateResult,
  District,
  ElectionPartyResult,
  Membership,
  Person,
} from "@gikai-lens/schema";
import { PREFECTURES } from "../sources/koshoku/tables.ts";
import type {
  NationalPrWinners,
  PrefecturalCandidates,
} from "../sources/soumu-sangiin-candidates.ts";
import { comparableReading } from "../util/japanese-name.ts";
import { nameMatches, pastNameMatches } from "./candidates.ts";

export interface SangiinElectionCandidates {
  electionId: string;
  prefectural: PrefecturalCandidates;
  national: NationalPrWinners;
  sourceIds: { prefectural: string; national: string };
}

export interface SangiinCandidateResultsInput {
  /** 候補者ごとの表（どの順でもよい） */
  elections: SangiinElectionCandidates[];
  /** 選挙の日（ID ごと） */
  electionDates: ReadonlyMap<string, string>;
  /** 参議院のいまの選挙区 */
  districts: District[];
  /** 党派別の結果（すべての回） */
  partyResults: ElectionPartyResult[];
  people: Person[];
  /** 参議院の在職（いまの議員と、在職が終わった人） */
  memberships: Membership[];
}

export interface SangiinCandidateResultsOutput {
  /** 記録する行（直近の2回は選挙区の候補者全員。前の回は当選人と、いまの議員と結んだ落選者だけ） */
  candidateResults: CandidateResult[];
  abolishedDistricts: District[];
  /** 読んだ行の数（記録しない落選者を含む） */
  readRows: number;
  problems: string[];
  warnings: string[];
  /** 当選した年なのに、当選人の行と結べなかったもの（人が確かめる） */
  missing: string[];
  /** 夜間の PR のレポートに書いて、人が確かめるもの（取り込みは止めない） */
  review: string[];
}

/**
 * 名前だけでは確かめられず「その区で残った1人」として結んだもののうち、運営者が確かめた人
 * （2026-12-30。毎晩レポートに出さないため）
 */
const CONFIRMED_LEFTOVER: ReadonlySet<string> = new Set(["election-sangiin-27|m576"]);

/** 突き合わせのあいだだけ持つ、読み（記録しない） */
interface Row {
  r: CandidateResult;
  reading: string | null;
}

const OTHERS = "諸派";

/**
 * 総務省の党派別の表が、候補者の表と違う党派に入れて集計している人（候補者の表の党派のまま載せ、照らし合わせだけ合わせる）。
 * 第27回：候補者の表で日本保守党の埼玉県の候補者の得票数が、党派別の表では諸派に入っている
 * （日本保守党の計が、この1人の得票数だけ少なく、諸派の計が同じだけ多い。理由は資料からは分からない）
 */
const COUNTED_ELSEWHERE = [
  { electionId: "election-sangiin-27", district: "埼玉県", party: "日本保守党", countedAs: OTHERS },
] as const;

const countedElsewhere = (electionId: string, r: { district: string; party: string }) =>
  COUNTED_ELSEWHERE.find(
    (x) => x.electionId === electionId && x.district === r.district && x.party === r.party,
  )?.countedAs;

/** 1回分の表どうしの照らし合わせ（区ごとの当選人数、党派ごとの得票数・当選人数） */
function checkTotals(e: SangiinElectionCandidates, partyResults: ElectionPartyResult[]): string[] {
  const problems: string[] = [];
  for (const d of e.prefectural.districts) {
    const n = e.prefectural.rows.filter(
      (r) => r.district === d.district && r.elected && !r.substitute,
    ).length;
    if (n !== d.seats) problems.push(`${d.district}：当選人 ${n}人が定数 ${d.seats} と違う`);
  }
  const names = e.prefectural.districts.map((d) => d.district);
  if (new Set(names).size !== names.length) problems.push("同じ選挙区の見出しが2つある");
  const mine = partyResults.filter((r) => r.electionId === e.electionId);
  const summary = mine.filter((r) => r.kind === "councillor-prefectural");
  const known = new Set(summary.map((r) => r.party));
  const sums = new Map<string, { votes: number; elected: number }>();
  for (const r of e.prefectural.rows) {
    const party = countedElsewhere(e.electionId, r) ?? (known.has(r.party) ? r.party : OTHERS);
    const s = sums.get(party) ?? { votes: 0, elected: 0 };
    sums.set(party, {
      votes: s.votes + r.votes,
      elected: s.elected + (r.elected && !r.substitute ? 1 : 0),
    });
  }
  for (const party of sums.keys())
    if (!known.has(party)) problems.push(`候補者の党派「${party}」が党派別の表にない`);
  for (const r of summary) {
    const s = sums.get(r.party) ?? { votes: 0, elected: 0 };
    if (r.votes.value !== null && Math.abs(s.votes - r.votes.value) > 0.01)
      problems.push(
        `選挙区の得票数：${r.party} の候補者の合計 ${s.votes} が党派別の表の ${r.votes.value} と違う`,
      );
    const n = r.elected.value?.total.total;
    if (n !== undefined && s.elected !== n)
      problems.push(`選挙区の当選人：${r.party} が ${s.elected}人で、党派別の表の ${n}人と違う`);
  }
  const count = (party: string) => e.national.winners.filter((w) => w.party === party).length;
  for (const s of e.national.seats)
    if (count(s.party) !== s.seats)
      problems.push(
        `比例代表の当選人：${s.party} が ${count(s.party)}人で、表の当選人数 ${s.seats}人と違う`,
      );
  for (const r of mine) {
    const n = r.elected.value?.total.total;
    if (r.kind === "councillor-national-pr" && n !== undefined && count(r.party) !== n)
      problems.push(
        `比例代表の当選人：${r.party} が ${count(r.party)}人で、党派別の表の ${n}人と違う`,
      );
  }
  return problems;
}

/** 「鳥取県」「鳥取県・島根県」→ 都道府県。読めなければ null */
function prefecturesOf(name: string) {
  const prefs = name.split("・").map((n) => PREFECTURES.find((p) => p.name === n));
  return prefs.every((p) => p !== undefined) ? prefs : null;
}

export function buildSangiinCandidateResults(
  input: SangiinCandidateResultsInput,
): SangiinCandidateResultsOutput {
  const problems: string[] = [];
  const warnings: string[] = [];
  const dateOf = (id: string) => input.electionDates.get(id) ?? "";
  // 新しい回から（廃止された区の出典は、その区があった最後の回の資料）
  const elections = [...input.elections].sort((a, b) =>
    dateOf(a.electionId) < dateOf(b.electionId) ? 1 : -1,
  );
  const full = new Set(elections.slice(0, FULL_CANDIDATE_ROUNDS.sangiin).map((e) => e.electionId));
  const national = input.districts.find((d) => d.kind === "councillor-national-pr");
  const byName = new Map(
    input.districts
      .filter((d) => d.kind === "councillor-prefectural" && !d.abolished)
      .map((d) => [d.name, d]),
  );
  const abolished = new Map<string, District>();
  const districtOf = (e: SangiinElectionCandidates, name: string): District | undefined => {
    const full = `${name}選挙区`;
    const hit = byName.get(full) ?? abolished.get(full);
    if (hit) return hit;
    const prefs = prefecturesOf(name);
    const chamberId = national?.chamberId;
    if (!prefs || !chamberId) return undefined;
    const seats = e.prefectural.districts.find((d) => d.district === name)?.seats ?? null;
    const id = `sangiin-${prefs.map((p) => p.code).join("-")}`;
    const slug = prefs.map((p) => p.slug).join("-");
    if (input.districts.some((d) => d.id === id || d.slug === slug)) {
      problems.push(`廃止された区「${full}」の ID・URL 用の名前が、ほかの区と重なる`);
      return undefined;
    }
    const sourceId = e.sourceIds.prefectural;
    const created: District = {
      id,
      chamberId,
      slug,
      kind: "councillor-prefectural",
      name: full,
      prefCodes: prefs.map((p) => p.code),
      number: null,
      parentId: null,
      seats: {
        value: seats,
        sourceId,
        note: "この区があった最後の通常選挙で選んだ人数（3年ごとに半数を改選する）",
      },
      municipalities: { value: null, sourceId, note: "いまの選挙区にない区。区域は載せていない" },
      validFrom: null,
      validTo: null,
      abolished: true,
    };
    abolished.set(full, created);
    return created;
  };

  const rows: Row[] = [];
  for (const e of elections) {
    const where = (m: string) => `${e.electionId}：${m}`;
    problems.push(...checkTotals(e, input.partyResults).map(where));
    for (const c of e.prefectural.rows) {
      const d = districtOf(e, c.district);
      if (!d) {
        problems.push(where(`選挙区「${c.district}」が分からない`));
        continue;
      }
      const countedAs = countedElsewhere(e.electionId, c);
      rows.push({
        reading: c.reading,
        r: {
          electionId: e.electionId,
          districtId: d.id,
          kind: "councillor-prefectural",
          name: c.name,
          party: c.party,
          ...(countedAs ? { countedAs } : {}),
          status: c.status,
          votes: c.votes,
          elected: c.elected,
          ...(c.substitute ? { substitute: true as const } : {}),
          dualCandidacy: false,
          personId: null,
          ...(c.transcribed ? { transcribed: true as const } : {}),
          sourceId: e.sourceIds.prefectural,
          locator: c.locator,
        },
      });
    }
    for (const w of e.national.winners) {
      if (!national) {
        problems.push(where("比例代表の選挙区がない"));
        break;
      }
      rows.push({
        reading: null,
        r: {
          electionId: e.electionId,
          districtId: national.id,
          kind: "councillor-national-pr",
          name: w.name,
          party: w.party,
          status: null,
          votes: w.votes,
          elected: true,
          dualCandidacy: false,
          personId: null,
          ...(w.transcribed ? { transcribed: true as const } : {}),
          sourceId: e.sourceIds.national,
          locator: w.locator,
        },
      });
    }
  }

  const review: string[] = [];
  const missing = linkMembers(rows, full, input, dateOf, problems, warnings, review);
  return {
    candidateResults: rows
      .map((x) => x.r)
      .filter((r) => full.has(r.electionId) || r.elected || r.personId !== null),
    abolishedDistricts: [...abolished.values()],
    readRows: rows.length,
    problems,
    warnings,
    missing,
    review,
  };
}

/** 行に personId を書く。結べなかった当選を返す */
function linkMembers(
  rows: Row[],
  full: ReadonlySet<string>,
  input: SangiinCandidateResultsInput,
  dateOf: (id: string) => string,
  problems: string[],
  warnings: string[],
  review: string[],
): string[] {
  const personById = new Map(input.people.map((p) => [p.id, p]));
  // 同じ人の在職が2つあれば、新しいほう
  const memberOf = new Map(
    [...input.memberships].sort((a, b) => (a.from < b.from ? -1 : 1)).map((m) => [m.personId, m]),
  );

  // 直近の2回：その回・その区で当選した議員と、当選人を結ぶ
  const linkedMembership = new Set<string>();
  for (const { r, reading } of rows) {
    if (!full.has(r.electionId) || !r.elected) continue;
    const pool = input.memberships.filter(
      (m) => m.electionId === r.electionId && m.districtId.value === r.districtId,
    );
    const hits = pool.filter((m) => {
      const p = personById.get(m.personId);
      return p && nameMatches({ name: r.name, reading }, p);
    });
    const ids = [...new Set(hits.map((m) => m.personId))];
    if (ids.length === 1 && !linkedMembership.has(`${r.electionId}|${ids[0]}`)) {
      r.personId = ids[0] as string;
      linkedMembership.add(`${r.electionId}|${ids[0]}`);
    } else if (ids.length > 0)
      problems.push(`${r.electionId}：当選人「${r.name}」に当たる議員が1人に決まらない`);
  }
  // 名前の一部だけで届け出た人：その区で、結べていない当選人と議員が1人ずつなら、その人
  // （参議院のサイトに、その年に当選したと書かれている人だけ）
  for (const { r } of rows) {
    if (!full.has(r.electionId) || !r.elected || r.personId || r.substitute) continue;
    if (r.kind !== "councillor-prefectural") continue;
    const same = (x: Row) =>
      x.r.electionId === r.electionId && x.r.districtId === r.districtId && x.r.elected;
    const left = rows.filter((x) => same(x) && !x.r.personId && !x.r.substitute);
    const members = input.memberships.filter(
      (m) =>
        m.electionId === r.electionId &&
        m.districtId.value === r.districtId &&
        !linkedMembership.has(`${r.electionId}|${m.personId}`),
    );
    const m = members[0];
    if (left.length !== 1 || members.length !== 1 || !m) continue;
    const year = Number(dateOf(r.electionId).slice(0, 4));
    if (!electedYearsOf(m.electedIn?.value).includes(year)) continue;
    r.personId = m.personId;
    linkedMembership.add(`${r.electionId}|${m.personId}`);
    const text = `${r.electionId}：当選人「${r.name}」は、この区で残った1人の議員 ${m.personId} とした（名前だけでは確かめられない）`;
    warnings.push(text);
    if (!CONFIRMED_LEFTOVER.has(`${r.electionId}|${m.personId}`)) review.push(text);
  }
  for (const m of input.memberships) {
    if (!m.electionId || !full.has(m.electionId) || m.electedVia.value === "pr-replacement")
      continue;
    if (!linkedMembership.has(`${m.electionId}|${m.personId}`))
      // 参議院のサイトで氏名が変わったときなど。ほかの更新まで止めないように、知らせるだけにする
      review.push(
        `${m.electionId}：議員 ${m.personId}（${personById.get(m.personId)?.name.value ?? ""}）が、当選人の表にいない`,
      );
  }

  // それより前の回と、直近の2回の落選：当選した年・名前・読みで確かめる
  const wonIn = new Map<string, Set<string>>();
  for (const { r } of rows)
    if (r.personId) wonIn.set(r.personId, (wonIn.get(r.personId) ?? new Set()).add(r.districtId));
  const yearsOf = (id: string) => electedYearsOf(memberOf.get(id)?.electedIn?.value);
  const isHome = (m: Membership, r: CandidateResult) => m.districtId.value === r.districtId;
  const candidatesFor = ({ r, reading }: Row) => {
    const year = Number(dateOf(r.electionId).slice(0, 4));
    return [...memberOf.values()].filter((m) => {
      const p = personById.get(m.personId);
      const years = yearsOf(m.personId);
      if (!p || years.length === 0) return false;
      if (years.includes(year) !== r.elected) return false;
      const before = years.some((y) => y < year);
      if (r.status !== null && (r.status === "new") === before) return false;
      // 落選の行は、いまの議員が、いまの区か、当選したことのある区で立候補したときだけ
      if (!r.elected && (m.to !== null || (!isHome(m, r) && !wonIn.get(p.id)?.has(r.districtId))))
        return false;
      // 読みが同じなら、漢字の部分も合うか、当選した年と区が合う（姓の字が「斉」「斎」のように違うことがある）
      if (reading !== null)
        return (
          comparableReading(reading) === comparableReading(p.nameKana.value ?? "") &&
          (nameMatches({ name: r.name }, p) || (r.elected && isHome(m, r)))
        );
      // 当選の行は、当選した年も合っているので、かなを交ぜた名前（「架くう 太郎」など）も認める
      return r.elected ? nameMatches({ name: r.name }, p) : pastNameMatches(r.name, p);
    });
  };
  const settle = (targets: Row[]) => {
    const proposed = new Map<string, Row[]>();
    for (const x of targets) {
      const all = candidatesFor(x);
      // 同じ読みの議員が2人いるときは、いまの区が同じほう
      const hits = all.length > 1 ? all.filter((m) => isHome(m, x.r)) : all;
      if (all.length > 1 && hits.length !== 1)
        warnings.push(
          `${x.r.electionId}：「${x.r.name}」に合う議員が ${all.length}人いるので結ばない`,
        );
      if (hits.length !== 1) continue;
      const key = `${x.r.electionId}|${(hits[0] as Membership).personId}`;
      proposed.set(key, [...(proposed.get(key) ?? []), x]);
    }
    for (const [key, xs] of proposed) {
      const [electionId = "", personId = ""] = key.split("|");
      const taken = rows.some((x) => x.r.electionId === electionId && x.r.personId === personId);
      if (xs.length > 1 || taken) {
        warnings.push(`議員 ${personId}：${electionId} は合う候補者が2人以上いるので結ばない`);
        continue;
      }
      const r = (xs[0] as Row).r;
      r.personId = personId;
      if (r.elected) wonIn.set(personId, (wonIn.get(personId) ?? new Set()).add(r.districtId));
    }
  };
  settle(rows.filter((x) => x.r.elected && !x.r.personId));
  settle(rows.filter((x) => !x.r.elected));

  for (const { r } of rows)
    if (full.has(r.electionId) && r.elected && !r.personId)
      warnings.push(`${r.electionId}：当選人「${r.name}」に当たる議員がいない（辞職など）`);

  // 取り込んでいる回の年に当選しているのに、結べていない人（補欠選挙・繰上当選の年のこともある）
  const missing: string[] = [];
  const electionOfYear = new Map(
    input.elections.map((e) => [Number(dateOf(e.electionId).slice(0, 4)), e.electionId]),
  );
  for (const id of memberOf.keys())
    for (const y of yearsOf(id)) {
      const e = electionOfYear.get(y);
      const replaced = input.memberships.some(
        (m) => m.personId === id && m.electionId === e && m.electedVia.value === "pr-replacement",
      );
      if (e && !replaced && !rows.some((x) => x.r.electionId === e && x.r.personId === id))
        missing.push(`議員 ${id}：${y}年に当選しているが、${e} の当選人の行と結べていない`);
    }
  return missing;
}
