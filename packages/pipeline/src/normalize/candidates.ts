/**
 * 衆議院議員総選挙の候補者ごとの結果を、サイトが読む形にし、議員と突き合わせる（docs/plan.md の決定事項16・25・26）。
 *
 * - 小選挙区は候補者全員、比例代表は当選人だけを記録する（届出の名前・党派・得票数・当落・新前元・重複立候補）
 * - 直近の回の議員との突き合わせ：小選挙区の当選人は、その区の議員（同じ選挙で当選）と、比例代表の当選人は、
 *   そのブロックの議員（同じ選挙で当選）のうち名前の合う人と。名前は、届出の名前と議員の氏名・ふりがなで比べる
 *   （届出の名前は、ひらがなの通称を含むことがあるので、姓・名ごとに、漢字の部分は氏名に、かなの部分はふりがなに合うかを見る）。
 *   合う人がちょうど1人でなければ止める
 * - 比例代表の議員が比例復活（小選挙区で落選した重複立候補者）かどうかを、直近の回の比例代表の当選人の表から決める
 * - 過去の回：区は同じ名前のいまの区に結ぶ。いまの区割りにない区は、廃止された区として置く（決定事項25）。
 *   議員とは、確かなときだけ結ぶ（決定事項26。linkPastResults）
 * - どの回も、党派ごとの得票数・当選人数を、党派別の表と照らし合わせる
 */
import { agreesWithElectedTerms, electedTermsOf } from "@gikai-lens/core";
import type {
  CandidateResult,
  District,
  ElectionPartyResult,
  Membership,
  Person,
} from "@gikai-lens/schema";
import { PREFECTURES } from "../sources/koshoku/tables.ts";
import type { PrWinnerRow, SingleMemberCandidateRow } from "../sources/soumu-candidates.ts";
import {
  comparableName,
  comparableReading,
  isKanaChar,
  toHiragana,
} from "../util/japanese-name.ts";

const strip = comparableName;

/** 姓と名（空白で分かれていれば） */
const partsOf = (s: string) => s.trim().split(/[ 　]+/);

/**
 * 届出の名前の一部（姓・名、または全体）が、氏名・ふりがなの同じ部分と合うか。
 * 漢字などの部分は氏名に、かなの部分はふりがなに、順に含まれ、最初の部分はその先頭から、最後の部分はその末尾まで
 * （「架空 健」が「架空 健二」に合わないように）
 */
function partMatches(c: string, pn: string, pk: string): boolean {
  if (c === pn) return true;
  const runs: { kana: boolean; text: string }[] = [];
  for (const ch of c) {
    const kana = isKanaChar(ch);
    const last = runs.at(-1);
    if (last && last.kana === kana) last.text += ch;
    else runs.push({ kana, text: ch });
  }
  let inName = 0;
  let inKana = 0;
  for (const [i, r] of runs.entries()) {
    const target = r.kana ? pk : pn;
    const t = r.kana ? toHiragana(r.text) : r.text;
    const from = r.kana ? inKana : inName;
    // 最初の部分は先頭で、最後の部分は末尾で比べる（同じ字が前にもある「美奈美」の「美」など）。間の部分は前から探す
    let at: number;
    if (i === 0 && i === runs.length - 1) at = target === t ? 0 : -1;
    else if (i === 0) at = target.startsWith(t) ? 0 : -1;
    else if (i === runs.length - 1)
      at = target.endsWith(t) && target.length - t.length >= from ? target.length - t.length : -1;
    else at = target.indexOf(t, from);
    if (at < 0) return false;
    if (r.kana) inKana = at + t.length;
    else inName = at + t.length;
  }
  return true;
}

/**
 * 届出の名前（と、読めればその読み）が、議員の氏名・ふりがなと合うか。
 * 氏名と同じ、読みがふりがなと同じ、または姓・名ごとに、届出の漢字などの部分が氏名に、かなの部分がふりがなに合う
 * （どちらかが姓と名に分かれていなければ、名前全体で比べる）
 */
export function nameMatches(
  candidate: { name: string; reading?: string | null },
  person: Pick<Person, "name" | "nameKana">,
): boolean {
  const name = person.name.value ?? "";
  const kana = person.nameKana.value ?? "";
  const n = strip(candidate.name);
  const pn = strip(name);
  const pk = toHiragana(strip(kana));
  if (!pn || !pk) return false;
  if (n === pn) return true;
  if (candidate.reading && toHiragana(strip(candidate.reading)) === pk) return true;
  const cParts = partsOf(candidate.name);
  const nParts = partsOf(name);
  const kParts = partsOf(kana);
  if (cParts.length === 2 && nParts.length === 2 && kParts.length === 2)
    return cParts.every((c, i) =>
      partMatches(strip(c), strip(nParts[i] as string), toHiragana(strip(kParts[i] as string))),
    );
  return partMatches(n, pn, pk);
}

