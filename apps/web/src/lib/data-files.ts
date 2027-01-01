/**
 * データ配布ページ（/data/。#125、決定事項34）で配る表。サイトの表示と同じデータから、ビルド時に作る。
 *
 * 配るのは、サイトに出しているデータだけ。次のものは配らない：
 * - 世襲（親族の氏名を含むので、出典と注意書きのあるページでだけ見せる。決定事項57）・性別（確かめられた議員だけなので、出典のあるページでだけ見せる。決定事項60）と、値がまだない項目（本人申告）。載せるようになったら、ここに足す
 * - 政治資金（サイトに載せるまでは準備中。載せたあとに、配る形を決めて足す。決定事項41）
 * - 政党への所属と政党の役職（利用条件を問い合わせている政党がある。決定事項40。返事を見て、配るかを決める）
 * - 小選挙区で落選した候補者の行のうち、比例復活でも、いまの国会議員でもない人のもの（多くはいまは私人。人数と理由だけを書く）
 */
import {
  affiliationAt,
  compareKana,
  currentMemberships,
  electedInText,
  fundsContext,
  memberDate,
  turnoutRate,
  within,
} from "@gikai-lens/core";
import type {
  CandidateResult,
  Dataset,
  District,
  DistrictKind,
  ElectedVia,
  Election,
  Party,
  Person,
  PickedWord,
  Source,
  SubsidyParty,
  WordPeriod,
  WordYear,
} from "@gikai-lens/schema";
import { SUBSIDY_ITEMS } from "@gikai-lens/schema";
import { formatDate } from "./format.ts";
import { servingConfirmedBy } from "./notes.ts";
import { preliminaryNoteByRound } from "./preliminary.ts";
import { SUBSIDY_LABEL } from "./subsidy-labels.ts";
import { FIELD_LABEL } from "./word-fields.ts";

export type CellValue = string | number | boolean | null;

export interface DataColumn {
  /** JSON の項目名 */
  key: string;
  /** CSV の見出し */
  label: string;
  description: string;
}

export interface DataFile {
  /** ページとファイルの名前（/data/{slug}/・/data/{slug}.csv） */
  slug: string;
  name: string;
  description: string;
  columns: DataColumn[];
  rows: { cells: CellValue[]; sourceIds: string[] }[];
  /** 使うときに知っておくこと */
  notes: string[];
}

export interface DataFileLinks {
  member: (p: Person) => string;
  district: (d: District) => string;
  election: (e: Election) => string;
  party: (p: Party) => string;
  /** 「国会で出た言葉」の月のページ（「2026-03」） */
  words: (month: string) => string;
}

const KIND: Record<DistrictKind, string> = {
  "single-member": "小選挙区",
  "pr-block": "比例代表（ブロック）",
  "councillor-prefectural": "選挙区（参議院）",
  "councillor-national-pr": "比例代表（全国）",
  local: "選挙区",
};
const VIA: Record<ElectedVia, string> = {
  district: "選挙区",
  pr: "比例代表",
  "pr-revival": "比例代表（比例復活）",
  "pr-replacement": "比例代表（繰上当選）",
};
const STATUS = { new: "新", incumbent: "前", former: "元" } as const;
/** 参議院の資料は「現」と書く */
const COUNCILLOR_STATUS = { new: "新", incumbent: "現", former: "元" } as const;
const ROLE_KIND = { cabinet: "内閣", committee: "委員会など", chamber: "院" } as const;
const COMMITTEE_KIND = {
  standing: "常任委員会",
  special: "特別委員会",
  research: "調査会",
  council: "審査会",
  other: "そのほか",
} as const;

type ColumnOf<T> = [key: string, label: string, description: string, get: (x: T) => CellValue];

function table<T>(
  meta: Pick<DataFile, "slug" | "name" | "description" | "notes">,
  items: T[],
  columns: ColumnOf<T>[],
  sourcesOf: (x: T) => (string | undefined)[],
): DataFile {
  return {
    ...meta,
    columns: columns.map(([key, label, description]) => ({ key, label, description })),
    rows: items.map((x) => ({
      cells: columns.map(([, , , get]) => get(x)),
      sourceIds: [...new Set(sourcesOf(x).filter((id): id is string => id !== undefined))],
    })),
  };
}

/**
 * 配る候補者か（当選人・比例復活の人・いまの国会議員）。決定事項34。
 * 議員として載せているだけでは配らない（辞めた議員などを載せるようになっても、落選の行を配らないように）
 */
export function isSharedCandidate(
  r: CandidateResult,
  isServing: (personId: string) => boolean,
): boolean {
  return r.elected || r.prWinner === true || (r.personId !== null && isServing(r.personId));
}

const MEMBER_ID = "議員の ID。ほかの表の「議員ID」と同じもので、変わりません";
const DISTRICT_ID = "選挙区の ID。「国政選挙の選挙区」の表の「選挙区ID」と同じものです";

