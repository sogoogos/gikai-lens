/**
 * 議員一覧から外れた議員（辞職・死去・失職・院を移ったなど）の在職を終わらせ、元議員として残す（docs/plan.md の決定事項35）。
 *
 * - 終わりの日は、一覧に載っていないのを確かめた日（一覧の「〇日現在」。それが古いままなら取得日）の前日にし、
 *   議員でなくなった日ではないと注記する。
 *   公式の資料で日が分かったら、運営者が登録したもの（data/curated/departures/）で置き換える
 * - 議員でなくなった理由は記録しない
 * - 議員一覧は中身が入れ替わるので、元議員の値の出典は、載っていたときの版を別の記録として残す
 * - 一度に多くの議員が外れたら（選挙のあとなど）、その院は前回のデータのまま進む（決定事項47）。新しく載った人と
 *   同じ人かもしれないときは、取り込みを止める（どちらも人が確かめる）
 */
import type { CuratedDeparture, Membership, Person, Role, Source } from "@gikai-lens/schema";
import { unregisteredHereditary } from "../curated/hereditary.ts";
import { dayBefore } from "../util/date.ts";
import { CHAMBER_IDS } from "./kokkai-districts.ts";

/**
 * 一度に一覧から外れてよい、院ごとの人数。これを超えたら、選挙のあとなどとみて、その院は前回のデータのまま進む
 * （選挙のあとの在職の切り替えは、まだ作っていない）
 */
export const MAX_DEPARTURES = 10;

/** 院ごとの、注記に書く一覧の名前 */
const LIST_NAME: Record<string, string> = {
  [CHAMBER_IDS.shugiin]: "衆議院の議員一覧",
  [CHAMBER_IDS.sangiin]: "参議院の議員一覧",
};
const HOUSE: Record<string, string> = {
  [CHAMBER_IDS.shugiin]: "衆議院",
  [CHAMBER_IDS.sangiin]: "参議院",
};

/**
 * 議員一覧で確かめた日と、注記での書き方。ふつうは一覧の「〇日現在」。それが、前の版の一覧を初めて取得した日より前なら、
 * 日付を変えずに名前だけ変わった（または、前の版より古い日付が付いた）とみて、今回の取得日を使う。
 * 前の版にはその変化がなかったので、「〇日現在」を使うと、確かめていない日を書くことになるため
 */
export function listConfirmedOn(list: {
  /** 一覧の時点（「〇日現在」） */
  asOf: string;
  /** 今回の一覧の取得日 */
  retrievedOn: string;
  /** 前の版の一覧を初めて取得した日（前回のデータの出典の取得日）。なければ undefined */
  lastVersionOn: string | undefined;
}): { date: string; label: string } {
  return list.lastVersionOn !== undefined && list.asOf < list.lastVersionOn
    ? { date: list.retrievedOn, label: `${list.retrievedOn}取得` }
    : { date: list.asOf, label: `${list.asOf}現在` };
}

/**
 * 繰上当選・補欠選挙で入った議員の、在職の始まり（議員一覧で初めて確かめた日）と、注記での書き方。
 * 前回からいる人は、初めて確かめた日と、そのときの書き方（「現在」か「取得」か）を引き継ぐ
 */
export function firstConfirmed(
  prev: Pick<Membership, "from" | "electedVia"> | undefined,
  seen: { date: string; label: string },
): { date: string; label: string } {
  if (!prev) return seen;
  const label = /（(\d{4}-\d{2}-\d{2}(?:現在|取得))）で確かめた日$/.exec(
    prev.electedVia.note ?? "",
  )?.[1];
  return { date: prev.from, label: label ?? `${prev.from}現在` };
}

const maxDate = (...dates: string[]) => dates.sort().at(-1) as string;

/** 在職の ID：同じ院に戻った人は、2つ目から番号を付ける（前の在職の記録を残すため） */
export function membershipId(
  personId: string,
  chamberId: string,
  prev: readonly Membership[],
): string {
  const base = `ms-${personId}-${chamberId.replace(/^kokkai-/, "")}`;
  const ids = new Set(prev.map((m) => m.id));
  let id = base;
  for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
  return id;
}