/**
 * ルビのない過去の行の名前の比べ方（決定事項26・#104）：名前全体が氏名と同じか、姓と名に分かれていて、
 * それぞれが氏名の同じ部分と同じか、全部かなで、ふりがなの同じ部分と同じ（長音の書き方の違いは同じとみる）ときだけ合う。
 * nameMatches の、部分の前後だけを見る比べ方（「かくう太郎」が「架空 健太郎」に合う、など）は使わない
 */
export function pastNameMatches(
  candidateName: string,
  person: Pick<Person, "name" | "nameKana">,
): boolean {
  const name = person.name.value ?? "";
  const kana = person.nameKana.value ?? "";
  if (!strip(name) || !strip(kana)) return false;
  if (strip(candidateName) === strip(name)) return true;
  const cParts = partsOf(candidateName);
  const nParts = partsOf(name);
  const kParts = partsOf(kana);
  if (cParts.length !== 2 || nParts.length !== 2 || kParts.length !== 2) return false;
  return cParts.every((c, i) => {
    const part = strip(c);
    if (part === strip(nParts[i] as string)) return true;
    return (
      [...part].every(isKanaChar) &&
      comparableReading(part) === comparableReading(kParts[i] as string)
    );
  });
}

/**
 * 党派別の表での名前。候補者の表の括弧書きは、党派別の表にある党派（第46回の「（自由民主党）」など）はその党派に、
 * 無所属は「無所属」に、ほかは「諸派」にまとめて集計されている
 */
export function partyInSummary(party: string, summary: ReadonlySet<string> = new Set()): string {
  const m = /^（(.+)）$/.exec(party);
  if (!m) return party;
  const inner = m[1] as string;
  if (inner === "無所属") return "無所属";
  return summary.has(inner) && inner !== "諸派" ? inner : "諸派";
}

/** 姓か名が同じか（空白で分かれていなければ、先頭か末尾の2字以上が同じか） */
function sharesNamePart(a: string, b: string): boolean {
  const pa = partsOf(a).map(comparableName);
  const pb = partsOf(b).map(comparableName);
  if (pa.length === 2 && pb.length === 2) return pa[0] === pb[0] || pa[1] === pb[1];
  const ca = comparableName(a);
  const cb = comparableName(b);
  const head = (s: string) => s.slice(0, 2);
  const tail = (s: string) => s.slice(-2);
  return (
    (pa.length === 2 ? cb.startsWith(pa[0] as string) || cb.endsWith(pa[1] as string) : false) ||
    (pb.length === 2 ? ca.startsWith(pb[0] as string) || ca.endsWith(pb[1] as string) : false) ||
    (pa.length !== 2 && pb.length !== 2 && (head(ca) === head(cb) || tail(ca) === tail(cb)))
  );
}

/** 1回分の候補者ごとの表（読めたもの） */
export interface ElectionCandidatesInput {
  electionId: string;
  single: SingleMemberCandidateRow[];
  pr: { winners: PrWinnerRow[]; seats: { block: string; party: string; seats: number }[] };
  sourceIds: { single: string; pr: string };
}

export interface CandidateResultsInput extends ElectionCandidatesInput {
  /** 衆議院の選挙区（小選挙区・比例代表のブロック） */
  districts: District[];
  /** この選挙の党派別の結果（得票数・当選人数の照らし合わせ用） */
  partyResults: ElectionPartyResult[];
  people: Person[];
  /** 衆議院の在職（いまの議員と、在職が終わった人） */
  memberships: Membership[];
}

export interface CandidateResultsOutput {
  candidateResults: CandidateResult[];
  /** 比例代表の議員の当選の区分（比例・比例復活）を、比例代表の当選人の表で書き直したもの */
  memberships: Membership[];
  problems: string[];
  /** 突き合わせなかった議員など（取り込みは止めない） */
  warnings: string[];
}

interface SingleRow {
  row: SingleMemberCandidateRow;
  district: District | undefined;
  personId: string | null;
}
interface PrRow {
  w: PrWinnerRow;
  district: District | undefined;
  single: SingleRow | null;
  personId: string | null;
}

/**
 * 1回分の表を区・ブロックに当て、資料の中の数を確かめる：区ごとに当選人は1人、比例復活の人は小選挙区の落選者に1人、
 * ブロックの当選人の数、党派別の表（得票数・当選人数）との照らし合わせ
 */