export function buildDataFiles(ds: Dataset, refDate: string, links: DataFileLinks): DataFile[] {
  const index = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]));
  const people = index(ds.people);
  const chambers = index(ds.chambers);
  const factions = index(ds.factions);
  const districts = index(ds.districts);
  const committees = index(ds.committees);
  const elections = index(ds.elections);
  const prefs = new Map(ds.prefectures.map((p) => [p.code, p]));
  const must = <T>(m: Map<string, T>, id: string): T => {
    const v = m.get(id);
    if (v === undefined) throw new Error(`データ配布：見つからない ID（${id}）`);
    return v;
  };
  const chamberOrder = new Map(ds.chambers.map((c, i) => [c.id, i]));
  // 政党への所属を初めて取り込むまでは、議員のページでも「準備中」（決定事項40）
  const withoutParties = (what: string) =>
    ds.parties.length === 0
      ? `${what}は、サイトでも準備中のため、入れていません。`
      : `${what}は、利用条件を問い合わせている政党があるため、入れていません（議員のページと政党のページで見られます）。`;
  // 政治資金は、衆議院議員全員がそろうまで、議員のページでも「準備中」（決定事項31）
  const withoutFunds =
    fundsContext(ds, refDate).year === null
      ? "政治資金は、サイトでも準備中のため、入れていません。"
      : "政治資金は、まだ入れていません（衆議院議員のページで見られます）。";
  const byChamber = (a: string, b: string) =>
    (chamberOrder.get(a) ?? 0) - (chamberOrder.get(b) ?? 0);
  const prefNames = (codes: string[]) =>
    codes.length > 0 ? codes.map((c) => must(prefs, c).name).join("、") : null;

  // 並びは、院ごとの五十音順（件数や当選回数の順にはしない。編集原則2）
  const members = ds.chambers
    .flatMap((c) => currentMemberships(ds, c.id, refDate))
    .map((m) => ({ m, p: must(people, m.personId) }))
    .sort(
      (a, b) =>
        byChamber(a.m.chamberId, b.m.chamberId) ||
        compareKana(a.p.nameKana.value ?? "", b.p.nameKana.value ?? ""),
    );
  const memberOrder = new Map(members.map(({ p }, i) => [p.id, i]));
  const affiliationOf = (m: (typeof members)[number]["m"]) => {
    const value = affiliationAt(m, refDate);
    return value
      ? {
          faction: must(factions, value.factionId),
          sourceId: m.affiliations.find((a) => a.value === value)?.sourceId,
        }
      : null;
  };
  const chamberName = (id: string) => must(chambers, id).name;
  // 解散中の院（決定事項47②）。議員と役職の表は基準日のまま（解散したときの議員の在職は、切り替えるまで終わらせずに
  // 残している）にし、注記で断る。会派の表の議員数は、サイトと同じく解散の日の人数にする
  const dissolved = ds.chambers.flatMap((c) => (c.dissolution ? [{ c, d: c.dissolution }] : []));
  const dissolvedNames = dissolved.map(({ c }) => c.name).join("・");
  const dissolvedNotes = (text: (name: string) => string) =>
    dissolved.map(({ c, d }) => `${c.name}は${formatDate(d.date)}に解散しました。${text(c.name)}`);
  const servingText =
    dissolved.length > 0
      ? `国会議員（${dissolvedNames}は解散したときの議員）`
      : "いま在職している国会議員";

  const memberFile = table(
    {
      slug: "members",
      name: "国会議員の一覧",
      description: `${servingText}の一覧。氏名・ふりがな・生年月日・会派・選挙区・当選の方法・当選回数と、元官僚に当たるか。`,
      notes: [
        "基準日に在職している議員だけです。",
        ...dissolvedNotes(
          (name) =>
            `${name}の行は、解散したときの議員です（候補者の一覧ではありません）。解散のあいだにほかの院の議員になった人は、その院の行にだけ入れています。`,
        ),
        withoutParties("政党への所属"),
        withoutFunds,
        "世襲と性別は、入れていません。世襲は、出典で確かめられた議員だけを、議員のページと議場レンズで見られます。性別は、「女性」と確かめられた議員だけを、議員のページと議場レンズで見られます。",
      ],
    },
    members,
    [
      ["personId", "議員ID", MEMBER_ID, ({ p }) => p.id],
      ["chamber", "院", "衆議院・参議院", ({ m }) => chamberName(m.chamberId)],
      ["name", "氏名", "院の議員一覧の表記", ({ p }) => p.name.value],
      ["nameKana", "ふりがな", "院の議員一覧の表記", ({ p }) => p.nameKana.value],
      [
        "birthDate",
        "生年月日",
        "YYYY-MM-DD。資料に年や年月だけがあるときは YYYY・YYYY-MM。空は、資料に記載がないか、議員個人のページがまだない（サイトでは「準備中」）議員",
        ({ p }) => p.birthDate.value,
      ],
      [
        "faction",
        "会派",
        "基準日の会派（政党ではありません）",
        ({ m }) => affiliationOf(m)?.faction.name ?? null,
      ],
      [
        "factionShort",
        "会派の略称",
        "院の表記",
        ({ m }) => affiliationOf(m)?.faction.shortName ?? null,
      ],
      ["districtId", "選挙区ID", DISTRICT_ID, ({ m }) => m.districtId.value],
      [
        "district",
        "選挙区",
        "選出された選挙区か、比例代表のブロック",
        ({ m }) => (m.districtId.value ? must(districts, m.districtId.value).name : null),
      ],
      [
        "electedVia",
        "当選の方法",
        Object.values(VIA).join("・"),
        ({ m }) => (m.electedVia.value ? VIA[m.electedVia.value] : null),
      ],
      [
        "timesElected",
        "当選回数",
        "いまの院での当選回数（院の表記）",
        ({ m }) => m.timesElected.value,
      ],
      [
        "electedIn",
        "当選した回・年",
        "いまの院で当選した回。衆議院は総選挙の回（補欠選挙・繰上当選は、その回の総選挙の後の任期中）、参議院は当選した年（院の表記）。空は、まだ取り込んでいない議員",
        ({ m }) => (m.electedIn?.value ? electedInText(m.electedIn.value) : null),
      ],
      [
        "exBureaucrat",
        "元官僚",
        "中央省庁に採用されて職員として勤務した経歴が、出典で確かめられれば true。経歴に書かれていなければ false。空は、経歴が載っていないか、議員個人のページがまだない（サイトでは「準備中」）議員",
        ({ p }) => p.exBureaucrat.value?.isExBureaucrat ?? null,
      ],
      [
        "ministries",
        "勤務した府省庁",
        "元官僚が true のとき。複数なら「、」で区切る",
        ({ p }) => p.exBureaucrat.value?.organizations.join("、") || null,
      ],
      ["url", "ページ", "議会レンズの議員ページ", ({ p }) => links.member(p)],
    ],
    ({ m, p }) => [
      p.name.sourceId,
      p.nameKana.sourceId,
      p.birthDate.sourceId,
      affiliationOf(m)?.sourceId,
      affiliationOf(m)?.faction.sourceId,
      m.districtId.sourceId,
      m.electedVia.sourceId,
      m.timesElected.sourceId,
      m.electedIn?.sourceId,
      p.exBureaucrat.sourceId,
    ],
  );

  // 会派の表の議員：院ごとに、議員を数える日（解散中の院は解散の日。サイトの会派のページと同じ）の所属
  // （並びは議員の表と同じ。出典の並びを変えないため）
  const factionRows = ds.chambers
    .flatMap((c) => {
      const at = memberDate(c, refDate);
      return currentMemberships(ds, c.id, at).map((m) => ({
        m,
        p: must(people, m.personId),
        affiliation: affiliationAt(m, at),
      }));
    })
    .sort(
      (a, b) =>
        byChamber(a.m.chamberId, b.m.chamberId) ||
        compareKana(a.p.nameKana.value ?? "", b.p.nameKana.value ?? ""),
    );
  const factionFile = table(
    {
      slug: "factions",
      name: "国会の会派",
      description: "衆議院・参議院の会派の一覧。名前・略称・議員数と、院が公表する女性の議員数。",
      notes: [
        "会派は国会の中での活動のまとまりで、政党とは違います。",
        dissolved.length > 0
          ? "議員数は、会派ごとの人数です。女性の議員数は院が公表した人数で、時点が違うことがあります。"
          : "議員数は、「国会議員の一覧」の会派ごとの人数です。女性の議員数は院が公表した人数で、時点が違うことがあります。",
        ...dissolvedNotes(
          (name) =>
            `${name}の会派の議員数は、サイトの会派のページと同じく、解散の日の人数です（解散のあいだにほかの院の議員になった人も数えるので、「国会議員の一覧」の行の数と違うことがあります）。`,
        ),
      ],
    },
    ds.factions
      .map((f) => ({
        f,
        rows: factionRows.filter((r) => r.affiliation?.factionId === f.id),
      }))
      .filter(({ rows }) => rows.length > 0)
      .sort((a, b) => byChamber(a.f.chamberId, b.f.chamberId) || compareKana(a.f.name, b.f.name)),
    [
      ["chamber", "院", "衆議院・参議院", ({ f }) => chamberName(f.chamberId)],
      ["name", "会派", "院の表記", ({ f }) => f.name],
      ["shortName", "会派の略称", "院の表記", ({ f }) => f.shortName],
      [
        "members",
        "議員数",
        dissolved.length > 0 ? `基準日の人数（${dissolvedNames}は解散の日の人数）` : "基準日の人数",
        ({ rows }) => rows.length,
      ],
      [
        "women",
        "女性の議員数",
        "院が公表した人数。公表がなければ空",
        ({ f }) => f.womenCount?.value ?? null,
      ],
      ["womenNote", "女性の議員数の時点", "院の資料の時点", ({ f }) => f.womenCount?.note ?? null],
    ],
    ({ f, rows }) => [
      f.sourceId,
      f.womenCount?.sourceId,
      ...rows.map(
        ({ m, affiliation }) => m.affiliations.find((a) => a.value === affiliation)?.sourceId,
      ),
    ],
  );

  const roleFile = table(
    {
      slug: "roles",
      name: "国会議員の委員会と役職",
      description: `${servingText}の、所属する委員会・調査会・審査会とその役職、議長・副議長、内閣の役職。1つの役職を1行にしています。`,
      notes: [
        "基準日の時点の役職です。委員会の所属や役職は日々変わるので、出典の取得日の時点の情報として使ってください。",
        ...dissolvedNotes(
          (name) =>
            `${name}の委員会と院の役職は、解散したときのものです。解散のあいだにほかの院の議員になった人の、${name}の役職は入れていません。`,
        ),
        withoutParties("政党の役職（代表者）"),
      ],
    },
    ds.roles
      .flatMap((r) =>
        r.kind !== "party" && within(refDate, r.from, r.to) && memberOrder.has(r.personId)
          ? [{ ...r, kind: r.kind }]
          : [],
      )
      .sort((a, b) => (memberOrder.get(a.personId) ?? 0) - (memberOrder.get(b.personId) ?? 0)),
    [
      ["personId", "議員ID", MEMBER_ID, (r) => r.personId],
      ["name", "氏名", "院の議員一覧の表記", (r) => must(people, r.personId).name.value],
      ["kind", "種類", Object.values(ROLE_KIND).join("・"), (r) => ROLE_KIND[r.kind]],
      [
        "organization",
        "委員会・院",
        "委員会などの名前か、院の名前。内閣の役職では空",
        (r) =>
          r.orgId === null
            ? null
            : r.kind === "chamber"
              ? chamberName(r.orgId)
              : must(committees, r.orgId).name,
      ],
      [
        "organizationChamber",
        "委員会の院",
        "委員会などが置かれている院",
        (r) =>
          r.kind === "committee" && r.orgId
            ? chamberName(must(committees, r.orgId).chamberId)
            : null,
      ],
      [
        "committeeKind",
        "委員会の種類",
        Object.values(COMMITTEE_KIND).join("・"),
        (r) =>
          r.kind === "committee" && r.orgId ? COMMITTEE_KIND[must(committees, r.orgId).kind] : null,
      ],
      ["title", "役職", "出典の表記（委員・理事・委員長・大臣など）", (r) => r.title],
      [
        "since",
        "日付",
        "役職の始まりの日。「日付の注記」に「就任日ではなく」とあるときは、資料で確かめた日",
        (r) => r.from,
      ],
      ["sinceNote", "日付の注記", "日付が何の日か", (r) => r.note ?? null],
    ],
    (r) => [
      r.sourceId,
      r.kind === "committee" && r.orgId ? must(committees, r.orgId).sourceId : undefined,
      must(people, r.personId).name.sourceId,
    ],
  );

  const speechFile = table(
    {
      slug: "speech-counts",
      name: "国会での発言件数",
      description: `${servingText}の、いまの任期に入ってからの発言件数。国会会議録の発言の単位で数え、議員として・政府の立場として・議事進行に分けています。`,
      notes: [
        "質疑の短いやりとりも1件と数えます。件数は立場（大臣・委員長など）によって大きく違い、活動の評価や順位を表すものではありません。",
        "会議録の公開には数週間かかるので、直近の発言は入っていないことがあります。数えた日は議員によって違います。",
        "発言の内容は入れていません。発言の著作権は発言者にあります。",
        ...dissolvedNotes(
          (name) =>
            `${name}の行は、解散したときの議員の、解散したときの任期の件数です。解散のあいだにほかの院の議員になった人は、その院の行にだけ入れています。`,
        ),
      ],
    },
    ds.speechStats
      .filter((s) =>
        members.some(({ m }) => m.personId === s.personId && m.chamberId === s.chamberId),
      )
      .sort((a, b) => (memberOrder.get(a.personId) ?? 0) - (memberOrder.get(b.personId) ?? 0)),
    [
      ["personId", "議員ID", MEMBER_ID, (s) => s.personId],
      ["name", "氏名", "院の議員一覧の表記", (s) => must(people, s.personId).name.value],
      ["chamber", "院", "在職している院", (s) => chamberName(s.chamberId)],
      [
        "from",
        "数えた期間の始まり",
        "ふつうは、いまの任期の始まり。繰上補充や補欠選挙で議員になった人は、議員一覧で確かめた日のことがあります（「注記」に書いています）",
        (s) => s.period.from,
      ],
      ["to", "数えた期間の終わり", "この日に公開されていた会議録で数えた", (s) => s.period.to],
      ["total", "発言件数", "下の3つの合計", (s) => s.counts.value?.total ?? null],
      [
        "asMember",
        "議員として",
        "質問・討論、本会議での委員長報告など",
        (s) => s.counts.value?.asMember ?? null,
      ],
      [
        "asGovernment",
        "政府の立場として",
        "大臣・副大臣・大臣政務官などの答弁",
        (s) => s.counts.value?.asGovernment ?? null,
      ],
      ["presiding", "委員長・議長などとして", "議事進行", (s) => s.counts.value?.presiding ?? null],
      [
        "meetings",
        "発言した会議の数",
        "同じ会議での発言は、何件でも1つと数える",
        (s) => s.counts.value?.meetings ?? null,
      ],
      [
        "note",
        "注記",
        "件数が空のときの理由や、数えた期間の始まりが任期の始まりではないこと",
        (s) => {
          const via = members.find(
            ({ m }) => m.personId === s.personId && m.chamberId === s.chamberId,
          )?.m.electedVia.note;
          const by = servingConfirmedBy(via);
          const notes = [
            s.counts.note,
            by
              ? `数えた期間の始まりは、議員になった日ではなく、${by}で確かめた日。それより前の発言は数えていない`
              : // 取り込みの文の形が変わって読めないときは、断りが消えないように、そのまま出す
                via?.includes("始まりの日") && via,
          ].filter((x) => x);
          return notes.join("。") || null;
        },
      ],
    ],
    (s) => [s.counts.sourceId, must(people, s.personId).name.sourceId],
  );

  const seatFile = table(
    {
      slug: "seats",
      name: "国会の定数",
      description:
        "衆議院・参議院の定数と、小選挙区・比例代表などの選挙の種類ごとの内訳。いまの人数になった日も載せています。",
      notes: ["いまの定数だけです。過去の定数は入れていません。"],
    },
    ds.chambers.flatMap((c) =>
      c.seatCounts.flatMap((s) =>
        s.value && within(refDate, s.value.from, s.value.to)
          ? s.value.breakdown.map((b) => ({ c, s, v: s.value as NonNullable<typeof s.value>, b }))
          : [],
      ),
    ),
    [
      ["chamber", "院", "衆議院・参議院", ({ c }) => c.name],
      ["total", "院の定数", "院の全体の人数（内訳の行ごとに同じ値）", ({ v }) => v.total],
      ["kind", "選挙の種類", "内訳の種類", ({ b }) => KIND[b.kind]],
      ["count", "内訳の人数", "その選挙で選ばれる人数", ({ b }) => b.count],
      ["from", "始まり", "院の定数がこの人数になった日", ({ v }) => v.from],
      ["note", "注記", "もとになった法律など", ({ s }) => s.note ?? null],
    ],
    ({ s }) => [s.sourceId],
  );

  const districtSort = (a: District, b: District) =>
    byChamber(a.chamberId, b.chamberId) ||
    Number(a.abolished ?? false) - Number(b.abolished ?? false);
  const districtFile = table(
    {
      slug: "districts",
      name: "国政選挙の選挙区",
      description:
        "衆議院の小選挙区・比例代表のブロックと、参議院の選挙区・比例代表の一覧。定数と、いまの区割りが使われ始めた日。",
      notes: [
        "廃止された区は、過去の選挙の結果を結ぶために入れています。使われた期間は分からないので空にしています。",
        "小選挙区の区域（市区町村）は、「衆議院小選挙区の区域」の表にあります。",
      ],
    },
    [...ds.districts].sort(districtSort),
    [
      ["districtId", "選挙区ID", "選挙区の ID", (d) => d.id],
      ["chamber", "院", "衆議院・参議院", (d) => chamberName(d.chamberId)],
      ["kind", "種類", "小選挙区・比例代表など", (d) => KIND[d.kind]],
      ["name", "選挙区", "選挙区の名前", (d) => d.name],
      [
        "prefectures",
        "都道府県",
        "複数なら「、」で区切る。全国の比例代表では空",
        (d) => prefNames(d.prefCodes),
      ],
      ["number", "区の番号", "小選挙区の番号", (d) => d.number],
      [
        "block",
        "比例代表のブロック",
        "小選挙区が属するブロック",
        (d) => (d.parentId ? must(districts, d.parentId).name : null),
      ],
      [
        "seats",
        "定数",
        "参議院は、半数ずつ3年ごとに選ぶ全体の人数。廃止された参議院の区だけは、最後の通常選挙で選んだ人数",
        (d) => d.seats.value,
      ],
      [
        "from",
        "使われ始めた日",
        "いまの区割り（参議院は選挙区と議員数）で初めて選挙をした日。区域が変わらなかった区も同じ日になります",
        (d) => d.validFrom,
      ],
      ["abolished", "廃止された区", "いまの区割りにない区なら true", (d) => d.abolished === true],
      ["url", "ページ", "議会レンズの選挙区のページ", (d) => links.district(d)],
    ],
    (d) => [
      d.seats.sourceId,
      d.municipalities.sourceId,
      // 使われ始めた日は、初めて使われた選挙の期日（附則の経過措置。#49）
      ds.elections.find((e) => e.chamberId === d.chamberId && e.date === d.validFrom)?.sourceId,
    ],
  );

  const areaFile = table(
    {
      slug: "district-areas",
      name: "衆議院小選挙区の区域",
      description:
        "衆議院の小選挙区に含まれる市区町村の一覧。市区町村の一部だけが含まれるときは、その区域（法律の文言）も載せています。",
      notes: [
        "市区町村の名前とコードは、日本郵便の郵便番号データによります。いまはない市区町村の区域は、法律の名前のまま、コードを空にしています。",
        "「一部だけ」が true の市区町村は、住所によって選挙区が違います。",
        "市区町村コードには 0 で始まるものがあります。表計算ソフトで開くと先頭の 0 が消えることがあるので、文字の列として読み込んでください。",
      ],
    },
    ds.districts
      .filter((d) => d.kind === "single-member" && !d.abolished)
      .flatMap((d) => (d.municipalities.value ?? []).map((m) => ({ d, m }))),
    [
      ["districtId", "選挙区ID", DISTRICT_ID, ({ d }) => d.id],
      ["district", "選挙区", "選挙区の名前", ({ d }) => d.name],
      [
        "municipalityCode",
        "市区町村コード",
        "5けたの文字（0 で始まるものがあります）",
        ({ m }) => m.code,
      ],
      ["municipality", "市区町村", "市区町村の名前", ({ m }) => m.name],
      ["partial", "一部だけ", "市区町村の一部だけが含まれるなら true", ({ m }) => m.partial],
      ["note", "区域の注記", "含まれる町名など", ({ m }) => m.note ?? null],
    ],
    ({ d, m }) => [
      d.municipalities.sourceId,
      m.sourceId,
      ...d.prefCodes.map((c) => must(prefs, c).sourceId),
    ],
  );

  const electionSort = (a: string, b: string) => {
    const [x, y] = [must(elections, a), must(elections, b)];
    return byChamber(x.chamberId, y.chamberId) || (x.date < y.date ? 1 : x.date > y.date ? -1 : 0);
  };
  const electionColumns = <T extends { electionId: string }>(): ColumnOf<T>[] => [
    ["election", "選挙", "選挙の名前", (r) => must(elections, r.electionId).name],
    ["date", "期日", "投票日", (r) => must(elections, r.electionId).date],
  ];
  // 速報結果によることの注意（#106）。出典の題名から決め、一部の回だけなら、その回の名前を書く
  const sources = index(ds.sources);
  const preliminary = (what: string, rows: { electionId: string; sourceId: string }[]) => {
    const note = preliminaryNoteByRound(
      what,
      rows.map((r) => ({
        round: must(elections, r.electionId).name,
        source: must(sources, r.sourceId),
      })),
    );
    return note ? [note] : [];
  };
  const electionFile = table(
    {
      slug: "election-results",
      name: "国政選挙の党派別の結果",
      description:
        "衆議院議員総選挙と参議院議員通常選挙の、党派ごとの当選者数（新人・前職・元職、男女）と得票数。",
      notes: [
        ...preliminary(
          "当選者数と得票数",
          [...ds.electionResults]
            .sort((a, b) => electionSort(a.electionId, b.electionId))
            .flatMap((r) => [
              { electionId: r.electionId, sourceId: r.elected.sourceId },
              { electionId: r.electionId, sourceId: r.votes.sourceId },
            ]),
        ),
        "党派の名前は資料の表記のままで、名前の変わった党派や合流した党派をつなげていません。",
      ],
    },
    [...ds.electionResults].sort((a, b) => electionSort(a.electionId, b.electionId)),
    [
      ...electionColumns<Dataset["electionResults"][number]>(),
      ["kind", "種類", "小選挙区・比例代表など", (r) => KIND[r.kind]],
      ["party", "党派", "資料の表記（無所属・諸派を含む）", (r) => r.party],
      [
        "elected",
        "当選者数",
        "この種類（小選挙区・比例代表など）での当選者の合計",
        (r) => r.elected.value?.total.total ?? null,
      ],
      [
        "electedNew",
        "当選者数（新人）",
        "総務省の資料の「新」",
        (r) => r.elected.value?.new.total ?? null,
      ],
      [
        "electedIncumbent",
        "当選者数（前職）",
        "総務省の資料の「前」か「現」",
        (r) => r.elected.value?.incumbent.total ?? null,
      ],
      [
        "electedFormer",
        "当選者数（元職）",
        "総務省の資料の「元」",
        (r) => r.elected.value?.former.total ?? null,
      ],
      [
        "electedMale",
        "当選者数（男）",
        "当選者数のうち男性",
        (r) => r.elected.value?.total.male ?? null,
      ],
      [
        "electedFemale",
        "当選者数（女）",
        "当選者数のうち女性",
        (r) => r.elected.value?.total.female ?? null,
      ],
      [
        "electedByElection",
        "同時の補欠選挙の当選者数",
        "通常選挙と合わせて行われた補欠選挙の人数。当選者数には入っていません",
        (r) => r.elected.value?.concurrentByElection?.total.total ?? null,
      ],
      ["votes", "得票数", "按分による小数を含むことがあります", (r) => r.votes.value],
      [
        "url",
        "ページ",
        "議会レンズの選挙のページ",
        (r) => links.election(must(elections, r.electionId)),
      ],
      [
        "note",
        "注記",
        "当選者数か得票数が空のときの理由",
        (r) => [r.elected.note, r.votes.note].filter((x) => x).join("。") || null,
      ],
    ],
    (r) => [r.elected.sourceId, r.votes.sourceId, must(elections, r.electionId).sourceId],
  );

  const turnoutRows = [...ds.electionTurnout]
    .sort((a, b) => electionSort(a.electionId, b.electionId))
    .flatMap((t) => [
      { ...t, area: "全国", prefCode: null as string | null, counts: t.national },
      ...t.prefectures.map((p) => ({
        ...t,
        area: must(prefs, p.prefCode).name,
        prefCode: p.prefCode as string | null,
        counts: p.counts,
      })),
    ]);
  const turnoutFile = table(
    {
      slug: "election-turnout",
      name: "国政選挙の投票率",
      description:
        "衆議院議員総選挙（小選挙区）と参議院議員通常選挙（選挙区）の、全国と都道府県ごとの当日の有権者数・投票者数・投票率。",
      notes: [
        ...preliminary("有権者数と投票者数", turnoutRows),
        "投票率は、総務省の有権者数と投票者数から議会レンズが計算し、小数第2位までに四捨五入しています。在外投票を含みます。比例代表の投票率は入れていません。",
      ],
    },
    turnoutRows,
    [
      ...electionColumns<(typeof turnoutRows)[number]>(),
      ["kind", "種類", "小選挙区（衆議院）か選挙区（参議院）", (r) => KIND[r.kind]],
      ["area", "地域", "「全国」か都道府県の名前", (r) => r.area],
      [
        "prefCode",
        "都道府県コード",
        "2けたの文字（0 で始まるものがあります）。全国の行は空",
        (r) => r.prefCode,
      ],
      ["electors", "有権者数", "投票日当日の有権者数", (r) => r.counts.electors],
      ["voters", "投票者数", "投票した人の数", (r) => r.counts.voters],
      [
        "turnout",
        "投票率",
        "投票者数÷有権者数（%。小数第2位まで。末尾の0は付きません）",
        (r) => turnoutRate(r.counts),
      ],
      [
        "url",
        "ページ",
        "議会レンズの選挙のページ",
        (r) => links.election(must(elections, r.electionId)),
      ],
    ],
    (r) => [r.sourceId, must(elections, r.electionId).sourceId],
  );

  const isServing = (personId: string) => memberOrder.has(personId);
  // 衆議院と参議院は、選挙の仕組みと項目が違うので、別の表にする（決定事項73）
  const shugiinResults = ds.candidateResults.filter((r) => !r.kind.startsWith("councillor-"));
  const shared = shugiinResults.filter((r) => isSharedCandidate(r, isServing));
  const left = [
    ...shugiinResults
      .filter((r) => !isSharedCandidate(r, isServing))
      .reduce(
        (n, r) => n.set(r.electionId, (n.get(r.electionId) ?? 0) + 1),
        new Map<string, number>(),
      ),
  ];
  const candidateFile = table(
    {
      slug: "candidates",
      name: "衆議院議員総選挙の当選者など",
      description:
        "衆議院議員総選挙の当選人と、比例復活で当選した人、いまの国会議員の、届出の名前・党派・得票数・当落。",
      notes: [
        "小選挙区で落選した候補者は、比例復活で当選した人と、いまの国会議員だけを入れています。ほかの落選者の多くは、いまは私人のためです（過去の回は、サイトでも記録していません）。比例代表だけに立候補して落選した人も、入れていません。",
        ...left.map(
          ([id, n]) =>
            `${must(elections, id).name}では、入れていない小選挙区の落選者が${n}人います。過去の回で当選した人は、その回の行には入っています。小選挙区の候補者全員の結果は、出典の資料にあります。`,
        ),
        "このため、小選挙区ごとの得票の合計や得票率は、この表からは計算できません。",
        "「党派」は選挙のときの届出で、いまの所属政党ではありません。その後の入党・離党や、党名の変更は表しません。",
        ...preliminary(
          "得票数と当落",
          [...shared].sort((a, b) => electionSort(a.electionId, b.electionId)),
        ),
        "比例代表の得票は党派ごとなので、比例代表の行の得票数は空です。",
      ],
    },
    [...shared].sort((a, b) => electionSort(a.electionId, b.electionId)),
    [
      ...electionColumns<CandidateResult>(),
      ["kind", "種類", "小選挙区・比例代表", (r) => KIND[r.kind]],
      ["districtId", "選挙区ID", DISTRICT_ID, (r) => r.districtId],
      ["district", "選挙区", "選挙区かブロックの名前", (r) => must(districts, r.districtId).name],
      ["name", "名前", "届出の名前（ひらがなの通称などを含む）", (r) => r.name],
      [
        "party",
        "党派",
        "この選挙のときに届け出た党派（資料の表記）。その後の入党・離党や、党名の変更は表しません",
        (r) => r.party,
      ],
      [
        "status",
        "新前元",
        "新・前・元。比例代表の資料には書かれていないので空",
        (r) => (r.status ? STATUS[r.status] : null),
      ],
      ["votes", "得票数", "小選挙区だけ。按分による小数を含むことがあります", (r) => r.votes],
      ["elected", "当選", "この行の選挙（小選挙区か比例代表）で当選したら true", (r) => r.elected],
      [
        "prRevival",
        "比例復活",
        "小選挙区で落選し、比例代表で当選した人なら true（小選挙区と比例代表の両方の行に付きます）",
        (r) => r.prWinner === true || r.lostInDistrictId !== undefined,
      ],
      [
        "dualCandidacy",
        "重複立候補",
        "小選挙区と比例代表の両方に立候補したら true",
        (r) => r.dualCandidacy,
      ],
      [
        "transcribed",
        "書き起こし",
        "資料で図形などになっている字を、字形を見て書き起こした名前なら true",
        (r) => r.transcribed === true,
      ],
      [
        "personId",
        "議員ID",
        `${MEMBER_ID}。本人と確かめられた国会議員（在職が終わった人を含む）だけ`,
        (r) => r.personId,
      ],
    ],
    (r) => [r.sourceId],
  );

  const councillors = ds.candidateResults.filter((r) => r.kind.startsWith("councillor-"));
  const sharedCouncillors = councillors
    .filter((r) => isSharedCandidate(r, isServing))
    .sort((a, b) => electionSort(a.electionId, b.electionId));
  const leftCouncillors = [
    ...councillors
      .filter((r) => !isSharedCandidate(r, isServing))
      .reduce(
        (n, r) => n.set(r.electionId, (n.get(r.electionId) ?? 0) + 1),
        new Map<string, number>(),
      ),
  ];
  const councillorFile = table(
    {
      slug: "candidates-sangiin",
      name: "参議院議員通常選挙の当選者など",
      description:
        "参議院議員通常選挙の当選人と、いまの国会議員の、届出の名前・党派・得票数・当落。",
      notes: [
        "落選した候補者は、いまの国会議員だけを入れています。ほかの落選者の多くは、いまは私人のためです（直近の2回より前の選挙では、サイトでも記録していません）。比例代表で落選した人は、サイトでも載せていません。",
        ...leftCouncillors.map(
          ([id, n]) =>
            `${must(elections, id).name}では、入れていない選挙区の落選者が${n}人います。候補者全員の結果は、出典の資料にあります。`,
        ),
        "このため、選挙区ごとの得票の合計や得票率は、この表からは計算できません。",
        "「党派」は選挙のときの届出で、いまの所属政党ではありません。その後の入党・離党や、党名の変更は表しません。",
        ...preliminary("得票数と当落", sharedCouncillors),
        "比例代表の得票数は、その人の名前が書かれた票の数です。党派の名前の票は含みません。",
      ],
    },
    sharedCouncillors,
    [
      ...electionColumns<CandidateResult>(),
      ["kind", "種類", "選挙区（参議院）・比例代表（全国）", (r) => KIND[r.kind]],
      ["districtId", "選挙区ID", DISTRICT_ID, (r) => r.districtId],
      ["district", "選挙区", "選挙区の名前", (r) => must(districts, r.districtId).name],
      ["name", "名前", "届出の名前（ひらがなの通称などを含む）", (r) => r.name],
      [
        "party",
        "党派",
        "この選挙のときに届け出た党派（資料の表記）。その後の入党・離党や、党名の変更は表しません",
        (r) => r.party,
      ],
      [
        "status",
        "新現元",
        "新・現・元。比例代表の資料には書かれていないので空",
        (r) => (r.status ? COUNCILLOR_STATUS[r.status] : null),
      ],
      [
        "votes",
        "得票数",
        "選挙区は候補者の得票数、比例代表はその人の名前の得票数。按分による小数を含むことがあります。特定枠の人は空",
        (r) => r.votes,
      ],
      ["elected", "当選", "当選したら true", (r) => r.elected],
      [
        "substitute",
        "補欠",
        "欠けている議席を補う選挙を兼ねた選挙で、その議席に当選した人なら true",
        (r) => r.substitute === true,
      ],
      [
        "priority",
        "特定枠",
        "比例代表の特定枠（政党が決めた順に、先に当選とする人）なら true",
        (r) => r.kind === "councillor-national-pr" && r.votes === null,
      ],
      [
        "transcribed",
        "書き起こし",
        "資料で図形などになっている字を、字形を見て書き起こした名前なら true",
        (r) => r.transcribed === true,
      ],
      [
        "personId",
        "議員ID",
        `${MEMBER_ID}。本人と確かめられた国会議員（在職が終わった人を含む）だけ`,
        (r) => r.personId,
      ],
    ],
    (r) => [r.sourceId],
  );

  // 政党交付金（決定事項76）。単位は資料のとおり千円で、サイトのように万円に丸めない。並びは資料の順
  const subsidies = ds.partySubsidies;
  const partyOf = (row: SubsidyParty) => ds.parties.find((p) => p.id === row.partyId) ?? null;
  const subsidyRows = subsidies?.parties ?? [];
  const subsidyNotes = (sum: string) => [
    "政党交付金と、その積み立て（基金）からの支出だけの数字です。寄附や党費なども含めた、党のお金の全部ではありません。",
    `金額の単位は、資料のとおり千円です。資料が千円未満を四捨五入しているため、${sum}が少し違うことがあります。`,
    "資料に「不明」と書かれている金額は、空にしています。0 ではありません。",
  ];
  const subsidyColumns = <T>(row: (x: T) => SubsidyParty): ColumnOf<T>[] => [
    ["year", "年分", "何年分の報告書か（西暦）", () => subsidies?.year ?? null],
    ["name", "資料の団体名", "総務省の資料に書かれた名前", (x) => row(x).name],
    [
      "party",
      "いまの政党名",
      "議会レンズの政党のページの名前。報告書を出したあとに名前が変わった党は、新しい名前。政党のページがない団体は空",
      (x) => partyOf(row(x))?.name ?? null,
    ],
  ];
  const subsidyUrl = (row: SubsidyParty) => {
    const party = partyOf(row);
    return party ? links.party(party) : null;
  };
  const gapNames = subsidyRows.filter((r) => r.gap).map((r) => r.name);
  const subsidyFile = table(
    {
      slug: "party-subsidies",
      name: "政党交付金の額と繰り越し",
      description:
        "政党ごとの、交付された政党交付金、支出の総額、前の年からの繰り越しと翌年への繰り越し（基金の残高）。",
      notes: [
        ...subsidyNotes("足した額や引いた額と、総額や翌年への繰り越し"),
        ...(gapNames.length > 0
          ? [
              `${gapNames.join("・")}は、交付された額・前の年からの繰り越し・運用で増えた額の合計から支出を引いた額と、翌年への繰り越しが合いません。資料には、交付金の返還があった場合などは合わないことがあると書かれています。`,
            ]
          : []),
      ],
    },
    subsidyRows,
    [
      ...subsidyColumns<SubsidyParty>((r) => r),
      ["received", "交付された額（千円）", "その年に交付された政党交付金の総額", (r) => r.received],
      [
        "fundStart",
        "前の年からの繰り越し（千円）",
        "前の年の終わりの基金の残高",
        (r) => r.fundStart,
      ],
      [
        "spent",
        "支出の総額（千円）",
        "政党交付金と基金からの支出。本部から支部に渡した分は、二重に数えていません",
        (r) => r.spent,
      ],
      ["running", "うち経常経費（千円）", "人件費・事務所費など", (r) => r.running],
      ["activity", "うち政治活動費（千円）", "宣伝事業費・選挙関係費など", (r) => r.activity],
      ["fundEnd", "翌年への繰り越し（千円）", "その年の終わりの基金の残高", (r) => r.fundEnd],
      ["fundYield", "運用で増えた額（千円）", "基金の利息など", (r) => r.fundYield],
      ["url", "ページ", "議会レンズの政党のページ", subsidyUrl],
    ],
    () => [subsidies?.sourceId],
  );
  const subsidyItemFile = table(
    {
      slug: "party-subsidy-items",
      name: "政党交付金の使い道",
      description:
        "政党交付金とその基金からの支出の、政党ごと・使い道の項目ごとの金額。本部の支出と支部の支出に分けた額も入っています。",
      notes: [
        ...subsidyNotes(
          "項目を足した額と「政党交付金の額と繰り越し」の支出の総額や、本部と支部を足した額と「金額」の欄",
        ),
        "項目は資料の順です。支出のない項目も、0 の行として入れています。割合は入れていません。",
      ],
    },
    subsidyRows.flatMap((row) => SUBSIDY_ITEMS.map((item) => ({ row, item }))),
    [
      ...subsidyColumns<{ row: SubsidyParty; item: (typeof SUBSIDY_ITEMS)[number] }>((r) => r.row),
      ["item", "使い道", "支出の項目", (r) => SUBSIDY_LABEL[r.item]],
      ["total", "金額（千円）", "本部と支部の支出の合計", (r) => r.row.both.items[r.item] ?? null],
      [
        "headquarters",
        "うち本部（千円）",
        "本部の支出",
        (r) => r.row.headquarters.items[r.item] ?? null,
      ],
      [
        "branches",
        "うち支部（千円）",
        "支部の支出の合計",
        (r) => r.row.branches.items[r.item] ?? null,
      ],
    ],
    () => [subsidies?.breakdownSourceId],
  );

  // 国会で出た言葉（決定事項78）。だれが・どの党が話したかと、発言の本文は、もとから持っていない
  const words = ds.kokkaiWords;
  const wordYears = [...(words?.years ?? [])].reverse();
  const wordsReadOn = ds.sources.find((s) => s.id === words?.sourceId)?.retrievedAt ?? "";
  const monthText = (month: string) => `${Number(month.slice(0, 4))}年${Number(month.slice(5))}月`;
  const partialMonths = wordYears.flatMap((y) => y.months.filter((m) => m.partial));
  const wordNotes = [
    "言葉は、出た回数などの数の規則で選んだもので、会議録に出た言葉の全部ではありません。人の名前・党の名前・役所の名前・国会の決まった言い回しは外しています。選び方の説明と、手で外した言葉の一覧は、「国会で出た言葉」のページにあります。",
    "発言の数は、その言葉が出た発言の数です。1つの発言に何度出ても1件と数えます。発言の多さは、賛成・反対や、重要さを表すものではありません。",
    "議員と、大臣・政府の職員・参考人の発言を数えています。委員長などの議事の進行は入れていません。",
    ...(partialMonths.length > 0
      ? [
          `${partialMonths.map((m) => monthText(m.month)).join("・")}の会議録は、まだ出そろっていないことがあります。`,
        ]
      : []),
    "発言の本文と、だれが話したかは入れていません。発言の著作権は発言者にあります。",
  ];
  interface WordRow {
    year: WordYear;
    month: string | null;
    period: WordPeriod;
    w: PickedWord;
    reading: string;
  }
  // 件数の順にはせず、取り込みで並べた読みの五十音順にする
  const wordRowsOf = (year: WordYear, period: WordPeriod, month: string | null): WordRow[] => {
    const picked = new Map(period.words.map((w) => [w.word, w]));
    return year.entries.flatMap(({ word, reading }) => {
      const w = picked.get(word);
      return w ? [{ year, month, period, w, reading }] : [];
    });
  };
  const wordFile = table(
    {
      slug: "kokkai-words",
      name: "国会で出た言葉",
      description:
        "衆議院・参議院の会議録から数の規則で選んだ、年ごと・月ごとの言葉と、その言葉が出た発言と会議の数。",
      notes: [
        ...wordNotes,
        "年の言葉は、月ごとに選んだ言葉のうち、1年の発言の数が多いものです。月の言葉は、その月の発言に出た割合が、ほかの月を合わせた割合の2倍以上の言葉から選んでいます。件数は、ほかの月のほうが多いこともあります。発言が1,000件より少ない月は、言葉を選んでいません。",
        "年のまとめのあとに、月を古い順に並べています。それぞれの中は、読みの五十音順です。",
      ],
    },
    wordYears.flatMap((y) => [
      ...wordRowsOf(y, y.whole, null),
      ...y.months.flatMap((m) => wordRowsOf(y, m, m.month)),
    ]),
    [
      ["year", "年", "会議のあった年", (r) => r.year.year],
      [
        "month",
        "月",
        "会議のあった月。1年分のまとめの行は空",
        (r) => (r.month === null ? null : Number(r.month.slice(5))),
      ],
      ["word", "言葉", "会議録に出た言葉", (r) => r.w.word],
      ["reading", "読み", "ひらがな", (r) => r.reading],
      ["speeches", "出た発言の数", "その期間に、その言葉が出た発言の数", (r) => r.w.speeches],
      ["meetings", "出た会議の数", "その期間に、その言葉が出た会議の数", (r) => r.w.meetings],
      [
        "field",
        "分野",
        "その言葉がよく出た会議の分野（5つ）。会議の名前で決めていて、言葉の意味では決めていません",
        (r) => FIELD_LABEL[r.w.field],
      ],
      [
        "allSpeeches",
        "数えた発言",
        "その期間に数えた発言の全部の数（割合を出すときの分母）",
        (r) => r.period.speeches,
      ],
      ["allMeetings", "数えた会議", "その期間に数えた会議の全部の数", (r) => r.period.meetings],
      [
        "url",
        "ページ",
        "議会レンズの、その月のページ。1年分のまとめの行は空",
        (r) => (r.month === null ? null : links.words(r.month)),
      ],
    ],
    () => [words?.sourceId],
  );
  // まだ読んでいない月は、0 ではなく空にする
  const isUnread = (y: WordYear, i: number) =>
    `${y.year}-${String(i + 1).padStart(2, "0")}` >= wordsReadOn.slice(0, 7) &&
    y.entries.every((e) => e.monthly[i] === 0);
  const wordMonthFile = table(
    {
      slug: "kokkai-words-monthly",
      name: "国会で出た言葉の月ごとの数",
      description:
        "「国会で出た言葉」に入っている言葉が出た発言の数を、1月から12月までの月ごとに並べたもの。",
      notes: [
        ...wordNotes,
        "空の月は、まだ会議録を調べていない月です。会議録の公開には数週間かかるので、取得日に近い月の数は、あとで増えることがあります。0 でも、まだ公開されていないだけのことがあります。",
        "会議の多い月は、どの言葉も数が多くなります。国会が開かれていない月は、0 か、少ない数です。",
        "新しい年から順に並べています。年の中は、読みの五十音順です。",
      ],
    },
    wordYears.flatMap((year) => year.entries.map((e) => ({ year, e }))),
    [
      ["year", "年", "会議のあった年", (r) => r.year.year],
      ["word", "言葉", "会議録に出た言葉", (r) => r.e.word],
      ["reading", "読み", "ひらがな", (r) => r.e.reading],
      ...Array.from(
        { length: 12 },
        (_, i): ColumnOf<{ year: WordYear; e: WordYear["entries"][number] }> => [
          `month${i + 1}`,
          `${i + 1}月`,
          `${i + 1}月に、その言葉が出た発言の数`,
          (r) => (isUnread(r.year, i) ? null : (r.e.monthly[i] ?? null)),
        ],
      ),
    ],
    () => [words?.sourceId],
  );

  return [
    memberFile,
    factionFile,
    roleFile,
    speechFile,
    seatFile,
    districtFile,
    areaFile,
    electionFile,
    // 投票率は、取り込んでからだけ配る
    ...(turnoutRows.length > 0 ? [turnoutFile] : []),
    candidateFile,
    councillorFile,
    // 政党交付金は、取り込んでからだけ配る（行がなければ下で外れる）
    subsidyFile,
    subsidyItemFile,
    // 国会で出た言葉も、取り込んでからだけ配る
    wordFile,
    wordMonthFile,
  ].filter((f) => f.rows.length > 0);
}