/**
 * 前回いて、今回の一覧にいない議員の在職を終わらせる。
 * 会派への所属も同じ日で終える（在職が終わったあとに続く所属を残さない）
 */
export function closeDeparted(args: {
  chamberId: string;
  /** 一覧の時点（「〇日現在」） */
  asOf: string;
  /** 今回の一覧の取得日 */
  retrievedOn: string;
  /** その人が載っていた、前の版の一覧を初めて取得した日（listConfirmedOn） */
  lastVersionOn: (m: Membership) => string | undefined;
  prevMemberships: readonly Membership[];
  /** 今回の一覧にいる人 */
  listed: ReadonlySet<string>;
  /** 載っていないのを確かめた一覧の出典（五十音の行でページが分かれる院は、その人が載っていたページ） */
  listSourceId: (m: Membership) => string;
}): { departed: Membership[]; problems: string[] } {
  const { chamberId, asOf } = args;
  const gone = args.prevMemberships.filter(
    (m) => m.chamberId === chamberId && m.to === null && !args.listed.has(m.personId),
  );
  if (gone.length > MAX_DEPARTURES)
    return {
      departed: [],
      problems: [
        `前回の${HOUSE[chamberId]}議員のうち ${gone.length}人が議員一覧にいない（解散・任期満了など。選挙のあとの在職の切り替えは、まだ作っていない。人が確かめる）`,
      ],
    };
  return {
    problems: [],
    departed: gone.map((m) => {
      const last = m.affiliations.at(-1);
      const confirmed = listConfirmedOn({
        asOf,
        retrievedOn: args.retrievedOn,
        lastVersionOn: args.lastVersionOn(m),
      });
      const before = dayBefore(confirmed.date);
      // 在職や最後の会派の所属の始まりより前にはしない（同じ日付の一覧で会派が変わり、続けて外れたときなど）
      const to = maxDate(before, m.from, last?.value?.from ?? m.from);
      return endMembership(m, to, {
        sourceId: args.listSourceId(m),
        note: `議員でなくなった日ではなく、${LIST_NAME[chamberId]}（${confirmed.label}）に載っていないことを確かめた日${to === before ? "の前日" : ""}`,
      });
    }),
  };
}

/**
 * 在職の終わりの日と、最後の会派の所属の終わりの日をそろえて書く。
 * 項目の並びはスキーマの順にする（翌日に読み直して書き出したとき、並びだけの差分を出さないため）
 */
/** 在職を、その日で終える（会派への所属の最後の1つも同じ日で終える） */
export function endMembership(
  m: Membership,
  to: string,
  end: NonNullable<Membership["end"]>,
): Membership {
  const i = m.affiliations.length - 1;
  return {
    id: m.id,
    personId: m.personId,
    chamberId: m.chamberId,
    electionId: m.electionId,
    from: m.from,
    to,
    end,
    districtId: m.districtId,
    electedVia: m.electedVia,
    timesElected: m.timesElected,
    ...(m.electedIn ? { electedIn: m.electedIn } : {}),
    affiliations: m.affiliations.map((a, j) =>
      j === i && a.value ? { ...a, value: { ...a.value, to } } : a,
    ),
  };
}

const noSpace = (s: string | null) => (s ?? "").replace(/[\s　]/g, "");
/** 部分日付どうしが矛盾しないか（分からないときは矛盾しない） */
const compatible = (a: string | null, b: string | null) =>
  a === null || b === null || a.startsWith(b) || b.startsWith(a);

/**
 * 外れた議員と、今回初めて出てきた人が、同じ人かもしれないか（氏名・ふりがなが変わった、同じ晩に院を移ったなど）。
 * 氏名かふりがながそのまま同じか、姓か名のふりがなが同じで生年が矛盾しないとき
 */