function matchElection(
  input: ElectionCandidatesInput,
  opts: {
    singleDistrict: (name: string) => District | undefined;
    blockDistrict: (block: string) => District | undefined;
    /** その回のブロックの定数（分からなければ null） */
    blockSeats: (d: District, rows: PrRow[]) => number | null;
    partyResults: ElectionPartyResult[];
  },
): { singles: SingleRow[]; prRows: PrRow[]; problems: string[] } {
  const problems: string[] = [];
  const singles: SingleRow[] = input.single.map((row) => {
    const d = opts.singleDistrict(`${row.prefName}第${row.number}区`);
    if (!d) problems.push(`小選挙区「${row.prefName}第${row.number}区」が選挙区にない`);
    return { row, district: d, personId: null };
  });
  const byDistrict = new Map<District, SingleRow[]>();
  for (const s of singles)
    if (s.district) byDistrict.set(s.district, [...(byDistrict.get(s.district) ?? []), s]);
  for (const [d, rows] of byDistrict) {
    const won = rows.filter((s) => s.row.elected).length;
    if (won !== 1) problems.push(`${d.name}：当選人が ${won}人`);
  }

  const prRows: PrRow[] = input.pr.winners.map((w) => {
    const d = opts.blockDistrict(w.block);
    if (!d) problems.push(`比例代表のブロック「${w.block}」が選挙区にない`);
    // 比例復活の人は、小選挙区の候補者の表にもいる（同じブロックの区で、同じ党派、重複立候補で落選）。
    // 届出の名前は、比例代表の名簿と小選挙区で書き方が違うことがある（「牧原 秀樹」と「牧原 ひでき」など）ので、
    // 名前（空白・字体の違いを除く）が同じ人、いなければ姓か名が同じ人が、ちょうど1人いれば結ぶ
    const pool = w.lostSingle
      ? singles.filter(
          (s) =>
            s.district?.parentId === d?.id &&
            s.row.party === w.party &&
            s.row.dualCandidacy &&
            !s.row.elected,
        )
      : [];
    const exact = pool.filter((s) => comparableName(s.row.name) === comparableName(w.name));
    const lost = exact.length > 0 ? exact : pool.filter((s) => sharesNamePart(s.row.name, w.name));
    if (w.lostSingle && lost.length !== 1)
      problems.push(
        `比例代表 ${w.block}・${w.party}「${w.name}」：小選挙区の落選者に ${lost.length}人いる（1人のはず）`,
      );
    return { w, district: d, single: lost[0] ?? null, personId: null };
  });
  const byBlock = new Map<District, PrRow[]>();
  for (const r of prRows)
    if (r.district) byBlock.set(r.district, [...(byBlock.get(r.district) ?? []), r]);
  for (const [d, rows] of byBlock) {
    const seats = opts.blockSeats(d, rows);
    if (seats !== null && rows.length !== seats)
      problems.push(`${d.name}：比例代表の当選人 ${rows.length}人が定数 ${seats} と違う`);
  }

  // 党派ごとの照らし合わせ：小選挙区の得票数、比例代表の当選人数
  const singleSummary = opts.partyResults.filter((r) => r.kind === "single-member");
  const summaryParties = new Set(singleSummary.map((r) => r.party));
  const sumBy = new Map<string, number>();
  for (const s of singles) {
    const k = partyInSummary(s.row.party, summaryParties);
    sumBy.set(k, (sumBy.get(k) ?? 0) + s.row.votes);
  }
  for (const r of singleSummary) {
    const sum = sumBy.get(r.party) ?? 0;
    if (r.votes.value !== null && Math.abs(sum - r.votes.value) > 0.01)
      problems.push(
        `小選挙区の得票数：${r.party} の候補者の合計 ${sum} が党派別の表の ${r.votes.value} と違う`,
      );
  }
  for (const k of sumBy.keys())
    if (!singleSummary.some((r) => r.party === k))
      problems.push(`小選挙区の得票数：候補者の党派「${k}」が党派別の表にない`);
  const prSummary = opts.partyResults.filter((r) => r.kind === "pr-block");
  for (const r of prSummary) {
    const n = input.pr.winners.filter((w) => w.party === r.party).length;
    if (r.elected.value !== null && n !== r.elected.value.total.total)
      problems.push(
        `比例代表の当選人：${r.party} が ${n}人で、党派別の表の ${r.elected.value.total.total}人と違う`,
      );
  }
  for (const s of input.pr.seats) {
    const n = input.pr.winners.filter((w) => w.block === s.block && w.party === s.party).length;
    if (n !== s.seats)
      problems.push(
        `比例代表の当選人：${s.block}・${s.party} が ${n}人で、表の当選人数 ${s.seats}人と違う`,
      );
  }
  return { singles, prRows, problems };
}