// ---------------------------------------------------------------- 書き出し

export interface DataFileContext {
  /** データの基準日 */
  refDate: string;
  /** 架空のサンプルデータか */
  isSample: boolean;
  source: (id: string) => Source;
  /** 利用条件を書いたページの URL */
  termsUrl: string;
  /** データごとの説明のページの URL */
  pageUrl: (f: DataFile) => string;
  /** 議会レンズが整えた部分の利用条件 */
  license: { name: string; url: string };
  publisher: string;
}

/** 表で使っている出典（初めて出る順） */
export function sourceIdsOfFile(f: DataFile): string[] {
  return [...new Set(f.rows.flatMap((r) => r.sourceIds))];
}

/** 表の更新日：使っている出典のうち、いちばん新しい取得日（中身が変わらない出典の取得日は、前のまま） */
export function updatedAtOf(f: DataFile, source: (id: string) => Source): string {
  const last = sourceIdsOfFile(f)
    .map((id) => source(id).retrievedAt)
    .sort()
    .at(-1);
  if (!last) throw new Error(`データ配布：出典がない（${f.slug}）`);
  return last;
}

/** どの CSV にも付ける列（基準日・出典・利用条件） */
export const COMMON_CSV_COLUMNS = ["基準日", "出典の発行者", "出典のURL", "取得日", "利用条件"];