export function maybeSamePerson(a: Person, b: Person): boolean {
  if (noSpace(a.name.value) === noSpace(b.name.value)) return true;
  const ka = (a.nameKana.value ?? "").split(/[\s　]+/);
  const kb = (b.nameKana.value ?? "").split(/[\s　]+/);
  if (ka.join("") === kb.join("")) return true;
  return (
    (ka[0] === kb[0] || ka.at(-1) === kb.at(-1)) && compatible(a.birthDate.value, b.birthDate.value)
  );
}

/**
 * 両院のいまの議員どうしが、同じ人かもしれないか。氏名かふりがなが同じで、生年が矛盾しないとき
 * （maybeSamePerson より狭い。どちらの院にもいる、名字だけが同じ人などを拾わないため）
 */
export function sameNameAndBirth(a: Person, b: Person): boolean {
  return (
    (noSpace(a.name.value) === noSpace(b.name.value) ||
      noSpace(a.nameKana.value) === noSpace(b.nameKana.value)) &&
    compatible(a.birthDate.value, b.birthDate.value)
  );
}

/**
 * 衆議院の議員と突き合わせる、前回の人。同じ読みの別人を同じ人にしないよう、参議院のいまの議員は除く。
 * ただし、参議院の議員でなくなったと運営者が登録した人は残す（衆議院へ移った人を、同じ ID につなぐため）
 */
export function shugiinMatchPool(
  prev: { people: Person[]; memberships: Membership[] },
  registered: readonly Pick<CuratedDeparture, "membershipId">[],
): Person[] {
  const left = new Set(registered.map((d) => d.membershipId));
  const serving = new Set(
    prev.memberships
      .filter((m) => m.chamberId === CHAMBER_IDS.sangiin && m.to === null && !left.has(m.id))
      .map((m) => m.personId),
  );
  return prev.people.filter((p) => !serving.has(p.id));
}

/**
 * 衆議院の解散中に参議院の議員一覧に載った、解散したときの衆議院議員（決定事項47）。解散の日に衆議院議員でなくなって
 * いるので、衆議院の在職を解散の日で終え、衆議院のいまの議員から除く（同じ ID で参議院の議員にするため。衆議院の
 * 議員一覧から外れるのを、総選挙のあとまで待てない）。衆議院の役職（議長・副議長）も除く
 */
export function endAtDissolution<
  T extends { people: Person[]; memberships: Membership[]; roles: Role[]; sources?: Source[] },
>(
  shugiin: T,
  moved: ReadonlySet<string>,
  dissolution: { date: string; sourceId: string; locator?: string | undefined },
): { shugiin: T; ended: Membership[] } {
  const ended = shugiin.memberships
    .filter((m) => moved.has(m.personId) && m.to === null)
    .map((m) =>
      endMembership(m, dissolution.date, {
        sourceId: dissolution.sourceId,
        ...(dissolution.locator ? { locator: dissolution.locator } : {}),
        note: "衆議院の解散の日",
      }),
    );
  const rest = {
    people: shugiin.people.filter((p) => !moved.has(p.id)),
    memberships: shugiin.memberships.filter((m) => !moved.has(m.personId)),
    roles: shugiin.roles.filter((r) => !moved.has(r.personId)),
  };
  // 移った人だけが使っていた出典（その人の議員プロフィール）は、衆議院の議員の出典から外す。終えた在職が使う出典は、
  // 元議員の手順が前回の記録から引き継ぐ（残すと、どこからも使われない出典になる）
  const before = sourceIdsOf([shugiin.people, shugiin.memberships, shugiin.roles]);
  const after = sourceIdsOf([rest.people, rest.memberships, rest.roles]);
  const sources = shugiin.sources?.filter((s) => !before.has(s.id) || after.has(s.id));
  return { shugiin: { ...shugiin, ...rest, ...(sources ? { sources } : {}) }, ended };
}

