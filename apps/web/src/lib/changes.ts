/**
 * 最近の変更（決定事項36）を、画面とフィードに出す形にまとめる（純粋な関数）。
 * - 日付ごとに、院・委員会でまとめる（委員の入れ替わりは多いので、1人1行にしない）
 * - 変わった日ではなく取り込みで確かめた日なので、「〇日に変わった」とは書かない
 * - 理由は資料に書かれていないので書かない。増減や役を、良い・悪いと評価する言葉や色を付けない
 */
import { partyListName } from "@gikai-lens/core";
import type { Change, ChangeOrg, ChangeSource } from "@gikai-lens/schema";
import { formatDate } from "./format.ts";

export interface ChangeLinks {
  personName: (id: string) => string;
  personHref: (id: string) => string;
  chamberName: (id: string) => string;
  /** いまのデータにない委員会・会派・政党は null（名前だけ出す） */
  committeeHref: (id: string) => string | null;
  factionHref: (id: string) => string | null;
  partyHref: (id: string) => string | null;
}

export interface ChangeItem {
  name: string;
  href: string | null;
  /** 役職など（ふつうの委員には付けない） */
  detail: string | null;
}
export interface ChangeLine {
  label: string;
  items: ChangeItem[];
}
export interface ChangeGroup {
  heading: string;
  href: string | null;
  lines: ChangeLine[];
  sources: ChangeSource[];
}
export interface ChangeDay {
  date: string;
  count: number;
  groups: ChangeGroup[];
}

const ORDINARY = "委員";
/**
 * 院・内閣の役職、政党の一覧と代表者に載った・載らなくなったの書き方。衆議院の議長・副議長は、名簿ではなく議員プロフィールの見出しで
 * 確かめているので、「名簿」とは書かない
 */
const LISTED = {
  cabinet: ["名簿に載った", "名簿に載らなくなった"],
  chamber: ["新しく載った", "載らなくなった"],
  /** 党のページに載っているかどうかだけで、入党・離党・就任・退任とは書かない（決定事項45） */
  party: ["新しく載った", "載らなくなった"],
} as const;

const org = (o: ChangeOrg, href: string | null): ChangeItem => ({
  name: o.name,
  href,
  detail: null,
});

/** 1件の変更を、まとまりの見出し・行の見出し・中身に分ける */
function place(
  c: Change,
  l: ChangeLinks,
): { heading: string; href: string | null; label: string; item: ChangeItem } {
  const person = (id: string, detail: string | null = null): ChangeItem => ({
    name: l.personName(id),
    href: l.personHref(id),
    detail,
  });
  // 院の解散（決定事項47⑥）：解散したときの議員ごとには書かずに1件で
  if (c.kind === "dissolution")
    return {
      heading: `${l.chamberName(c.chamberId)}が解散した`,
      href: null,
      label: "解散の日",
      item: { name: formatDate(c.dissolvedOn), href: null, detail: null },
    };
  // 総選挙のあとの切り替え（決定事項47）：議員ごとには書かずに1件で
  if (c.kind === "general-election")
    return {
      heading: `${l.chamberName(c.chamberId)}の議員を、総選挙のあとの議員に切り替えた`,
      href: null,
      label: "総選挙",
      item: { name: c.electionName, href: null, detail: null },
    };
  if (c.kind === "member")
    return {
      heading: `${l.chamberName(c.chamberId)}の議員一覧`,
      href: null,
      label: c.change === "joined" ? "新しく載った" : "載らなくなった",
      item: person(c.personId),
    };
  if (c.kind === "faction")
    return {
      heading: `${l.chamberName(c.chamberId)}の会派の異動`,
      href: null,
      label: `${c.from.name} → ${c.to.name}`,
      item: person(c.personId),
    };
  if (c.kind === "org") {
    const committee = c.orgKind === "committee";
    return {
      heading: `${l.chamberName(c.chamberId)}の${committee ? "委員会" : "会派"}`,
      href: null,
      label: c.change === "added" ? "新しくできた" : "なくなった",
      item: org(c.org, committee ? l.committeeHref(c.org.id) : l.factionHref(c.org.id)),
    };
  }
  if (c.kind === "party")
    return {
      heading: partyListName(c.party.name),
      href: l.partyHref(c.party.id),
      label: LISTED.party[c.change === "listed" ? 0 : 1],
      item: person(c.personId),
    };
  const changed = c.from !== null && c.to !== null;
  const title = changed ? `${c.from} → ${c.to}` : (c.to ?? c.from ?? "");
  if (c.kind === "party-leader")
    return {
      heading: `${c.party.name}の代表者`,
      href: l.partyHref(c.party.id),
      label: changed ? "肩書きが変わった" : LISTED.party[c.from === null ? 0 : 1],
      item:
        c.personId === null
          ? { name: c.name, href: null, detail: title }
          : person(c.personId, title),
    };
  if (c.roleKind === "committee" && c.committee)
    return {
      heading: `${c.chamberId ? `${l.chamberName(c.chamberId)} ` : ""}${c.committee.name}`,
      href: l.committeeHref(c.committee.id),
      label: changed ? "役が変わった" : c.from === null ? "加わった" : "外れた",
      item: person(c.personId, title === ORDINARY ? null : title),
    };
  const cabinet = c.roleKind === "cabinet" || !c.chamberId;
  const [on, off] = LISTED[cabinet ? "cabinet" : "chamber"];
  return {
    heading: cabinet ? "内閣の役職" : `${l.chamberName(c.chamberId ?? "")}の議長・副議長`,
    href: null,
    label: changed ? "役職が変わった" : c.from === null ? on : off,
    item: person(c.personId, title),
  };
}