function toCandidateResults(
  input: ElectionCandidatesInput,
  singles: SingleRow[],
  prRows: PrRow[],
): CandidateResult[] {
  const transcribed = (t: boolean) => (t ? { transcribed: true as const } : {});
  const revived = new Set(prRows.flatMap((r) => (r.single ? [r.single] : [])));
  return [
    ...singles.flatMap((s) => {
      const { row, district, personId } = s;
      return district
        ? [
            {
              electionId: input.electionId,
              districtId: district.id,
              kind: "single-member" as const,
              name: row.name,
              party: row.party,
              status: row.status,
              votes: row.votes,
              elected: row.elected,
              dualCandidacy: row.dualCandidacy,
              ...(revived.has(s) ? { prWinner: true as const } : {}),
              personId,
              ...transcribed(row.transcribed),
              sourceId: input.sourceIds.single,
              locator: row.locator,
            },
          ]
        : [];
    }),
    ...prRows.flatMap(({ w, district, personId, single }) =>
      district
        ? [
            {
              electionId: input.electionId,
              districtId: district.id,
              kind: "pr-block" as const,
              name: w.name,
              party: w.party,
              status: null,
              votes: null,
              elected: true,
              dualCandidacy: w.lostSingle,
              ...(single?.district ? { lostInDistrictId: single.district.id } : {}),
              personId,
              ...transcribed(w.transcribed),
              sourceId: input.sourceIds.pr,
              locator: w.locator,
            },
          ]
        : [],
    ),
  ];
}

/** 直近の回：区・ブロックの議員と結び、比例代表の議員の当選の区分（比例・比例復活）を書き直す */
export function buildCandidateResults(input: CandidateResultsInput): CandidateResultsOutput {
  const warnings: string[] = [];
  const personById = new Map(input.people.map((p) => [p.id, p]));
  const singleDistrict = new Map(
    input.districts
      .filter((d) => d.kind === "single-member" && !d.abolished)
      .map((d) => [d.name, d]),
  );
  const blockDistrict = new Map(
    input.districts.filter((d) => d.kind === "pr-block").map((d) => [d.name, d]),
  );
  // いまの議員と、この選挙で当選して在職が終わった人（当選した結果は変わらないので、結んだままにする。決定事項35）
  const current = input.memberships.filter(
    (m) => m.to === null || m.electionId === input.electionId,
  );
  const { singles, prRows, problems } = matchElection(input, {
    singleDistrict: (name) => singleDistrict.get(name),
    blockDistrict: (block) => blockDistrict.get(`${block}ブロック`),
    blockSeats: (d) => d.seats.value,
    partyResults: input.partyResults,
  });

  // 小選挙区：すべての区に候補者がいて、当選人はその区の議員
  for (const d of singleDistrict.values()) {
    const rows = singles.filter((s) => s.district === d);
    if (rows.length === 0) problems.push(`${d.name}：候補者がいない`);
    const w = rows.find((s) => s.row.elected);
    if (!w) continue;
    const ms = current.filter((m) => m.districtId.value === d.id);
    const same = ms.filter((m) => m.electionId === input.electionId);
    if (same.length === 0) {
      warnings.push(
        ms.length > 0
          ? `${d.name}：いまの議員は、この選挙ではなく補欠選挙などで当選した（当選人の ${w.row.name} とはひも付けない）`
          : `${d.name}：いまの議員がいない（当選人の ${w.row.name} とはひも付けない）`,
      );
      continue;
    }
    const m = same[0] as Membership;
    const p = personById.get(m.personId);
    if (same.length > 1 || !p || !nameMatches(w.row, p))
      problems.push(
        `${d.name}：当選人「${w.row.name}」と、この区の議員「${p?.name.value ?? m.personId}」の名前が合わない`,
      );
    else w.personId = p.id;
  }

  // 比例代表
  const prMembers = new Map<string, Membership>();
  for (const d of blockDistrict.values()) {
    const rows = prRows.filter((r) => r.district === d);
    const ms = current.filter(
      (m) => m.districtId.value === d.id && m.electionId === input.electionId,
    );
    const used = new Set<string>();
    for (const r of rows) {
      const hits = ms.filter((m) => {
        const p = personById.get(m.personId);
        return p && nameMatches({ name: r.w.name, reading: r.single?.row.reading ?? null }, p);
      });
      if (hits.length === 0) {
        warnings.push(
          `${d.name}：当選人「${r.w.name}」（${r.w.party}）に当たる議員がいない（辞職など）`,
        );
        continue;
      }
      const m = hits[0] as Membership;
      if (hits.length > 1 || used.has(m.personId)) {
        problems.push(`${d.name}：当選人「${r.w.name}」に当たる議員が1人に決まらない`);
        continue;
      }
      used.add(m.personId);
      r.personId = m.personId;
      if (r.single) r.single.personId = m.personId;
      prMembers.set(m.id, m);
    }
    for (const m of ms)
      if (!used.has(m.personId))
        warnings.push(
          `${d.name}：議員 ${personById.get(m.personId)?.name.value ?? m.personId} が、比例代表の当選人の表にいない（繰上当選など。当選の区分は前のまま）`,
        );
  }

  const candidateResults = toCandidateResults(input, singles, prRows);

  // 比例代表の議員の当選の区分（比例・比例復活）
  const prByPerson = new Map(prRows.filter((r) => r.personId).map((r) => [r.personId, r]));
  const memberships = input.memberships.map((m) => {
    const r = prMembers.has(m.id) ? prByPerson.get(m.personId) : undefined;
    if (!r) return m;
    return {
      ...m,
      electedVia: {
        value: r.w.lostSingle ? ("pr-revival" as const) : ("pr" as const),
        sourceId: input.sourceIds.pr,
        locator: r.w.locator,
      },
    };
  });
  return { candidateResults, memberships, problems, warnings };
}