export interface FormerMembersInput {
  prev: { people: Person[]; memberships: Membership[]; sources: Source[] };
  /** 今回の一覧で作った、両院のいまの議員（院ごと） */
  currentPeople: Person[][];
  /** 今回の一覧から外れていた議員の在職（closeDeparted で終わらせたもの） */
  departed: Membership[];
  /** 衆議院の解散中に参議院へ移った人の、解散の日で終えた衆議院の在職（endAtDissolution） */
  dissolved?: Membership[];
  /** 今回の両院の議員のデータの出典（議員一覧など、中身が入れ替わるもの） */
  liveSources: Source[];
  /** 運営者が登録した、在職の終わりの日 */
  registered: CuratedDeparture[];
}

export interface FormerMembers {
  /** いまはどちらの院の議員でもない人 */
  people: Person[];
  /** 終わった在職（いま別の院の議員になっている人の、前の院の在職を含む） */
  memberships: Membership[];
  /**
   * 元議員の人の記録と、終わった在職が使う出典（議員一覧の前の版と、登録した資料を含む。ほかの手順の出典と重なるものもある）。
   * 世襲の登録などを反映したあとの人の記録を渡す（反映する前の記録から集めると、登録の出典を差し替えたときに、
   * 使われない出典が残る）
   */
  sourcesFor: (people: readonly Person[]) => Source[];
  /** 夜間の Pull Request の本文に出す知らせ */
  notes: string[];
  /** これがあれば書き出さない */
  problems: string[];
}

/** 出典の ID をすべて集める */
export function sourceIdsOf(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) sourceIdsOf(v, out);
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) {
      if (k === "sourceId" && typeof v === "string") out.add(v);
      else if (k === "sourceIds" && Array.isArray(v)) for (const id of v) out.add(String(id));
      else sourceIdsOf(v, out);
    }
  return out;
}

/** 出典の ID を置き換える（置き換えない ID はそのまま） */
function replaceSourceIds<T>(value: T, ids: ReadonlyMap<string, string>): T {
  if (Array.isArray(value)) return value.map((v) => replaceSourceIds(v, ids)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      k === "sourceId" && typeof v === "string" ? (ids.get(v) ?? v) : replaceSourceIds(v, ids),
    ]),
  ) as T;
}

/** 載っていたときの版の出典の ID（取得日を付ける。同じ版を使う元議員は、1つの記録を共有する） */
export const frozenSourceId = (s: Pick<Source, "id" | "retrievedAt">) =>
  `${s.id}-${s.retrievedAt.replace(/-/g, "")}`;

/** 登録した資料の出典の ID */
const registeredSourceId = (id: string) => `src-curated-departure-${id}`;
/** 終わりの日が、運営者の登録によるものか */
const isRegistered = (m: Membership) => m.end?.sourceId === registeredSourceId(m.id);

