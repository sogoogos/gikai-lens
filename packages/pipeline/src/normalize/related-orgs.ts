/**
 * 総務省の名簿（現職国会議員に係る国会議員関係政治団体の一覧）を、いまの衆議院議員（と、在職が終わった人）に結び付ける
 * （docs/plan.md の決定事項49）。参議院議員の分は、まだ使わない（資金管理団体と同じ。決定事項31）
 */
import { createHash } from "node:crypto";
import type { District, Membership, Person, RelatedOrganization } from "@gikai-lens/schema";
import { prefByName } from "../sources/koshoku/tables.ts";
import { fillUnreadable } from "../sources/soumu-fund-orgs.ts";
import type { RelatedOrgMember } from "../sources/soumu-related-orgs.ts";
import { UNREADABLE } from "../util/pdf.ts";
import { memberFinder } from "./fund-orgs.ts";

export interface RelatedOrgs {
  orgs: RelatedOrganization[];
  /** これがあれば書き出さない */
  problems: string[];
  /** 人が確かめる（ログに出す） */
  warnings: string[];
  /** 選挙区が合わない議員に結び付けたもの（違う人に付けたおそれがあるので、夜間の Pull Request の本文に出す） */
  mismatches: string[];
  /** 補えなかった外字（●）のある団体名（Pull Request の本文に出す） */
  unfilled: string[];
  /** 団体のある衆議院議員の数 */
  matchedMembers: number;
  /** 使わなかった参議院議員の数 */
  skippedSangiin: number;
}

/**
 * 名簿の団体名に書き添えられた代表者の氏名（同じ名前の団体を見分けるための「（代表者 ○○）」）。
 * 議員本人とは限らない人の氏名なので、データに入れない（編集原則7。決定事項49）
 */
const REPRESENTATIVE = /（代表者[^）]*）?/g;

/** 議員・届出先・団体名（照合用にそろえたもの）から付ける ID */
export function relatedOrgId(
  personId: string,
  filedWith: RelatedOrganization["filedWith"],
  name: string,
): string {
  const office = filedWith.kind === "minister" ? "minister" : filedWith.prefCode;
  const hash = createHash("sha256")
    .update(`${office}|${name.normalize("NFKC").replace(/\s/g, "")}`)
    .digest("hex")
    .slice(0, 10);
  return `related-org-${personId}-${hash}`;
}

export function buildRelatedOrgs(input: {
  members: readonly RelatedOrgMember[];
  people: Person[];
  /** 衆議院の在職（いまの議員と、在職が終わった人） */
  memberships: Membership[];
  districts: District[];
  sourceId: string;
}): RelatedOrgs {
  const problems: string[] = [];
  const warnings: string[] = [];
  const mismatches: string[] = [];
  const personById = new Map(input.people.map((p) => [p.id, p]));
  const find = memberFinder(input);
  const orgs: RelatedOrganization[] = [];
  const unfilled: string[] = [];
  const matched = new Set<string>();
  let skippedSangiin = 0;

  for (const m of input.members) {
    if (m.chamber === "参") {
      skippedSangiin++;
      continue;
    }
    const where = `名簿 ${m.page}ページの「${m.name}」（${m.district}）`;
    const { ms, hits, district, districtOk } = find(m);
    if (!ms) {
      warnings.push(
        `${where}：いまの衆議院議員に${hits === 0 ? "当たらない" : `${hits}人当たる`}（${m.orgs.length}団体を入れない）`,
      );
      continue;
    }
    if (matched.has(ms.personId)) {
      problems.push(`${where}：${ms.personId} に名簿の2人が当たった`);
      continue;
    }
    matched.add(ms.personId);
    if (!districtOk)
      mismatches.push(`${where}：${ms.personId} の選挙区（${district?.name ?? "なし"}）と合わない`);
    const personName = personById.get(ms.personId)?.name.value ?? "";
    for (const o of m.orgs) {
      let filedWith: RelatedOrganization["filedWith"] = { kind: "minister" };
      if (o.prefecture !== null) {
        try {
          filedWith = { kind: "prefecture", prefCode: prefByName(o.prefecture).code };
        } catch {
          problems.push(`${where}：届出先「${o.prefecture}」が都道府県名でない`);
          continue;
        }
      }
      // 外字は、議員の氏名の字で補う。補えなければ「●」のまま入れて、note に書く（止めずに Pull Request の本文に出し、人がマージの前に見る。議員ページには「●」のまま出る）
      const filled = fillUnreadable(o.name, m.name, personName);
      const listedName = filled ?? o.name.replaceAll(UNREADABLE, "●");
      const name = listedName.replace(REPRESENTATIVE, "");
      const unreadable =
        filled === null
          ? "名簿では団体名の一部（●）が外字"
          : filled !== o.name
            ? "名簿では団体名の一部が外字。議員の氏名（衆議院のサイトの表記）の字で補った"
            : null;
      const note =
        [
          unreadable,
          name !== listedName ? "名簿では団体名に代表者の氏名の書き添えがある（除いた）" : null,
        ]
          .filter((x) => x !== null)
          .join("。") || null;
      if (filled === null)
        unfilled.push(
          `${where}：団体名「${name}」の外字（●）を補えない。このままマージすると、議員ページにも「●」で出る`,
        );
      if (note) warnings.push(`${where}：団体名「${name}」：${note}`);
      orgs.push({
        // 書き添えを除くと同じ名前になる団体があっても見分けられるように、除く前の名前から付ける
        id: relatedOrgId(ms.personId, filedWith, listedName),
        personId: ms.personId,
        name,
        filedWith,
        categories: o.categories,
        ...(o.role ? { role: o.role } : {}),
        sourceId: input.sourceId,
        ...(note ? { note } : {}),
      });
    }
  }
  const seen = new Set<string>();
  for (const o of orgs) {
    if (seen.has(o.id))
      problems.push(`${o.personId} に、届出先と名前が同じ団体「${o.name}」が2つある`);
    seen.add(o.id);
  }
  // 議員の番号の順。1人の中は名簿の順（並べ替えは順番を保つ）
  orgs.sort((a, b) => Number(a.personId.slice(1)) - Number(b.personId.slice(1)));
  return {
    orgs,
    problems,
    warnings,
    mismatches,
    unfilled,
    matchedMembers: matched.size,
    skippedSangiin,
  };
}
