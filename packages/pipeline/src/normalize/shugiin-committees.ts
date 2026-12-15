/**
 * 衆議院のウェブサイトの委員名簿から、委員会（Committee）と委員会の役職（Role：委員長・理事・委員など）を作る。
 *
 * - 委員会の URL 用の名前は、読みがなから議員と同じ規則（外務省ヘボン式。長音は書かない）で作る。
 *   読みがなは人が決める（readings）。新しい委員会ができたら、読みがなを足すまで止まる
 * - 役職は「いまの名簿」の写しとして持つ（委員の差し替えが多いので、過去の所属の履歴は持たない）。
 *   始まりの日は就任日ではなく、委員名簿で初めて確かめた日（前回からある役職はその日のまま）
 * - 名簿の議員が衆議院の議員一覧にいなければ止める。一覧から外れた議員が名簿に残っているだけなら、
 *   役職を載せずに知らせる（決定事項35）
 */
import { createHash } from "node:crypto";
import { kanaToRomajiSlug } from "@gikai-lens/core";
import type { Committee, Membership, Person, Role, Source } from "@gikai-lens/schema";
import type { CommitteeRoster, ListedCommittee } from "../sources/shugiin.ts";
import { SHUGIIN_SITE } from "../sources/shugiin.ts";
import { CHAMBER_IDS } from "./kokkai-districts.ts";
import type { Fetched } from "./shugiin-members.ts";

export interface ShugiinCommitteesInput {
  list: Fetched<ListedCommittee[]>;
  /** 委員名簿（キーは委員名簿のページの URL） */
  rosters: Map<string, Fetched<CommitteeRoster>>;
  /** 衆議院の議員（今回の取り込みのもの）と、一覧から外れた議員（在職が終わった人） */
  people: Person[];
  memberships: Membership[];
  /** 前回の役職 */
  prevRoles: Role[];
  /** 委員会の名前 → 読みがな（URL 用の名前のもと） */
  readings: Record<string, string>;
}

export interface ShugiinCommittees {
  committees: Committee[];
  roles: Role[];
  sources: Source[];
  /** 人が確かめる知らせ（夜間の Pull Request の本文に出す） */
  notes: string[];
  problems: string[];
}

export const SHUGIIN_COMMITTEE_SOURCE_IDS = {
  list: "src-shugiin-iin-list",
  roster: (slug: string) => `src-shugiin-iin-${slug}`,
};

const noSpace = (s: string) => s.replace(/[\s　]/g, "");

export function buildShugiinCommittees(input: ShugiinCommitteesInput): ShugiinCommittees {
  const problems: string[] = [];
  const notes: string[] = [];
  const chamberId = CHAMBER_IDS.shugiin;
  const sources: Source[] = [
    {
      id: SHUGIIN_COMMITTEE_SOURCE_IDS.list,
      url: input.list.url,
      title: "委員名簿（委員会・審査会の一覧）",
      publisher: SHUGIIN_SITE.publisher,
      retrievedAt: input.list.retrievedOn,
      raw: { ...input.list.raw, contentSha256: digestOf(input.list.parsed) },
      licenseId: SHUGIIN_SITE.licenseId,
    },
  ];

  // 衆議院の議員（氏名は空白を除き、ふりがなと合わせて見分ける）
  const current = new Set(
    input.memberships
      .filter((m) => m.chamberId === chamberId && m.to === null)
      .map((m) => m.personId),
  );
  const personByKey = new Map<string, Person>();
  /** 一覧から外れた議員。ページごとに更新の時期が違うので、名簿にまだ残っていることがある */
  const formerKeys = new Set<string>();
  for (const p of input.people) {
    const key = `${noSpace(p.name.value ?? "")}|${p.nameKana.value ?? ""}`;
    if (current.has(p.id)) personByKey.set(key, p);
    else formerKeys.add(key);
  }
  const prevRoles = new Map(input.prevRoles.map((r) => [r.id, r]));

  const committees: Committee[] = [];
  const roles: Role[] = [];
  const slugs = new Set<string>();
  for (const c of input.list.parsed) {
    const reading = input.readings[c.name];
    if (!reading) {
      problems.push(
        `委員会「${c.name}」の読みがなが決まっていない（SHUGIIN_COMMITTEE_READINGS に追加する）`,
      );
      continue;
    }
    const slug = kanaToRomajiSlug(reading);
    if (!slug || slugs.has(slug)) {
      problems.push(`委員会「${c.name}」の URL 用の名前「${slug}」が空か、ほかの委員会と同じ`);
      continue;
    }
    slugs.add(slug);
    const id = `${chamberId.replace(/^kokkai-/, "")}-${slug}`;
    committees.push({
      id,
      chamberId,
      slug,
      name: c.name,
      kind: c.kind,
      sourceId: SHUGIIN_COMMITTEE_SOURCE_IDS.list,
    });

    const roster = input.rosters.get(c.url);
    if (!roster) {
      problems.push(`委員名簿がない：${c.name}`);
      continue;
    }
    const r = roster.parsed;
    if (r.name !== c.name)
      problems.push(`委員名簿の見出し「${r.name}」が一覧の「${c.name}」と違う`);
    const sourceId = SHUGIIN_COMMITTEE_SOURCE_IDS.roster(slug);
    sources.push({
      id: sourceId,
      url: c.url,
      title: `委員名簿（${c.name}）`,
      publisher: SHUGIIN_SITE.publisher,
      retrievedAt: roster.retrievedOn,
      raw: { ...roster.raw, contentSha256: digestOf(r) },
      licenseId: SHUGIIN_SITE.licenseId,
    });

    const seen = new Set<string>();
    for (const m of r.members) {
      const person = personByKey.get(`${noSpace(m.name)}|${m.nameKana}`);
      if (!person && formerKeys.has(`${noSpace(m.name)}|${m.nameKana}`)) {
        notes.push(
          `委員名簿（${c.name}）に、衆議院の議員一覧にいない「${m.name}」が残っているので、役職を載せない（名簿の更新の時期が違うとみられる）`,
        );
        continue;
      }
      if (!person) {
        problems.push(
          `委員名簿の議員が衆議院の議員一覧にいない：${c.name}「${m.name}（${m.nameKana}）」`,
        );
        continue;
      }
      if (seen.has(person.id)) problems.push(`委員名簿に同じ議員が2回：${c.name}「${m.name}」`);
      seen.add(person.id);
      const roleId = `role-${id}-${person.id}`;
      const prev = prevRoles.get(roleId);
      const same = prev?.title === m.title;
      roles.push({
        id: roleId,
        personId: person.id,
        kind: "committee",
        title: m.title,
        orgId: id,
        from: same && prev ? prev.from : r.asOf,
        to: null,
        sourceId,
        note:
          same && prev?.note ? prev.note : `就任日ではなく、委員名簿（${r.asOf}現在）で確かめた日`,
      });
    }
  }
  return { committees, roles, sources, notes, problems };
}

const digestOf = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