const sourceKey = (s: ChangeSource) => `${s.url}|${s.title}|${s.retrievedAt}`;

/** 日付ごと（新しい順）に、まとまりごとにまとめる。まとまりと行の並びは、記録の並び（院・種類・委員会・五十音）のまま */
export function changeDays(changes: readonly Change[], links: ChangeLinks): ChangeDay[] {
  const days = new Map<string, Change[]>();
  for (const c of changes) days.set(c.date, [...(days.get(c.date) ?? []), c]);
  return [...days]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([date, list]) => {
      const groups = new Map<string, ChangeGroup>();
      for (const c of list) {
        const p = place(c, links);
        const g: ChangeGroup = groups.get(p.heading) ?? {
          heading: p.heading,
          href: p.href,
          lines: [],
          sources: [],
        };
        groups.set(p.heading, g);
        const line = g.lines.find((x) => x.label === p.label);
        if (line) line.items.push(p.item);
        else g.lines.push({ label: p.label, items: [p.item] });
        if (!g.sources.some((s) => sourceKey(s) === sourceKey(c.source))) g.sources.push(c.source);
      }
      return { date, count: list.length, groups: [...groups.values()] };
    });
}

/** 議員のページに出す1行（その人の変更だけ。新しい順） */
export interface PersonChange {
  date: string;
  /** リンクにする所（委員会など）と、その前後の文 */
  subject: { name: string; href: string | null } | null;
  text: string;
  source: ChangeSource;
}

export function personChanges(changes: readonly Change[], links: ChangeLinks): PersonChange[] {
  return [...changes].reverse().flatMap((c): PersonChange[] => {
    if (c.kind === "org" || c.kind === "dissolution" || c.kind === "general-election") return [];
    const at = { date: c.date, source: c.source };
    if (c.kind === "member")
      return [
        {
          ...at,
          subject: null,
          text: `${links.chamberName(c.chamberId)}の議員一覧に${c.change === "joined" ? "新しく載った" : "載らなくなった"}`,
        },
      ];
    if (c.kind === "faction")
      return [{ ...at, subject: null, text: `会派：${c.from.name} → ${c.to.name}` }];
    if (c.kind === "party" || c.kind === "party-leader") {
      const [on, off] = LISTED.party;
      return [
        {
          ...at,
          subject: { name: c.party.name, href: links.partyHref(c.party.id) },
          text:
            c.kind === "party"
              ? `所属国会議員の一覧に${c.change === "listed" ? on : off}`
              : c.from === null
                ? `代表者（${c.to}）として${on}`
                : c.to === null
                  ? `代表者（${c.from}）として${off}`
                  : `代表者の肩書き ${c.from} → ${c.to}`,
        },
      ];
    }
    const text =
      c.from === null
        ? `${c.to}に加わった`
        : c.to === null
          ? `${c.from}から外れた`
          : `${c.from} → ${c.to}`;
    if (c.roleKind === "committee" && c.committee)
      return [
        {
          ...at,
          subject: { name: c.committee.name, href: links.committeeHref(c.committee.id) },
          text,
        },
      ];
    const list = c.roleKind === "cabinet" ? "内閣の役職" : "院の役職";
    const [on, off] = LISTED[c.roleKind === "cabinet" ? "cabinet" : "chamber"];
    return [
      {
        ...at,
        subject: null,
        text:
          c.from === null
            ? `${list}：${c.to}として${on}`
            : c.to === null
              ? `${list}：${c.from}として${off}`
              : `${list}：${c.from} → ${c.to}`,
      },
    ];
  });
}

/** 月（YYYY-MM）の一覧（新しい順） */
export function monthsOf(dates: readonly string[]): string[] {
  return [...new Set(dates.map((d) => d.slice(0, 7)))].sort().reverse();
}

/** 「2026-12」→「2026年12月」 */
export const monthLabel = (month: string): string => {
  const [y, m] = month.split("-");
  return `${Number(y)}年${Number(m)}月`;
};