export function buildFormerMembers(input: FormerMembersInput): FormerMembers {
  const problems: string[] = [];
  const notes: string[] = [];
  const { prev } = input;
  const prevPeople = new Map(prev.people.map((p) => [p.id, p]));
  const prevSources = new Map(prev.sources.map((s) => [s.id, s]));
  const currentPeople = input.currentPeople.flat();
  const currentIds = new Set(currentPeople.map((p) => p.id));
  const departedIds = new Set(input.departed.map((m) => m.id));
  const registeredIds = new Set(input.registered.map((r) => r.membershipId));

  // 氏名が変わっただけの人・院を移った人を、別の人として残さない（ID と URL が変わってしまう）。
  // 運営者が在職の終わりを登録していれば、その院の議員でなくなったことを確かめてあるので止めない
  const isNew = (p: Person) => !prevPeople.has(p.id);
  const newcomers = currentPeople.filter(isNew);
  for (const m of input.departed) {
    const p = prevPeople.get(m.personId);
    if (!p) {
      problems.push(`一覧から外れた議員 ${m.personId} が、前回のデータの人にいない`);
      continue;
    }
    for (const n of newcomers) {
      if (!maybeSamePerson(p, n)) continue;
      const who = `議員一覧から外れた ${p.name.value}（${p.id}）と、新しく載った ${n.name.value}`;
      if (registeredIds.has(m.id))
        notes.push(
          `${who}（${n.id}）は、同じ人かもしれないが、${p.name.value} の在職の終わりが登録されているので、別の人として進めた。院を移った同じ人なら、マージせずに、main の data/normalized/people/${p.id}.json のふりがなと生年を新しい院の資料の書き方に直して pnpm data:lastmod data/normalized を動かす（どちらかが合わないので、同じ ID につながらなかった）。次の晩に同じ ID につながる`,
        );
      else
        problems.push(
          `${who} が、同じ人かもしれない。同じ院で氏名が変わっただけの人なら、data/normalized/people/${p.id}.json の氏名とふりがなを直して pnpm data:lastmod data/normalized を動かす。院を移った人か別の人なら、data/curated/departures/${m.id}.json を登録する（日が分からなければ lastDay と source は null）。次の晩に、院を移った人は同じ ID につながり、別の人は別の ID で進む`,
        );
    }
    // 前の晩までに、もう一方の院で別の ID が付いてしまった人
    for (const n of currentPeople)
      if (!isNew(n) && n.id !== p.id && sameNameAndBirth(p, n))
        notes.push(
          `議員一覧から外れた ${p.name.value}（${p.id}）と、いまの議員 ${n.name.value}（${n.id}）が、同じ人かもしれない（同じ人に2つの ID が付いているおそれ）。同じ人なら、マージせずに、docs/data-pipeline.md の「在職が終わった議員」にある、ID を1つにまとめる手順で直す。別の人なら、そのままマージしてよい`,
        );
  }
  // 両院の一覧に同時に載っている（前の院の一覧の更新が遅れている、参議院を取得しない晩など）。初めて載った晩だけ知らせる
  input.currentPeople.forEach((mine, i) => {
    const others = input.currentPeople.filter((_, j) => j !== i).flat();
    for (const n of mine.filter(isNew))
      for (const o of others)
        if (sameNameAndBirth(n, o) && !(isNew(o) && o.id < n.id))
          notes.push(
            `新しく載った ${n.name.value}（${n.id}）と、もう一方の院の議員 ${o.name.value}（${o.id}）が、同じ人かもしれない。同じ人なら、この Pull Request はマージせずに、前の院の議員一覧から外れるのを待つ（マージすると、同じ人に2つの ID が付く）`,
          );
  });

  // 議員一覧は中身が入れ替わるので、外れた議員の値の出典は、載っていたときの版（前回の記録）を残す。
  // 議員ごとのページの出典は、その人だけのものなので、前回の記録をそのまま使う
  const liveIds = new Set(input.liveSources.map((s) => s.id));
  const frozen = new Map<string, Source>();
  const freeze = new Map<string, string>();
  const keepVersion = <T>(value: T): T => {
    for (const id of sourceIdsOf(value)) {
      const s = prevSources.get(id);
      if (!s || !liveIds.has(id) || freeze.has(id)) continue;
      const fid = frozenSourceId(s);
      freeze.set(id, fid);
      frozen.set(fid, { ...s, id: fid });
    }
    return replaceSourceIds(value, freeze);
  };

  const justLeft = new Set(input.departed.map((m) => m.personId));
  const ended = [
    ...prev.memberships.filter((m) => m.to !== null),
    // 終わりの日の出典だけは、載っていないことを確かめた今回の一覧か、国会会期一覧（項目の並びは変えない）
    ...[...input.departed, ...(input.dissolved ?? [])].map((m) => ({
      ...keepVersion(m),
      ...(m.end ? { end: m.end } : {}),
    })),
  ];
  const withMembership = new Set(ended.map((m) => m.personId));
  const people = prev.people
    .filter((p) => !currentIds.has(p.id) && withMembership.has(p.id))
    .map((p) => (justLeft.has(p.id) ? keepVersion(p) : p))
    // 世襲は、いまの議員と同じく毎晩「まだ登録していない」に戻し、あとで登録を反映する（取り下げた登録を残さないため）。
    // 出典は議員プロフィール（性別の「データなし」と同じ）
    .map((p) => ({ ...p, hereditary: unregisteredHereditary(p.gender.sourceId) }));

  // 運営者が登録した終わりの日で置き換える
  const registeredSources = new Map<string, Source>();
  const byId = new Map(ended.map((m) => [m.id, m]));
  const open = new Set(
    prev.memberships.filter((m) => m.to === null && !departedIds.has(m.id)).map((m) => m.id),
  );
  for (const r of input.registered) {
    const where = `data/curated/departures/${r.membershipId}.json`;
    const m = byId.get(r.membershipId);
    const p = prevPeople.get(r.personId);
    if (!m) {
      if (open.has(r.membershipId))
        notes.push(
          `${where}：在職の終わりの登録があるが、${r.name}はまだ議員一覧に載っているので使っていない`,
        );
      else problems.push(`${where}：在職 ${r.membershipId} がデータにない`);
      continue;
    }
    if (m.personId !== r.personId || noSpace(p?.name.value ?? null) !== noSpace(r.name)) {
      problems.push(
        `${where}：人 ${r.personId}「${r.name}」が、在職の人 ${m.personId}「${prevPeople.get(m.personId)?.name.value}」と違う`,
      );
      continue;
    }
    if (r.lastDay === null || r.source === null) continue; // 日は取り込みが決めたまま
    const lastFrom = m.affiliations.at(-1)?.value?.from ?? m.from;
    // 一覧に載っていないのを確かめた日（取り込みが決めた終わりの日の翌日まで）より後は、日の打ち間違いとみる
    if (m.to !== null && !isRegistered(m) && dayBefore(r.lastDay) > m.to) {
      problems.push(
        `${where}：終わりの日 ${r.lastDay} が、議員一覧に載っていないのを確かめた日より後（取り込みが決めた終わりの日は ${m.to}）`,
      );
      continue;
    }
    if (r.lastDay < m.from || r.lastDay < lastFrom || r.lastDay > r.source.retrievedAt) {
      problems.push(
        `${where}：終わりの日 ${r.lastDay} が、在職の始まり（${m.from}）・最後の会派の所属の始まり（${lastFrom}）より前か、資料を確かめた日（${r.source.retrievedAt}）より後`,
      );
      continue;
    }
    const sourceId = registeredSourceId(r.membershipId);
    registeredSources.set(sourceId, { id: sourceId, ...r.source });
    byId.set(
      m.id,
      endMembership(m, r.lastDay, {
        sourceId,
        note: `運営者が資料で確かめて登録（${r.checkedAt}）`,
      }),
    );
  }

  for (const m of input.departed) {
    if (registeredSources.has(registeredSourceId(m.id))) continue;
    notes.push(
      `${HOUSE[m.chamberId]}議員 ${prevPeople.get(m.personId)?.name.value}（${m.personId}）が議員一覧にいないので、在職を ${m.to} で終わらせた（議員でなくなった日ではない）。公式の資料で日が分かったら、data/curated/departures/${m.id}.json に登録する`,
    );
  }

  const memberships = [...byId.values()];
  // 取り込みが決めた日は残していないので、登録を消しても元の日には戻らない
  for (const m of memberships)
    if (isRegistered(m) && !registeredSources.has(registeredSourceId(m.id)))
      notes.push(
        `在職 ${m.id} の終わりの日 ${m.to} は登録したものだが、いまは data/curated/departures/${m.id}.json に日の登録がない。日はそのまま残している`,
      );
  const available = new Map([
    ...prevSources,
    ...input.liveSources.map((s): [string, Source] => [s.id, s]),
    ...frozen,
    ...registeredSources,
  ]);
  const formerIds = new Set(people.map((p) => p.id));
  const sourcesFor = (latest: readonly Person[]) =>
    [...sourceIdsOf([latest.filter((p) => formerIds.has(p.id)), memberships])].flatMap((id) => {
      const s = available.get(id);
      return s ? [s] : [];
    });
  return { people, memberships, sourcesFor, notes, problems };
}