function csvField(v: CellValue): string {
  const s = v === null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * CSV（RFC 4180。表計算ソフトで文字化けしないように、BOM 付きの UTF-8）。
 * 出典が複数の行では、発行者・URL・取得日を同じ順に、半角の空白で区切る
 */
export function toCsv(f: DataFile, ctx: DataFileContext): string {
  const lines: CellValue[][] = [[...f.columns.map((c) => c.label), ...COMMON_CSV_COLUMNS]];
  for (const r of f.rows) {
    const ss = r.sourceIds.map(ctx.source);
    lines.push([
      ...r.cells,
      ctx.refDate,
      ss.map((s) => s.publisher.replace(/\s/g, "")).join(" "),
      ss.map((s) => s.url).join(" "),
      ss.map((s) => s.retrievedAt).join(" "),
      ctx.termsUrl,
    ]);
  }
  return `\uFEFF${lines.map((l) => l.map(csvField).join(",")).join("\r\n")}\r\n`;
}

/** JSON（説明・項目の定義・出典・利用条件と、行） */
export function toJson(f: DataFile, ctx: DataFileContext): string {
  return `${JSON.stringify({
    name: ctx.isSample ? `${f.name}（架空のサンプルデータ）` : f.name,
    description: f.description,
    notes: f.notes,
    url: ctx.pageUrl(f),
    publisher: ctx.publisher,
    sample: ctx.isSample,
    asOf: ctx.refDate,
    license: {
      terms: ctx.termsUrl,
      arrangedBy: `${ctx.publisher}が整理・整形した部分：${ctx.license.name}（${ctx.license.url}）。もとのデータは、出典ごとの利用条件に従う`,
    },
    columns: f.columns,
    sources: sourceIdsOfFile(f).map((id) => {
      const { url, title, publisher, retrievedAt, licenseId } = ctx.source(id);
      return { id, title, publisher, url, retrievedAt, licenseId };
    }),
    rows: f.rows.map((r) => ({
      ...Object.fromEntries(f.columns.map((c, i) => [c.key, r.cells[i]])),
      sourceIds: r.sourceIds,
    })),
  })}\n`;
}
