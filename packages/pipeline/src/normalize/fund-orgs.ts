/**
 * 総務省の名簿（現職国会議員の資金管理団体一覧）の行を、いまの衆議院議員（と、在職が終わった人）に結び付ける（docs/plan.md の決定事項31）。
 * 氏名で照合し（外字はどの1字にも当たる）、選挙区が名簿と合うかを確かめる。
 * 参議院議員の行は、まだ使わない（政治資金は、まず衆議院議員の資金管理団体から。決定事項31）
 */
import type { District, Membership, Person, PoliticalOrganization } from "@gikai-lens/schema";
import { prefByName } from "../sources/koshoku/tables.ts";
import {
  type FundOrgRow,
  fillUnreadable,
  nameMatcher,
  normalizeName,
} from "../sources/soumu-fund-orgs.ts";

export interface FundOrgsInput {
  rows: FundOrgRow[];
  people: Person[];
  /** 衆議院の在職（いまの議員と、在職が終わった人） */
  memberships: Membership[];
  districts: District[];
  sourceId: string;
}

export interface FundOrgs {
  orgs: PoliticalOrganization[];
  /** これがあれば書き出さない */
  problems: string[];
  /** 人が確かめる（差分の報告とログに出す） */
  warnings: string[];
  /** 名簿に資金管理団体のない、いまの衆議院議員（ID） */
  withoutOrg: string[];
  /** 使わなかった参議院議員の行の数 */
  skippedSangiin: number;
}

export const fundOrgId = (personId: string) => `fund-org-${personId}`;

/** 名簿の選挙区（「岡山１」・比例代表のブロック名「近畿」「東京都」）が、在職の選挙区と合うか */
export function districtMatches(rowDistrict: string, d: District): boolean {
  const name = rowDistrict.replace(/[０-９]/g, (c) =>
    String.fromCharCode(c.charCodeAt(0) - 0xfee0),
  );
  if (d.kind === "pr-block") return d.name === `${name}ブロック`;
  const m = /^(.+?)(\d+)$/.exec(name);
  if (!m || d.number !== Number(m[2])) return false;
  // 「岡山県第1区」は「岡山１」、「東京都第1区」は「東京１」、「北海道第1区」は「北海道１」
  return d.name.replace(/(都|府|県)?第\d+区$/, "") === m[1];
}

/**
 * 名簿の議員（氏名と選挙区）に当たる、衆議院の在職を探す。いまの議員にいなければ、在職が終わった人から探す。
 * 1人に決まらなければ ms は null（当たった人数を返す）。districtOk は、選挙区も名簿と合うか
 */
export function memberFinder(input: Pick<FundOrgsInput, "people" | "memberships" | "districts">) {
  const personById = new Map(input.people.map((p) => [p.id, p]));
  const districtById = new Map(input.districts.map((d) => [d.id, d]));
  const current = input.memberships.filter((m) => m.to === null);
  // 名簿は年に1回ほどしか新しくならないので、名簿の時点のあとに議員でなくなった人の団体も結ぶ
  // （在職中に載せていた団体と収支報告書の読み取り結果を、一覧から外れた日に消さないため。決定事項35）
  const serving = new Set(current.map((m) => m.personId));
  const former = input.memberships.filter((m) => m.to !== null && !serving.has(m.personId));
  const nameOf = (m: Membership) => normalizeName(personById.get(m.personId)?.name.value ?? "");
  const districtOf = (m: Membership) =>
    m.districtId.value ? districtById.get(m.districtId.value) : undefined;
  return (row: {
    name: string;
    district: string;
  }): {
    ms: Membership | null;
    hits: number;
    district: District | undefined;
    districtOk: boolean;
  } => {
    const re = nameMatcher(row.name);
    let hits = current.filter((m) => re.test(nameOf(m)));
    if (hits.length === 0) hits = former.filter((m) => re.test(nameOf(m)));
    // 同じ名前の議員が複数いれば、選挙区で選ぶ
    if (hits.length > 1)
      hits = hits.filter((m) => {
        const d = districtOf(m);
        return d ? districtMatches(row.district, d) : false;
      });
    const ms = hits.length === 1 ? (hits[0] ?? null) : null;
    const district = ms ? districtOf(ms) : undefined;
    return {
      ms,
      hits: hits.length,
      district,
      districtOk: district ? districtMatches(row.district, district) : false,
    };
  };
}

export function buildFundOrgs(input: FundOrgsInput): FundOrgs {
  const problems: string[] = [];
  const warnings: string[] = [];
  const personById = new Map(input.people.map((p) => [p.id, p]));
  const find = memberFinder(input);
  const current = input.memberships.filter((m) => m.to === null);
  const orgs: PoliticalOrganization[] = [];
  const matched = new Set<string>();
  let skippedSangiin = 0;

  for (const row of input.rows) {
    if (row.chamber === "参") {
      skippedSangiin++;
      continue;
    }
    const where = `名簿 ${row.page}ページの「${row.name}」（${row.district}）`;
    const { ms, hits, district: d, districtOk } = find(row);
    if (!ms) {
      // 名簿の時点（令和8年3月31日）のあとに議員でなくなった人など。人が確かめる
      warnings.push(`${where}：いまの衆議院議員に${hits === 0 ? "当たらない" : `${hits}人当たる`}`);
      continue;
    }
    if (matched.has(ms.personId)) {
      problems.push(`${where}：${ms.personId} に名簿の2行が当たった`);
      continue;
    }
    matched.add(ms.personId);
    if (!districtOk)
      warnings.push(`${where}：${ms.personId} の選挙区（${d?.name ?? "なし"}）と合わない`);

    let filedWith: PoliticalOrganization["filedWith"];
    let name: string;
    if (row.prefectureOrg) {
      try {
        filedWith = { kind: "prefecture", prefCode: prefByName(row.prefectureOrg.prefecture).code };
      } catch {
        problems.push(`${where}：届出先「${row.prefectureOrg.prefecture}」が都道府県名でない`);
        continue;
      }
      name = row.prefectureOrg.name;
    } else if (row.ministerOrg) {
      filedWith = { kind: "minister" };
      name = row.ministerOrg;
    } else {
      problems.push(`${where}：団体名がない`);
      continue;
    }
    // 団体名の外字は、結び付いた議員の氏名で補う。補えなければ止めて人が確かめる
    const filled = fillUnreadable(name, row.name, personById.get(ms.personId)?.name.value ?? "");
    if (filled === null) {
      problems.push(`${where}：団体名「${name}」に読めない字がある（議員の氏名で補えない）`);
      continue;
    }
    if (filled !== name) warnings.push(`${where}：団体名の外字を議員の氏名で補った（${filled}）`);
    orgs.push({
      id: fundOrgId(ms.personId),
      personId: ms.personId,
      kind: "fund-management",
      name: filled,
      filedWith,
      sourceId: input.sourceId,
      ...(filled !== name
        ? { note: "名簿では団体名の一部が外字。議員の氏名（衆議院のサイトの表記）の字で補った" }
        : {}),
    });
  }
  const withoutOrg = current
    .map((m) => m.personId)
    .filter((id) => !matched.has(id))
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  orgs.sort((a, b) => Number(a.personId.slice(1)) - Number(b.personId.slice(1)));
  return { orgs, problems, warnings, withoutOrg, skippedSangiin };
}