export interface PastCandidateResultsInput {
  /** 過去の回（直近の回を除く） */
  elections: ElectionCandidatesInput[];
  /** 衆議院のいまの選挙区（小選挙区・比例代表のブロック） */
  districts: District[];
  /** 党派別の結果（すべての回） */
  partyResults: ElectionPartyResult[];
}

export interface PastCandidateResultsOutput {
  /** 議員とはまだ結んでいない（personId は null。linkPastResults で結ぶ） */
  candidateResults: CandidateResult[];
  /** 廃止された区（いまの区割りにない区） */
  abolishedDistricts: District[];
  problems: string[];
}

/**
 * 過去の回：区は同じ名前のいまの区に結び、いまの区割りにない区は廃止された区として置く（決定事項25）。
 * ブロックの当選人の数は、その回の党派ごとの当選人数の合計と比べる（定数が変わっているため）
 */
export function buildPastCandidateResults(
  input: PastCandidateResultsInput,
): PastCandidateResultsOutput {
  const problems: string[] = [];
  const singleDistrict = new Map(
    input.districts
      .filter((d) => d.kind === "single-member" && !d.abolished)
      .map((d) => [d.name, d]),
  );
  const blockDistrict = new Map(
    input.districts.filter((d) => d.kind === "pr-block").map((d) => [d.name, d]),
  );
  const blockOfPref = new Map<string, string>();
  for (const b of blockDistrict.values()) for (const c of b.prefCodes) blockOfPref.set(c, b.id);
  const slugs = new Set(input.districts.map((d) => d.slug));
  const abolished = new Map<string, District>();
  const candidateResults: CandidateResult[] = [];
  // 新しい回から（廃止された区の出典は、その区があった最後の回の資料）
  for (const e of [...input.elections].reverse()) {
    const singleDistrictOf = (name: string): District | undefined => {
      const d = singleDistrict.get(name) ?? abolished.get(name);
      if (d) return d;
      const m = /^(.{2,3}?[都道府県])第(\d+)区$/.exec(name);
      const pref = PREFECTURES.find((p) => p.name === m?.[1]);
      const parentId = pref ? blockOfPref.get(pref.code) : undefined;
      if (!m || !pref || !parentId) return undefined;
      const slug = `${pref.slug}-${m[2]}`;
      if (slugs.has(slug)) {
        problems.push(`廃止された区「${name}」の URL 用の名前 ${slug} が、ほかの区と重なる`);
        return undefined;
      }
      slugs.add(slug);
      const row = e.single.find((r) => `${r.prefName}第${r.number}区` === name);
      const created: District = {
        id: `shugiin-${pref.code}-${m[2]}`,
        chamberId: (input.districts[0] as District).chamberId,
        slug,
        kind: "single-member",
        name,
        prefCodes: [pref.code],
        number: Number(m[2]),
        parentId,
        seats: { value: 1, sourceId: e.sourceIds.single, locator: row?.locator },
        municipalities: {
          value: null,
          sourceId: e.sourceIds.single,
          note: "いまの区割りにない区。区域は載せていない",
        },
        validFrom: null,
        validTo: null,
        abolished: true,
      };
      abolished.set(name, created);
      return created;
    };
    const seatsOf = new Map<string, number>();
    for (const s of e.pr.seats) seatsOf.set(s.block, (seatsOf.get(s.block) ?? 0) + s.seats);
    const m = matchElection(e, {
      singleDistrict: singleDistrictOf,
      blockDistrict: (block) => blockDistrict.get(`${block}ブロック`),
      blockSeats: (d) => seatsOf.get(d.name.replace(/ブロック$/, "")) ?? null,
      partyResults: input.partyResults.filter((r) => r.electionId === e.electionId),
    });
    problems.push(...m.problems.map((p) => `${e.electionId}：${p}`));
    candidateResults.push(...toCandidateResults(e, m.singles, m.prRows));
  }
  return { candidateResults, abolishedDistricts: [...abolished.values()], problems };
}

