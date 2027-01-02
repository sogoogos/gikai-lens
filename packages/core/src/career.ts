/**
 * 議員ページの「国会と内閣での経歴」（決定事項90）。選挙の当選（院の公式のプロフィール）と、歴代の内閣での役職
 * （首相官邸の名簿と、名簿のない時期は国会会議録の肩書き）を、新しい順に並べる。
 * 学歴・職歴は、全員を同じ深さでそろえられる公式の資料がないので扱わない
 */
import type { CabinetHistory, CabinetPost, Dataset, ElectedIn } from "@gikai-lens/schema";
import { electedInLabels } from "./elected-in.ts";

export interface CareerItem {
  /** 並べるための日付（YYYY-MM-DD） */
  date: string;
  /** 「2017年8月」 */
  when: string;
  kind: "election" | "post";
  text: string;
  /** 内閣の名前。総選挙などは空 */
  sub: string | null;
  /** 特命担当大臣などの担当（「担当：金融、経済再生」） */
  charge?: string;
  sourceIds: string[];
  /** 役職を国会会議録で確かめた（when は、その役職での発言が最初に載った月で、就いた月ではない） */
  byRecord?: true;
}

const monthOf = (iso: string) => `${Number(iso.slice(0, 4))}年${Number(iso.slice(5, 7))}月`;

/** 役職の名前か（「〇〇担当」だけの行や、法律の指定の行は、役職の名前に添えない） */
const isOffice = (t: string) =>
  /(大臣|長官|委員長|政務官|政務次官|補佐官)$/.test(t.replace(/[（〔(［].*$/, "")) &&
  !/指定大臣/.test(t);
/** 担当を書き添える役職（名前だけでは、何を受け持つか分からない）：「内閣府特命担当大臣（金融）」 */
const CHARGED = /^(内閣府特命担当大臣|内閣総理大臣補佐官|国務大臣)\s*(?:[（〔(［](.*)[）〕)］])?$/;
const withoutCharge = (t: string) => CHARGED.exec(t)?.[1] ?? t;

/** 役職の名前。「〇〇担当」だけの人（担当大臣・補佐官など）は、担当をそのまま出す */
export function officeNames(titles: readonly string[]): string {
  const offices = titles.filter(isOffice);
  return [...new Set((offices.length > 0 ? offices : titles).map(withoutCharge))].join("・");
}

/** 何を受け持つか（「金融」「経済再生」）。役職の名前で分かるもの（財務大臣など）が1つでもあれば出さない */
export function chargesOf(titles: readonly string[]): string[] {
  const offices = titles.filter(isOffice);
  if (offices.length === 0 || offices.some((t) => !CHARGED.test(t))) return [];
  return [
    ...new Set(
      titles
        .filter((t) => !/指定大臣/.test(t))
        .flatMap((t) => {
          const inside = CHARGED.test(t) ? (CHARGED.exec(t)?.[2] ?? "") : t;
          return inside
            .replace(/[（(](?:平成|令和)[^）)]*[）)]/g, "") // 受け持った日の書き添え
            .replace(/^[（〔(［]|[）〕)］]$/g, "")
            .split(/[、，\s　]+/);
        })
        .map((x) => x.replace(/(?:等)?担当(?:大臣)?$/, ""))
        .filter((x) => x !== ""),
    ),
  ];
}
/** 担当は、はじめの3つまで出す（名簿の順） */
const CHARGES_SHOWN = 3;
const chargeText = (charges: readonly string[]) =>
  charges.length === 0
    ? null
    : `担当：${charges.slice(0, CHARGES_SHOWN).join("、")}${charges.length > CHARGES_SHOWN ? "など" : ""}`;

/**
 * 内閣の途中で退いたか。国土交通大臣などに就いたまま、兼ねていた特命担当だけを外れたときは、退いたとみない
 */
function hasLeft(posts: readonly CabinetPost[]): boolean {
  const main = posts.filter((p) => p.titles.some((t) => isOffice(t) && !CHARGED.test(t)));
  return main.length > 0 ? main.every((p) => p.to !== null) : posts.some((p) => p.to !== null);
}

/**
 * 会議録で確かめた役職は、間の1つの内閣で発言が見つからなくても、同じ役職なら1つにまとめる（国会がほとんど開かれない
 * 短い内閣がある）。内閣の名前は、確かめられたものだけを並べる
 */
