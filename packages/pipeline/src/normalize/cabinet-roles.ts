/**
 * 首相官邸の名簿（閣僚等・副大臣・大臣政務官・内閣総理大臣補佐官）から、内閣の役職（Role kind=cabinet）を作る。
 *
 * - 名簿の「衆議院」「参議院」の人を、その院の議員とふりがな（氏名が文字で書かれていれば氏名も）で照合する。見つからなければ問題として返す（前回のデータのまま進む）。
 *   議員一覧から外れた人が名簿に残っているだけなら、役職を載せずに知らせる（決定事項35）。
 *   氏名は字体の違い（名簿の「𠮷」と議員一覧の「吉」など）をそろえて比べる
 * - その院の議員のデータがないとき（サンプルなど）は、数えるだけ。議員でない人（院の欄が空）は取り込まない
 * - 退任した人（名簿に在任期間とともに残っている人）は取り込まない（いまの名簿の写しとして持つ）
 * - 始まりの日は就任日ではなく、名簿で確かめた日。主な役職（名簿の役職の行の先頭）が前回と同じなら、
 *   兼ねる担当が増えたり減ったりしても前回の日のまま（#48）
 */
import { createHash } from "node:crypto";
import type { Membership, Person, Role, Source } from "@gikai-lens/schema";
import { type CabinetRoster, KANTEI, type RosterKind } from "../sources/kantei.ts";
import { comparableName } from "../util/japanese-name.ts";
import { CHAMBER_IDS } from "./kokkai-districts.ts";
import type { Fetched } from "./shugiin-members.ts";

export interface CabinetRolesInput {
  rosters: { kind: RosterKind; page: Fetched<CabinetRoster> }[];
  /** 両院のいまの議員と、在職が終わった人 */
  people: Person[];
  memberships: Membership[];
  prevRoles: Role[];
}

export interface CabinetRoles {
  roles: Role[];
  sources: Source[];
  /** 人が確かめる知らせ（夜間の Pull Request の本文に出す） */
  notes: string[];
  problems: string[];
  /** 名簿の参議院議員のうち、参議院の議員のデータがないので取り込んでいない人数 */
  skippedCouncillors: number;
}

const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

/** 主な役職：つないだ役職の先頭（「甲大臣、内閣府特命担当大臣（乙）、丙担当」なら「甲大臣」） */
export function primaryTitle(title: string): string {
  return title.split("、")[0] ?? title;
}

/** 名簿の役職の行をつなぐ。「（〇〇担当）」のような括弧の行は前の行に続ける */
export function joinTitles(titles: string[]): string {
  const out: string[] = [];
  for (const t of titles) {
    if (t.startsWith("（") && out.length > 0) out[out.length - 1] += t;
    else out.push(t);
  }
  return out.join("、");
}

export function buildCabinetRoles(input: CabinetRolesInput): CabinetRoles {
  const problems: string[] = [];
  const notes: string[] = [];
  const membersOf = (chamberId: string, serving: boolean) => {
    const ids = new Set(
      input.memberships
        .filter((m) => m.chamberId === chamberId && (m.to === null) === serving)
        .map((m) => m.personId),
    );
    return input.people.filter((p) => ids.has(p.id));
  };
  const byHouse = new Map([
    ["衆議院", membersOf(CHAMBER_IDS.shugiin, true)],
    ["参議院", membersOf(CHAMBER_IDS.sangiin, true)],
  ]);
  const formerByHouse = new Map([
    ["衆議院", membersOf(CHAMBER_IDS.shugiin, false)],
    ["参議院", membersOf(CHAMBER_IDS.sangiin, false)],
  ]);
  const prevRoles = new Map(input.prevRoles.map((r) => [r.id, r]));

  const sources: Source[] = [];
  const roles: Role[] = [];
  let skippedCouncillors = 0;
  for (const { kind, page } of input.rosters) {
    const sourceId = `src-kantei-meibo-${kind}`;
    sources.push({
      id: sourceId,
      url: page.url,
      title: page.parsed.title,
      publisher: KANTEI.publisher,
      retrievedAt: page.retrievedOn,
      raw: { ...page.raw, contentSha256: digest(page.parsed) },
      licenseId: KANTEI.licenseId,
    });
    if (!page.parsed.entries.some((e) => !e.retired && e.house === "衆議院"))
      problems.push(
        `${page.parsed.title}：衆議院の議員が1人もいない（ページの作りが変わったかもしれない）`,
      );
    // 参議院の議員のデータがなければ、名簿の参議院議員は数えるだけ
    if ((byHouse.get("参議院") ?? []).length === 0)
      skippedCouncillors += page.parsed.entries.filter(
        (e) => !e.retired && e.house === "参議院",
      ).length;
    const entries = page.parsed.entries.filter(
      (e) => !e.retired && (byHouse.get(e.house ?? "") ?? []).length > 0,
    );

    for (const e of entries) {
      const pool = byHouse.get(e.house ?? "") ?? [];
      const matches = (p: Person) =>
        p.nameKana.value === e.nameKana &&
        (e.name === null || comparableName(p.name.value ?? "") === comparableName(e.name));
      const candidates = pool.filter(matches);
      const who = `${page.parsed.title}「${e.name ?? "（氏名は画像）"}（${e.nameKana}）」`;
      if (candidates.length === 0 && (formerByHouse.get(e.house ?? "") ?? []).some(matches)) {
        notes.push(`${who}は、${e.house}の議員一覧から外れているので、役職を載せない`);
        continue;
      }
      if (candidates.length !== 1) {
        problems.push(
          candidates.length === 0
            ? `${who}が${e.house}の議員一覧にいない`
            : `${who}に当たる${e.house}の議員が${candidates.length}人いて決められない`,
        );
        continue;
      }
      const person = candidates[0] as Person;
      const id = `role-cabinet-${kind}-${person.id}`;
      const title = joinTitles(e.titles);
      const prev = prevRoles.get(id);
      // 主な役職が同じなら続いているとみる（兼ねる担当の増減だけで始まりの日を進めない）
      const same = prev !== undefined && primaryTitle(prev.title) === primaryTitle(title);
      roles.push({
        id,
        personId: person.id,
        kind: "cabinet",
        title,
        orgId: null,
        from: same && prev ? prev.from : page.retrievedOn,
        to: null,
        sourceId,
        note:
          same && prev?.note
            ? prev.note
            : `就任日ではなく、首相官邸の名簿（${page.parsed.title}）で確かめた日`,
      });
    }
  }
  const ids = roles.map((r) => r.id);
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  if (dup.length > 0) problems.push(`同じ名簿に同じ議員が2回：${[...new Set(dup)].join("、")}`);
  return { roles, sources, notes, problems, skippedCouncillors };
}