export interface LinkPastInput {
  /** すべての回の候補者ごとの結果（直近の回は議員と結んだもの） */
  candidateResults: CandidateResult[];
  /** 読み（ルビ）。キーは候補者ごとの結果の位置（pastKey） */
  readings: ReadonlyMap<string, string | null>;
  latestElectionId: string;
  /** 回の古い順 */
  electionOrder: string[];
  /** 総選挙の回次（第46回なら 46）。衆議院のサイトの「当選した回」と照らし合わせる */
  electionTerms: ReadonlyMap<string, number>;
  districts: District[];
  people: Person[];
  /** 衆議院の在職（いまの議員と、在職が終わった人） */
  memberships: Membership[];
}

/** 候補者ごとの結果1行を指すキー（読みを渡すため） */
export const pastKey = (r: Pick<CandidateResult, "electionId" | "sourceId" | "locator" | "name">) =>
  `${r.electionId}|${r.sourceId}|${r.locator}|${r.name}`;

/**
 * 小選挙区と比例代表の行が、1人の人の結果として合わないか。両方に合うのは、小選挙区で落選して
 * 比例代表で当選した（比例復活）ときだけ
 */
const bothWon = (s: CandidateResult | undefined, pr: CandidateResult | undefined) =>
  s !== undefined && pr !== undefined && (s.elected || !s.dualCandidacy || !pr.dualCandidacy);

/** 当選した総選挙の回（衆議院のサイト）。まだ取り込んでいなければ null */
const termsOf = (m: Membership) => {
  const terms = electedTermsOf(m.electedIn?.value);
  return terms.length > 0 ? terms : null;
};

/**
 * 過去の回の候補者を、いまの議員（と、在職が終わった人の当選した回）と確かなときだけ結ぶ（決定事項26・35・39）。
 *
 * 衆議院のサイトの「当選した回」が分かる議員：
 * - 食い違う行（agreesWithElectedTerms）は結ばない
 * - 当選の行は、名前が合い、その回の当選人の中で1人に決まれば、いまとは別のブロックの行でも結ぶ
 * - 落選の行は、いまの区・ブロックか、結んだ当選の行と同じ比例代表のブロックにあるときだけ結ぶ
 *   （当選した回からは、落選した人が本人かどうかは分からないため）
 *
 * 「当選した回」がまだない議員（議員個人のページを読み直すまで）：
 * - 区・ブロックが、その議員のいまの区・ブロックと同じ比例代表のブロックにある
 * - 当選回数と矛盾しない（結んだ当選の回数が、衆議院のサイトの当選回数を超えない）。
 *   「新」の候補者として結んだ回より前に、結んだ当選がない。矛盾が1つでもあれば、過去の回をすべて結ばない
 *
 * どちらも：
 * - 名前：読み（ルビ）が分かれば、読みがふりがなと同じ（別のブロックの行は、漢字の部分も氏名と合う）。分からなければ
 *   （比例代表の名簿にはルビがない）、名前全体が氏名と同じか、姓・名それぞれが、氏名の同じ部分と同じか、全部かなで
 *   ふりがなの同じ部分と同じ（「伊東 よしたか」のような、かなを交ぜた届出の名前も結べるように。#104。pastNameMatches）。
 *   長音の書き方（「コータロー」と「こうたろう」）の違いは同じとみる
 * - 院の議員の中で1人に決まる。同じ回の2人以上（同じ名前の別の候補者など）に合う回は、いまのブロックの行で1人に
 *   決まらなければ結ばない。別のブロックに漢字も合う行があるのに、いまのブロックの行が読みだけで合う回も結ばない
 *
 * missing：当選した回なのに、取り込んでいる回の当選人の行と結べなかったもの（議員のページに結果が出ないので、人が確かめる）
 */
