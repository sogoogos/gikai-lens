/**
 * 衆議院議員総選挙の候補者ごとの結果を、サイトが読む形にし、議員と突き合わせる（docs/plan.md の決定事項16）。
 *
 * - 小選挙区は候補者全員、比例代表は当選人だけを記録する（届出の名前・党派・得票数・当落・新前元・重複立候補）
 * - 議員との突き合わせ：小選挙区の当選人は、その区の議員（同じ選挙で当選）と、比例代表の当選人は、
 *   そのブロックの議員（同じ選挙で当選）のうち名前の合う人と。名前は、届出の名前と議員の氏名・ふりがなで比べる
 *   （届出の名前は、ひらがなの通称を含むことがあるので、姓・名ごとに、漢字の部分は氏名に、かなの部分はふりがなに合うかを見る）。
 *   合う人がちょうど1人でなければ止める
 * - 比例代表の議員が比例復活（小選挙区で落選した重複立候補者）かどうかを、比例代表の当選人の表から決める
 * - 党派ごとの得票数・当選人数を、党派別の表と照らし合わせる
 */
import type {
  CandidateResult,
  District,
  ElectionPartyResult,
  Membership,
  Person,
} from "@gikai-lens/schema";
import type { PrWinnerRow, SingleMemberCandidateRow } from "../sources/soumu-candidates.ts";
import { comparableName, isKanaChar, toHiragana } from "../util/japanese-name.ts";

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

/** 党派別の表での名前（候補者の表の括弧書きは、無所属は「無所属」、ほかは「諸派」にまとめて集計されている） */
export function partyInSummary(party: string): string {
  const m = /^（(.+)）$/.exec(party);
  if (!m) return party;
  return m[1] === "無所属" ? "無所属" : "諸派";
}

export interface CandidateResultsInput {
  electionId: string;
  single: SingleMemberCandidateRow[];
  pr: { winners: PrWinnerRow[]; seats: { block: string; party: string; seats: number }[] };
  sourceIds: { single: string; pr: string };
  /** 衆議院の選挙区（小選挙区・比例代表のブロック） */
  districts: District[];
  /** この選挙の党派別の結果（得票数・当選人数の照らし合わせ用） */
  partyResults: ElectionPartyResult[];
  people: Person[];
  /** 衆議院の在職（いまの議員） */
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

export function buildCandidateResults(input: CandidateResultsInput): CandidateResultsOutput {
  const problems: string[] = [];
  const warnings: string[] = [];
  const personById = new Map(input.people.map((p) => [p.id, p]));
  const singleDistrict = new Map(
    input.districts.filter((d) => d.kind === "single-member").map((d) => [d.name, d]),
  );
  const blockDistrict = new Map(
    input.districts.filter((d) => d.kind === "pr-block").map((d) => [d.name, d]),
  );
  const current = input.memberships.filter((m) => m.to === null);
  const page = (n: number) => `${n}ページ`;

  // 小選挙区
  const singles = input.single.map((row) => {
    const d = singleDistrict.get(`${row.prefName}第${row.number}区`);
    if (!d) problems.push(`小選挙区「${row.prefName}第${row.number}区」が選挙区にない`);
    return { row, district: d, personId: null as string | null };
  });
  for (const d of singleDistrict.values()) {
    const rows = singles.filter((s) => s.district === d);
    const won = rows.filter((s) => s.row.elected);
    if (rows.length === 0) problems.push(`${d.name}：候補者がいない`);
    else if (won.length !== 1) problems.push(`${d.name}：当選人が ${won.length}人`);
    const w = won[0];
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
  const prRows = input.pr.winners.map((w) => {
    const d = blockDistrict.get(`${w.block}ブロック`);
    if (!d) problems.push(`比例代表のブロック「${w.block}」が選挙区にない`);
    // 比例復活の人は、小選挙区の候補者の表にもいる（同じブロックの区で、同じ党派・届出の名前、重複立候補で落選）
    const lost = w.lostSingle
      ? singles.filter(
          (s) =>
            s.district?.parentId === d?.id &&
            s.row.party === w.party &&
            s.row.name === w.name &&
            s.row.dualCandidacy &&
            !s.row.elected,
        )
      : [];
    if (w.lostSingle && lost.length !== 1)
      problems.push(
        `比例代表 ${w.block}・${w.party}「${w.name}」：小選挙区の落選者に ${lost.length}人いる（1人のはず）`,
      );
    return { w, district: d, single: lost[0] ?? null, personId: null as string | null };
  });
  for (const d of blockDistrict.values()) {
    const rows = prRows.filter((r) => r.district === d);
    if (d.seats.value !== null && rows.length !== d.seats.value)
      problems.push(`${d.name}：比例代表の当選人 ${rows.length}人が定数 ${d.seats.value} と違う`);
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

  // 党派ごとの照らし合わせ：小選挙区の得票数、比例代表の当選人数
  const sumBy = new Map<string, number>();
  for (const s of singles) {
    const k = partyInSummary(s.row.party);
    sumBy.set(k, (sumBy.get(k) ?? 0) + s.row.votes);
  }
  const singleSummary = input.partyResults.filter((r) => r.kind === "single-member");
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
  const prSummary = input.partyResults.filter((r) => r.kind === "pr-block");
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

  const candidateResults: CandidateResult[] = [
    ...singles.flatMap(({ row, district, personId }) =>
      district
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
              personId,
              sourceId: input.sourceIds.single,
              locator: page(row.page),
            },
          ]
        : [],
    ),
    ...prRows.flatMap(({ w, district, personId }) =>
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
              personId,
              sourceId: input.sourceIds.pr,
              locator: page(w.page),
            },
          ]
        : [],
    ),
  ];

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
        locator: page(r.w.page),
      },
    };
  });
  return { candidateResults, memberships, problems, warnings };
}
