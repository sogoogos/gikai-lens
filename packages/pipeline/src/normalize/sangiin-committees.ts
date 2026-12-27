/**
 * 参議院のウェブサイトの委員名簿から、委員会・調査会・審査会（Committee）と委員会の役職（Role）を作る。
 * 決め方は衆議院（shugiin-committees.ts）と同じ：
 * - URL 用の名前は、人が決めた読みがな（readings）から作る。新しい委員会ができたら、読みがなを足すまで止まる
 * - 役職は「いまの名簿」の写し。始まりの日は就任日ではなく、委員名簿で初めて確かめた日
 * - 名簿の議員は、議員個人の紹介ページの URL で参議院の議員一覧の議員と結ぶ。いなければ止める。
 *   一覧から外れた議員が名簿に残っているだけなら、役職を載せずに知らせる（決定事項35）
 */
import { createHash } from "node:crypto";
import { kanaToRomajiSlug } from "@gikai-lens/core";
import type { Committee, Role, Source } from "@gikai-lens/schema";
import {
  type CouncillorRoster,
  type ListedCouncillorCommittee,
  SANGIIN_SITE,
} from "../sources/sangiin.ts";
import { CHAMBER_IDS } from "./kokkai-districts.ts";
import type { Fetched } from "./shugiin-members.ts";

export interface SangiinCommitteesInput {
  /** 委員会のページ・調査会のページ・審査会のページ（どれも、委員名簿のページへのリンクを読む） */
  indexes: Fetched<ListedCouncillorCommittee[]>[];
  /** 委員名簿（キーは委員名簿のページの URL） */
  rosters: Map<string, Fetched<CouncillorRoster>>;
  /** 議員個人の紹介ページの URL → 人の ID（今回の取り込みの参議院議員） */
  personIdByProfileUrl: Map<string, string>;
  /** 一覧から外れた議員の紹介ページの URL（名簿に残っていれば、止めずに知らせる） */
  formerProfileUrls?: ReadonlySet<string>;
  prevRoles: Role[];
  /** 委員会の名前 → 読みがな（URL 用の名前のもと） */
  readings: Record<string, string>;
}

export interface SangiinCommittees {
  committees: Committee[];
  roles: Role[];
  sources: Source[];
  /** 人が確かめる知らせ（夜間の Pull Request の本文に出す） */
  notes: string[];
  problems: string[];
}

export const SANGIIN_COMMITTEE_SOURCE_IDS = {
  index: (i: number) => `src-sangiin-iin-index-${i + 1}`,
  roster: (slug: string) => `src-sangiin-iin-${slug}`,
};

const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const INDEX_TITLES = ["委員会", "調査会", "憲法審査会", "政治倫理審査会"];