export function linkPastResults(input: LinkPastInput): {
  candidateResults: CandidateResult[];
  linkedPeople: number;
  warnings: string[];
  missing: string[];
} {
  const warnings: string[] = [];
  const missing: string[] = [];
  const districtById = new Map(input.districts.map((d) => [d.id, d]));
  const blockOf = (id: string) => {
    const d = districtById.get(id);
    return d?.kind === "pr-block" ? d.id : (d?.parentId ?? null);
  };
  // いまの議員と、在職が終わった人。同じ人の在職が2つあれば、新しいほう
  const memberOf = new Map(
    [...input.memberships]
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
      .map((m) => [m.personId, m]),
  );
  // 当選した回：総選挙のあと、議員個人のページができるまでは、いまの在職に書いていないので、前の在職の記録を使う
  // （結ぶのは過去の回だけなので、直近の回がなくてもよい）
  const termsOfPerson = new Map(
    [...input.memberships]
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
      .flatMap((m) => {
        const terms = termsOf(m);
        return terms ? [[m.personId, terms] as const] : [];
      }),
  );
  const people = input.people.filter((p) => memberOf.has(p.id));
  const order = new Map(input.electionOrder.map((id, i) => [id, i]));
  const homeBlock = (personId: string) =>
    blockOf((memberOf.get(personId) as Membership).districtId.value ?? "");
  const isWin = (r: CandidateResult) => r.elected || r.prWinner === true;

  /**
   * 回ごとに1人に決める：2人以上に合う回は、いまのブロックの行（漢字も合うもの）で1人に決まらなければ、
   * どれが本人か決められない
   */
  const settle = (personId: string, all: number[]) => {
    const known = termsOfPerson.has(personId);
    const row = (i: number) => input.candidateResults[i] as CandidateResult;
    const onePerson = (is: number[]) => {
      const singles = is.map(row).filter((r) => r.kind === "single-member");
      const prs = is.map(row).filter((r) => r.kind === "pr-block");
      if (singles.length > 1 || prs.length > 1) return false;
      const [s, pr] = [singles[0], prs[0]];
      // 比例復活の小選挙区の行と比例代表の行は、同じブロックにある
      return !known || (!bothWon(s, pr) && (!s || !pr || blockOf(s.districtId) === pr.districtId));
    };
    const person = people.find((p) => p.id === personId) as Person;
    const idx: number[] = [];
    const ambiguous: string[] = [];
    for (const e of new Set(all.map((i) => row(i).electionId))) {
      const is = all.filter((i) => row(i).electionId === e);
      const home = is.filter((i) => blockOf(row(i).districtId) === homeBlock(personId));
      // 別のブロックの行は漢字も合うものだけなので、いまのブロックの行が読みだけで合っているなら、どちらが本人か決められない
      const sure =
        home.length === is.length || home.every((i) => pastNameMatches(row(i).name, person));
      if (onePerson(is)) idx.push(...is);
      else if (home.length > 0 && sure && onePerson(home)) idx.push(...home);
      else ambiguous.push(e);
    }
    return { idx, ambiguous };
  };

  // 1行ごとに、合う議員を探す。結んだ当選の行のブロックが落選の行の条件になるので、当選の行を先にみる
  const proposals = new Map<string, number[]>();
  const wonBlocks = new Map<string, Set<string | null>>();
  const propose = (r: CandidateResult, i: number) => {
    const reading = input.readings.get(pastKey(r)) ?? null;
    const block = blockOf(r.districtId);
    const term = input.electionTerms.get(r.electionId);
    const atHome = (p: Person) => homeBlock(p.id) === block;
    const all = people.filter((p) => {
      const terms = termsOfPerson.get(p.id) ?? null;
      const away = !atHome(p);
      if (terms && (term === undefined || !agreesWithElectedTerms(r, term, terms))) return false;
      if (away && !(terms && (isWin(r) || wonBlocks.get(p.id)?.has(block)))) return false;
      const sameReading =
        reading === null ||
        comparableReading(reading) === comparableReading(p.nameKana.value ?? "");
      return sameReading && ((reading !== null && !away) || pastNameMatches(r.name, p));
    });
    const hits = all.length > 1 ? all.filter(atHome) : all;
    if (hits.length === 1) {
      const id = (hits[0] as Person).id;
      proposals.set(id, [...(proposals.get(id) ?? []), i]);
    } else if (all.length > 1)
      warnings.push(
        `${r.electionId}：候補者「${r.name}」に合う議員が ${all.length}人いるので結ばない`,
      );
  };
  const past = input.candidateResults.flatMap((r, i) =>
    r.electionId === input.latestElectionId ? [] : [[r, i] as const],
  );
  for (const [r, i] of past) if (isWin(r)) propose(r, i);
  for (const [id, idx] of proposals)
    wonBlocks.set(
      id,
      new Set(
        settle(id, idx).idx.map((i) =>
          blockOf((input.candidateResults[i] as CandidateResult).districtId),
        ),
      ),
    );
  for (const [r, i] of past) if (!isWin(r)) propose(r, i);

  // 比例復活の比例代表の行は、比例代表の名簿にルビがなく、届出の名前の書き方が小選挙区と違うことがあるので、
  // 名前より先に、落選した小選挙区の行（ルビで確かめたもの）と同じ議員に合わせる。
  // 名前で合う議員と食い違えば、どちらとも結ばない
  const proposedTo = new Map<number, string>();
  for (const [id, idx] of proposals) for (const i of idx) proposedTo.set(i, id);
  input.candidateResults.forEach((r, i) => {
    if (r.electionId === input.latestElectionId || !r.lostInDistrictId) return;
    const losers = input.candidateResults.flatMap((x, j) =>
      x.electionId === r.electionId &&
      x.districtId === r.lostInDistrictId &&
      x.prWinner === true &&
      x.party === r.party
        ? [j]
        : [],
    );
    const owner = losers.length === 1 ? proposedTo.get(losers[0] as number) : undefined;
    const byName = proposedTo.get(i);
    if (!owner || owner === byName) return;
    if (byName) {
      proposals.set(
        byName,
        (proposals.get(byName) ?? []).filter((x) => x !== i),
      );
      warnings.push(
        `${r.electionId}：比例代表の「${r.name}」は、名前で合う議員 ${byName} と、落選した小選挙区の行の議員 ${owner} が違うので結ばない`,
      );
      return;
    }
    proposals.set(owner, [...(proposals.get(owner) ?? []), i]);
  });

  // 議員ごとに、矛盾がないか確かめる
  const out = [...input.candidateResults];
  let linkedPeople = 0;
  for (const [personId, all] of proposals) {
    const m = memberOf.get(personId) as Membership;
    const { idx, ambiguous } = settle(personId, all);
    for (const e of ambiguous)
      warnings.push(`議員 ${personId}：${e} は同じ名前の候補者が2人以上いるので結ばない`);
    const rows = [
      ...idx.map((i) => out[i] as CandidateResult),
      ...out.filter((r) => r.electionId === input.latestElectionId && r.personId === personId),
    ];
    const reasons: string[] = [];
    const perElection = new Map<string, CandidateResult[]>();
    for (const r of rows)
      perElection.set(r.electionId, [...(perElection.get(r.electionId) ?? []), r]);
    for (const [e, rs] of perElection) {
      const singles = rs.filter((r) => r.kind === "single-member");
      const prs = rs.filter((r) => r.kind === "pr-block");
      if (singles.length > 1 || prs.length > 1) reasons.push(`${e} で2人以上に合う`);
      if (bothWon(singles[0], prs[0]))
        reasons.push(`${e} で小選挙区と比例代表の両方に当選として合う`);
    }
    const wins = [...perElection.values()].filter((rs) => rs.some((r) => r.elected)).length;
    const times = m.timesElected.value;
    if (times === null) reasons.push("当選回数が分からない");
    else if (wins > times) reasons.push(`結んだ当選 ${wins}回が当選回数 ${times}回を超える`);
    const firstWin = Math.min(
      ...[...perElection.entries()]
        .filter(([, rs]) => rs.some((r) => r.elected))
        .map(([e]) => order.get(e) ?? Number.POSITIVE_INFINITY),
    );
    for (const r of rows)
      if (r.status === "new" && (order.get(r.electionId) ?? -1) > firstWin)
        reasons.push(`${r.electionId} で「新」なのに、それより前の回の当選に合う`);
    if (reasons.length > 0) {
      warnings.push(`議員 ${personId}：過去の回を結ばない（${reasons.join("、")}）`);
      continue;
    }
    // 在職が終わった人の落選の行は結ばない（過去の回の落選者は、いまの議員だけを記録する。決定事項25）
    const kept = idx.filter((i) => {
      const r = out[i] as CandidateResult;
      return m.to === null || r.elected || r.prWinner === true;
    });
    if (kept.length === 0) continue;
    for (const i of kept) out[i] = { ...(out[i] as CandidateResult), personId };
    linkedPeople++;
  }
  // 当選した回なのに、取り込んでいる回の当選人の中に見つからない（名前の書き方が大きく違うなど）
  for (const personId of memberOf.keys()) {
    for (const t of termsOfPerson.get(personId) ?? []) {
      if (t.via !== "general") continue;
      const e = input.electionOrder.find((id) => input.electionTerms.get(id) === t.term);
      if (!e || e === input.latestElectionId) continue;
      if (!out.some((r) => r.personId === personId && r.electionId === e && r.elected))
        missing.push(`議員 ${personId}：第${t.term}回で当選しているが、当選人の行と結べていない`);
    }
  }
  return { candidateResults: out, linkedPeople, warnings, missing };
}

/**
 * 記録する行：直近の回は候補者全員（決定事項16）。過去の回は、当選人・比例復活の人と、いまの議員と結んだ落選者だけ。
 * ほかの落選者（多くはいまは私人）は、取り込みの照らし合わせにだけ使い、記録しない（決定事項25）
 */
export function recordedCandidateResults(
  rows: CandidateResult[],
  latestElectionId: string,
): CandidateResult[] {
  return rows.filter(
    (r) =>
      r.electionId === latestElectionId || r.elected || r.prWinner === true || r.personId !== null,
  );
}