const RECORD_GAP = 2;

/**
 * 1人分の役職を、始まった順にまとめる。続く内閣で同じ役職なら1つにする。
 * 間の内閣で外れているとき、途中で退いたあと・途中から就いたとき、受け持つ担当がすべて替わったときは、まとめない
 */
export function cabinetItems(history: CabinetHistory, personId: string): CareerItem[] {
  const index = new Map(history.cabinets.map((c, i) => [c.id, i]));
  const groups = new Map<string, CabinetPost[]>();
  for (const p of history.posts) {
    if (p.personId !== personId) continue;
    // 同じ内閣で一緒に始まった役職は、1行に並べる。会議録で確かめた役職は、始まりが分からないので1つずつ
    const key = `${p.cabinetId}/${p.from ?? ""}/${p.basis === "speech" ? p.titles.join() : ""}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const items = [...groups.values()].map((ps) => {
    const first = ps[0] as CabinetPost;
    const at = index.get(first.cabinetId) as number;
    const cabinet = history.cabinets[at] as CabinetHistory["cabinets"][number];
    return {
      date: first.from ?? cabinet.startedOn,
      name: officeNames(ps.flatMap((p) => p.titles)),
      charges: chargesOf(ps.flatMap((p) => p.titles)),
      cabinets: [cabinet.name],
      until: at,
      at,
      byRecord: first.basis === "speech",
      gap: false,
      midway: first.basis === "roster" && first.from !== null && first.from !== cabinet.startedOn,
      left: hasLeft(ps),
      sourceIds: [
        ...new Set(ps.flatMap((p) => [p.sourceId, ...(p.fromSourceId ? [p.fromSourceId] : [])])),
      ],
    };
  });
  items.sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at);
  const merged: typeof items = [];
  for (const it of items) {
    const same = merged.findLast((m) => m.name === it.name && m.byRecord === it.byRecord);
    // 特命担当大臣などは、受け持ちがすべて替わったら別の項目にする
    const keeps =
      it.charges.length === 0 || it.charges.some((c) => same?.charges.includes(c) ?? false);
    if (
      same &&
      keeps &&
      it.at - same.until <= (it.byRecord ? RECORD_GAP : 1) &&
      !it.midway &&
      !same.left
    ) {
      same.gap ||= it.at > same.until + 1;
      same.until = it.until;
      same.left = it.left;
      same.cabinets.push(...it.cabinets);
      same.charges = [...new Set([...same.charges, ...it.charges])];
      same.sourceIds = [...new Set([...same.sourceIds, ...it.sourceIds])];
    } else merged.push({ ...it });
  }
  return merged.map((m): CareerItem => {
    const charge = chargeText(m.charges);
    return {
      date: m.date,
      when: monthOf(m.date),
      kind: "post" as const,
      text: m.name,
      sub:
        m.cabinets.length > 2 && !m.gap
          ? `${m.cabinets[0]}〜${m.cabinets.at(-1)}`
          : m.cabinets.join("、"),
      sourceIds: m.sourceIds,
      ...(charge ? { charge } : {}),
      ...(m.byRecord ? { byRecord: true as const } : {}),
    };
  });
}

/** 総選挙の回 → 日付、通常選挙の年 → 日付と当選者（参議院） */
export interface ElectionDates {
  byTerm: ReadonlyMap<number, string>;
  /** winners は、候補者ごとの結果がある回の、当選者の人のID。確かめられない回は null */
  byYear: ReadonlyMap<number, { date: string; winners: ReadonlySet<string> | null }>;
}

export function electionDates(
  ds: Pick<Dataset, "chambers" | "elections" | "pastElections" | "candidateResults">,
): ElectionDates {
  const termed = new Set(ds.chambers.filter((c) => c.slug === "shugiin").map((c) => c.id));
  const term = (name: string) => Number(/第(\d+)回/.exec(name)?.[1]);
  const houses = [
    ...(ds.pastElections?.olderDates ?? []),
    ...(ds.pastElections?.rounds ?? []),
    ...ds.elections.filter((e) => termed.has(e.chamberId)),
  ];
  // 当選者がだれも議員のデータに結ばれていない回（結果がない回も）は、本人がいるかを確かめられないので null
  const winnersOf = (electionId: string) => {
    const ids = ds.candidateResults.flatMap((r) =>
      r.electionId === electionId && r.elected && r.personId ? [r.personId] : [],
    );
    return ids.length > 0 ? new Set(ids) : null;
  };
  return {
    byTerm: new Map(houses.map((e) => [term(e.name), e.date])),
    byYear: new Map(
      ds.elections
        .filter((e) => !termed.has(e.chamberId))
        .map((e) => [Number(e.date.slice(0, 4)), { date: e.date, winners: winnersOf(e.id) }]),
    ),
  };
}

interface ElectionItem extends CareerItem {
  /** 総選挙の回（続いた当選をまとめるときに使う） */
  term?: number;
}

/** 当選の項目。日が分からない回は、年だけか、回だけを出す */
export function electionItems(
  electedIn: readonly ElectedIn[],
  chamberName: string,
  dates: ElectionDates,
  sourceId: string,
  personId: string,
): ElectionItem[] {
  const item = { kind: "election" as const, sub: null, sourceIds: [sourceId] };
  /** 通常選挙（3年ごと）の年か。通常選挙のデータがなければ、決めつけない */
  const inCycle = (year: number) =>
    dates.byYear.size === 0 || [...dates.byYear.keys()].some((y) => (y - year) % 3 === 0);
  return electedIn.map((x): ElectionItem => {
    if ("year" in x) {
      const round = dates.byYear.get(x.year);
      // 候補者ごとの結果がある回は、当選者に本人がいるときだけ、通常選挙での当選とする（同じ年に、補欠選挙や繰上で
      // 当選した人もいる）。結果がない回は、通常選挙の年かどうかだけで見る
      const regular = round?.winners ? round.winners.has(personId) : inCycle(x.year);
      return {
        ...item,
        date: regular && round ? round.date : `${x.year}-07-01`,
        when: regular && round ? monthOf(round.date) : `${x.year}年`,
        text: `${chamberName}議員に当選${regular ? "" : "（補欠選挙か繰上当選）"}`,
      };
    }
    const date = dates.byTerm.get(x.term);
    if (x.via !== "general")
      return {
        ...item,
        // その回の総選挙より後で、次の回より前。月は分からない
        date: `${date ?? "0000-00-00"}~`,
        when: date ? `${Number(date.slice(0, 4))}年より後` : "",
        text: `${chamberName}議員に当選（${electedInLabels([x])[0]}）`,
      };
    return {
      ...item,
      date: date ?? "0000-00-00",
      when: date ? monthOf(date) : "",
      text: `第${x.term}回総選挙で当選`,
      term: x.term,
    };
  });
}

/** 新しい順に並べ（同じ日なら役職が上）、間に役職がなく続けて当選した総選挙は1行にまとめる */
export function mergeCareer(items: readonly ElectionItem[]): CareerItem[] {
  const sorted = [...items].sort(
    (a, b) => b.date.localeCompare(a.date) || (a.kind === "post" ? -1 : b.kind === "post" ? 1 : 0),
  );
  const out: (ElectionItem & { first?: number })[] = [];
  for (const it of sorted) {
    const last = out.at(-1);
    if (last?.term && it.term && (last.first ?? last.term) === it.term + 1) {
      last.first = it.term;
      last.text = `第${it.term}〜${last.term}回総選挙で当選`;
      last.when = it.when;
      last.sourceIds = [...new Set([...last.sourceIds, ...it.sourceIds])];
    } else out.push({ ...it });
  }
  return out.map(({ term: _, first: __, ...rest }) => rest);
}

/** 議員ページの「国会と内閣での経歴」（新しい順）。役職のデータがなければ、当選だけ */
export function careerOf(
  ds: Pick<
    Dataset,
    | "chambers"
    | "elections"
    | "pastElections"
    | "candidateResults"
    | "memberships"
    | "cabinetHistory"
  >,
  personId: string,
  dates: ElectionDates = electionDates(ds),
): CareerItem[] {
  const chamberName = new Map(ds.chambers.map((c) => [c.id, c.name]));
  return mergeCareer([
    ...ds.memberships
      .filter((m) => m.personId === personId && m.electedIn?.value)
      .flatMap((m) =>
        electionItems(
          m.electedIn?.value ?? [],
          chamberName.get(m.chamberId) ?? "",
          dates,
          m.electedIn?.sourceId ?? "",
          personId,
        ),
      ),
    ...(ds.cabinetHistory ? cabinetItems(ds.cabinetHistory, personId) : []),
  ]);
}