export function buildSangiinCommittees(input: SangiinCommitteesInput): SangiinCommittees {
  const problems: string[] = [];
  const notes: string[] = [];
  const chamberId = CHAMBER_IDS.sangiin;
  const source = (id: string, f: Fetched<unknown>, title: string): Source => ({
    id,
    url: f.url,
    title,
    publisher: SANGIIN_SITE.publisher,
    retrievedAt: f.retrievedOn,
    raw: { ...f.raw, contentSha256: digest(f.parsed) },
    licenseId: SANGIIN_SITE.licenseId,
  });
  const sources = input.indexes.map((x, i) =>
    source(SANGIIN_COMMITTEE_SOURCE_IDS.index(i), x, INDEX_TITLES[i] ?? `委員会の一覧 ${i + 1}`),
  );
  const prevRoles = new Map(input.prevRoles.map((r) => [r.id, r]));

  const committees: Committee[] = [];
  const roles: Role[] = [];
  const slugs = new Set<string>();
  // 注のない特別委員会のリンクがまとめて消えたら、ページの書き方が変わったとみて止める
  const unlisted = input.indexes
    .flatMap((x) => x.parsed)
    .filter((c) => c.url === null && c.endedWithSession === undefined);
  if (unlisted.length > 1)
    problems.push(
      `委員名簿のリンクがなく、なくなったという注もない特別委員会が ${unlisted.length} つある（ページの書き方が変わったか、名簿がまだないかを確かめる）`,
    );
  input.indexes.forEach((index, i) => {
    for (const c of index.parsed) {
      if (c.endedWithSession !== undefined) {
        // 注は次の国会まで残るので、知らせるのは、前回まで委員を載せていた晩だけにする
        const endedId = `sangiin-${kanaToRomajiSlug(input.readings[c.name ?? ""] ?? "")}`;
        if (input.prevRoles.some((r) => r.orgId === endedId))
          notes.push(
            `「${c.name}」は、参議院の委員会のページに「第${c.endedWithSession}回国会閉会と同時に消滅」と書かれているので載せない（第${c.endedWithSession}回国会が閉会しているかを確かめる）`,
          );
        continue;
      }
      if (c.url === null) {
        // 注がないので、なくなったのか、名簿がまだないのかは分からない。毎晩知らせる
        notes.push(
          `「${c.name}」は、参議院の委員会のページに委員名簿のリンクがないので載せない（なくなった委員会か、名簿がまだないだけかを確かめる。マージすると、この委員会と委員の役職が消え、「最近の変更」に載る）`,
        );
        continue;
      }
      const roster = input.rosters.get(c.url);
      if (!roster) {
        problems.push(`委員名簿がない：${c.name ?? c.url}`);
        continue;
      }
      const r = roster.parsed;
      const name = c.name ?? r.name;
      if (r.name !== name) problems.push(`委員名簿の見出し「${r.name}」が一覧の「${name}」と違う`);
      const reading = input.readings[name];
      if (!reading) {
        problems.push(
          `委員会「${name}」の読みがなが決まっていない（SANGIIN_COMMITTEE_READINGS に追加する）`,
        );
        continue;
      }
      const slug = kanaToRomajiSlug(reading);
      if (!slug || slugs.has(slug)) {
        problems.push(`委員会「${name}」の URL 用の名前「${slug}」が空か、ほかの委員会と同じ`);
        continue;
      }
      slugs.add(slug);
      const id = `sangiin-${slug}`;
      committees.push({
        id,
        chamberId,
        slug,
        name,
        kind: c.kind,
        sourceId: SANGIIN_COMMITTEE_SOURCE_IDS.index(i),
      });
      const sourceId = SANGIIN_COMMITTEE_SOURCE_IDS.roster(slug);
      sources.push(source(sourceId, roster, `委員名簿（${name}）`));

      const seen = new Set<string>();
      for (const m of r.members) {
        const personId = input.personIdByProfileUrl.get(m.profileUrl);
        if (!personId && input.formerProfileUrls?.has(m.profileUrl)) {
          notes.push(
            `委員名簿（${name}）に、参議院の議員一覧にいない「${m.name}」が残っているので、役職を載せない（名簿の更新の時期が違うとみられる）`,
          );
          continue;
        }
        if (!personId) {
          problems.push(
            `委員名簿の議員が参議院の議員一覧にいない：${name}「${m.name}」（${m.profileUrl}）`,
          );
          continue;
        }
        if (seen.has(personId)) problems.push(`委員名簿に同じ議員が2回：${name}「${m.name}」`);
        seen.add(personId);
        const roleId = `role-${id}-${personId}`;
        const prev = prevRoles.get(roleId);
        const same = prev?.title === m.title;
        roles.push({
          id: roleId,
          personId,
          kind: "committee",
          title: m.title,
          orgId: id,
          from: same && prev ? prev.from : r.asOf,
          to: null,
          sourceId,
          note:
            same && prev?.note
              ? prev.note
              : `就任日ではなく、委員名簿（${r.asOf}現在）で確かめた日`,
        });
      }
    }
  });
  return { committees, roles, sources, notes, problems };
}
