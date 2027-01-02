/**
 * 前回と今回のデータセットの差分を、Pull Request に載せる Markdown にまとめる（夜間の取り込み用）。
 * 何が変わったかを人が確かめられるように、件数と代表的な例を出す。
 */
import { canonicalJson, uncertainRomajiWords } from "@gikai-lens/core";
import type { Dataset, PoliticalOrganization } from "@gikai-lens/schema";
import { fundsPublishNotice } from "../funds/publish-notice.ts";
import { PREFECTURES } from "../sources/koshoku/tables.ts";

export type DiffInput = Pick<
  Dataset,
  | "manifest"
  | "sources"
  | "chambers"
  | "districts"
  | "postal"
  | "elections"
  | "electionResults"
  | "electionTurnout"
  | "candidateResults"
  | "people"
  | "memberships"
  | "factions"
  | "committees"
  | "roles"
  | "speechStats"
  | "politicalOrganizations"
  | "relatedOrganizations"
  | "parties"
  | "partyMemberships"
  | "population"
  | "electors"
  | "pastElections"
  | "partySubsidies"
  | "kokkaiWords"
  | "cabinetHistory"
  | "changes"
>;

export interface KeyedDiff<T> {
  added: T[];
  removed: T[];
  changed: [T, T][];
}

export function keyedDiff<T>(prev: T[], next: T[], key: (t: T) => string): KeyedDiff<T> {
  const before = new Map(prev.map((t) => [key(t), t]));
  const after = new Map(next.map((t) => [key(t), t]));
  const out: KeyedDiff<T> = { added: [], removed: [], changed: [] };
  for (const [k, t] of after) {
    const p = before.get(k);
    if (p === undefined) out.added.push(t);
    else if (canonicalJson(p) !== canonicalJson(t)) out.changed.push([p, t]);
  }
  for (const [k, t] of before) if (!after.has(k)) out.removed.push(t);
  return out;
}

/** 変わった項目の名前（1段目のキー） */
export function changedFields(a: object, b: object): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter(
    (k) =>
      canonicalJson((a as Record<string, unknown>)[k]) !==
      canonicalJson((b as Record<string, unknown>)[k]),
  );
}

/** 会派の項目の名前（差分の報告に出す） */
const FACTION_FIELDS: Record<string, string> = {
  name: "名前",
  shortName: "略称",
  slug: "URL",
  partyIds: "政党",
  colorToken: "色",
  sourceId: "出典",
  womenCount: "女性の数",
  validFrom: "できた日",
  validTo: "なくなった日",
};

type SourcedLike = { value: unknown; sourceId?: string; note?: string };
const isSourced = (x: unknown): x is SourcedLike =>
  typeof x === "object" && x !== null && "value" in x;
const show = (x: unknown) =>
  x === null || x === undefined ? "なし" : typeof x === "object" ? JSON.stringify(x) : String(x);

/**
 * 変わった項目を、何がどう変わったかの文にする。出典付きの値（value・note）は、値が変わったのか、
 * 注記（「〇日現在」など）だけが変わったのかを分けて書く（注記だけなら、値が変わったように読めないように）
 */
export function describeFieldChanges(
  a: object,
  b: object,
  labels: Record<string, string> = {},
): string[] {
  return changedFields(a, b).map((k) => {
    const label = labels[k] ?? k;
    const x = (a as Record<string, unknown>)[k];
    const y = (b as Record<string, unknown>)[k];
    // 出典付きの値（前回か今回のどちらかにない場合も含む）
    if ((isSourced(x) || x === undefined) && (isSourced(y) || y === undefined)) {
      const xv = x?.value;
      const yv = y?.value;
      if (canonicalJson(xv ?? null) !== canonicalJson(yv ?? null))
        return `${label}が ${show(xv)} → ${show(yv)}${y?.note && y.note !== x?.note ? `（${y.note}）` : ""}`;
      if (x === undefined || y === undefined) return `${label}が変わった`;
      if (x.note !== y.note)
        return `${label}の注記が「${show(x.note)}」→「${show(y.note)}」（${label}は変わらない）`;
      return `${label}の出典が変わった`;
    }
    const primitive = (v: unknown) =>
      v === null || ["string", "number", "boolean"].includes(typeof v);
    if (primitive(x) && primitive(y)) return `${label}が ${show(x)} → ${show(y)}`;
    return `${label}が変わった`;
  });
}

const LIMIT = 30;
/** 出典の ID を除いた中身（値が同じかを比べるため） */
const withoutSourceIds = (x: unknown) =>
  JSON.stringify(x, (k, v) => (k === "sourceId" || k === "sourceIds" ? undefined : v));
/** 最後に数え直してからこの日数を超えた議員を、差分レポートに出す（数え直すのは7日ごと） */
export const STALE_SPEECH_DAYS = 21;
const more = (n: number) => (n > LIMIT ? [`- ほか ${n - LIMIT}件`] : []);
const count = (d: KeyedDiff<unknown>) =>
  `追加 ${d.added.length}・削除 ${d.removed.length}・変更 ${d.changed.length}`;
const empty = (d: KeyedDiff<unknown>) => d.added.length + d.removed.length + d.changed.length === 0;

/**
 * prevNote は前回のデータがないときの説明（「前回のデータなし」「読めなかった」など）。
 * runDate は実行した日（発言件数を最後に数え直してからの日数を数える起点）。
 * 渡さないときは、データの日付と、数え直した日のうち最も新しい日の、新しいほう
 */
export function diffReport(
  prev: DiffInput | null,
  next: DiffInput,
  prevNote = "（前回のデータなし）",
  runDate?: string,
  /** 取り込みが書き出した、人が確かめてほしい注意（Markdown の行） */
  reviewNotes: string[] = [],
): string {
  const p: DiffInput = prev ?? {
    manifest: next.manifest,
    sources: [],
    chambers: [],
    districts: [],
    postal: [],
    elections: [],
    electionResults: [],
    electionTurnout: [],
    candidateResults: [],
    people: [],
    memberships: [],
    factions: [],
    committees: [],
    roles: [],
    speechStats: [],
    politicalOrganizations: [],
    relatedOrganizations: [],
    parties: [],
    partyMemberships: [],
    changes: [],
  };
  const lines: string[] = [
    "公式の出典から取り込み直した結果、前回のデータから次の点が変わりました。",
    "取り込みの確かめ（定数と別表の合計、郵便番号から全選挙区に届くこと、選挙結果の合計、議員一覧と会派別の議員数の人数、委員名簿の人数、スキーマ、整合性）は通っています。",
    "",
    `データの日付：${prev ? p.manifest.generatedAt : prevNote} → ${next.manifest.generatedAt}`,
  ];
  // 発番済みの人の ID の番号は、取り込みでは減らない。減ったのは手で直したときで、消えた人の ID が使い回されるおそれがある
  if (prev && next.manifest.lastPersonNumber < p.manifest.lastPersonNumber)
    lines.push(
      "",
      `**注意：発番済みの人の ID の番号が m${p.manifest.lastPersonNumber} から m${next.manifest.lastPersonNumber} に減りました**。データから消えた人の ID が別の人に使い回されるおそれがあります。\`data/normalized/manifest.json\` の \`lastPersonNumber\` を前の値に戻してください。`,
    );
  // 政治資金を公開した年分（決定事項31）。増えればマージで数値が出る。減るのは手で直したときだけ
  const publishedBefore = p.manifest.fundsPublishedYears ?? [];
  const publishedAfter = next.manifest.fundsPublishedYears ?? [];
  const added = publishedAfter.filter((y) => !publishedBefore.includes(y));
  const removed = publishedBefore.filter((y) => !publishedAfter.includes(y));
  if (prev && added.length > 0) lines.push("", fundsPublishNotice(added));
  if (prev && removed.length > 0)
    lines.push(
      "",
      `**注意：政治資金を公開した年分の記録から ${removed.map((y) => `${y}年分`).join("・")} が消えました**。全員がそろうまで、その年分の数値が議員ページから消えます。手で直したのでなければ、\`data/normalized/manifest.json\` の \`fundsPublishedYears\` を前の値に戻してください。`,
    );
  const section = (title: string, body: string[]) => {
    if (body.length > 0) lines.push("", `## ${title}`, "", ...body);
  };

  // 出典
  const src = keyedDiff(p.sources, next.sources, (s) => s.id);
  section(
    "出典",
    empty(src)
      ? []
      : [
          count(src),
          "",
          "| 出典 | 変化 | 取得日 |",
          "|---|---|---|",
          ...[
            ...src.added.map((s) => `| [${s.title}](${s.url}) | 新しい出典 | ${s.retrievedAt} |`),
            ...src.changed.map(
              ([a, b]) =>
                `| [${b.title}](${b.url}) | ${a.raw?.sha256 !== b.raw?.sha256 ? "原本の中身が変わった" : changedFields(a, b).join("・")} | ${a.retrievedAt} → ${b.retrievedAt} |`,
            ),
            ...src.removed.map((s) => `| ${s.title} | 使わなくなった | ${s.retrievedAt} |`),
          ].slice(0, LIMIT),
          ...more(src.added.length + src.changed.length + src.removed.length),
        ],
  );

  // 院の定数
  const ch = keyedDiff(p.chambers, next.chambers, (c) => c.id);
  section(
    "院（定数）",
    empty(ch)
      ? []
      : [
          ...ch.added.map((c) => `- 追加：${c.name}`),
          ...ch.changed.map(
            ([a, b]) => `- ${b.name}：${changedFields(a, b).join("・")} が変わった`,
          ),
          ...ch.removed.map((c) => `- 削除：${c.name}`),
        ],
  );

  // 選挙区
  const ds = keyedDiff(p.districts, next.districts, (d) => d.id);
  section(
    "選挙区",
    empty(ds)
      ? []
      : [
          count(ds),
          "",
          ...[
            ...ds.added.map((d) => `- 追加：${d.name}（${d.id}）`),
            ...ds.changed.map(
              ([a, b]) => `- ${b.name}：${changedFields(a, b).join("・")} が変わった`,
            ),
            ...ds.removed.map((d) => `- 削除：${d.name}（${d.id}）`),
          ].slice(0, LIMIT),
          ...more(ds.added.length + ds.changed.length + ds.removed.length),
        ],
  );

  // 郵便番号（都道府県ごとの件数と例）
  // 区割りの改定でなくなった区の名前は、前回のデータにだけある
  const name = new Map([...p.districts, ...next.districts].map((d) => [d.id, d.name]));
  const rows = (d: DiffInput) =>
    d.postal.flatMap((t) => t.areas.map((a) => ({ ...a, prefCode: t.prefCode })));
  const pd = keyedDiff(
    rows(p),
    rows(next),
    (a) => `${a.prefCode}|${a.postalCode}|${a.municipalityCode}|${a.townName}`,
  );
  if (!empty(pd)) {
    const byPref = new Map<string, [number, number, number]>();
    const bump = (code: string, i: 0 | 1 | 2) => {
      const c = byPref.get(code) ?? [0, 0, 0];
      c[i]++;
      byPref.set(code, c);
    };
    for (const a of pd.added) bump(a.prefCode, 0);
    for (const a of pd.removed) bump(a.prefCode, 1);
    for (const [, b] of pd.changed) bump(b.prefCode, 2);
    const place = (a: { postalCode: string; municipalityName: string; townName: string }) =>
      `〒${a.postalCode.slice(0, 3)}-${a.postalCode.slice(3)} ${a.municipalityName}${a.townName ? ` ${a.townName}` : ""}`;
    const smdIds = (a: { districtIds: string[] }) =>
      a.districtIds.filter((id) => /^shugiin-\d{2}-\d+$/.test(id));
    const smd = (ids: string[]) => ids.map((id) => name.get(id) ?? id).join("・");
    // 小選挙区の変わり方。別の1つの区に変わったものは、区割りの改定でなければ読み取りや突き合わせのまちがいのおそれがある
    // （支所の受け持ちの一覧から支所が抜けたときなど）ので、ほかの変更に埋もれないように先に出す
    const moved: string[] = [];
    let settled = 0;
    let unsettled = 0;
    for (const [a, b] of pd.changed) {
      const [from, to] = [smdIds(a), smdIds(b)];
      if (from.length === 1 && to.length === 1 && from[0] !== to[0])
        moved.push(`- ${place(b)}：${smd(from)} → ${smd(to)}`);
      if (from.length > 1 && to.length === 1) settled++;
      if (from.length === 1 && to.length > 1) unsettled++;
    }
    section("郵便番号", [
      count(pd),
      "",
      ...(moved.length > 0
        ? [
            `**小選挙区が、別の1つの区に変わった町域が${moved.length}件あります。** 区割りの改定でなければ、読み取りや突き合わせのまちがいのおそれがあります。マージの前に確かめてください。`,
            "",
            ...moved.slice(0, LIMIT),
            ...more(moved.length),
            "",
          ]
        : []),
      ...(settled + unsettled > 0
        ? [
            `小選挙区の候補が複数から1つに決まったもの ${settled}件、1つから複数になったもの ${unsettled}件`,
            "",
          ]
        : []),
      "| 都道府県コード | 追加 | 削除 | 変更 |",
      "|---|---|---|---|",
      ...[...byPref]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([c, [x, y, z]]) => `| ${c} | ${x} | ${y} | ${z} |`),
      "",
      "例：",
      ...[
        ...pd.changed.map(
          ([a, b]) => `- ${place(b)}：小選挙区 ${smd(smdIds(a))} → ${smd(smdIds(b))}`,
        ),
        ...pd.added.map((a) => `- 追加 ${place(a)}：${smd(smdIds(a))}`),
        ...pd.removed.map((a) => `- 削除 ${place(a)}`),
      ].slice(0, LIMIT),
      ...more(pd.added.length + pd.changed.length + pd.removed.length),
    ]);
  }

  // 選挙と党派別の結果
  const el = keyedDiff(p.elections, next.elections, (e) => e.id);
  const er = keyedDiff(
    p.electionResults,
    next.electionResults,
    (r) => `${r.electionId}|${r.party}|${r.kind}`,
  );
  const et = keyedDiff(p.electionTurnout, next.electionTurnout, (t) => t.electionId);
  const cr = keyedDiff(
    p.candidateResults,
    next.candidateResults,
    (r) => `${r.electionId}|${r.districtId}|${r.name}|${r.party}`,
  );
  const elName = new Map(next.elections.map((e) => [e.id, e.name]));
  const crPlace = new Map([...p.districts, ...next.districts].map((d) => [d.id, d.name]));
  // 人口（決定事項61）。運営者が新しい年の表を置いたときだけ変わる
  const population = next.population;
  section(
    "人口",
    population && JSON.stringify(population) !== JSON.stringify(p.population)
      ? [
          `- ${population.asOf} 現在の人口${p.population ? `に変わった（前回：${p.population.asOf} 現在）` : "が入った"}（「国会議員と人口」のページに出る）`,
        ]
      : [],
  );
  // 選挙区ごとの有権者の数（決定事項62）。新しい年の表を置いたときと、区割り・定数が変わって載せなくなったときに変わる
  const electors = next.electors;
  section(
    "選挙区ごとの有権者の数",
    JSON.stringify(electors) === JSON.stringify(p.electors)
      ? []
      : [
          electors
            ? `- ${electors.asOf} 現在・${electors.districts.length}区${p.electors ? `に変わった（前回：${p.electors.asOf} 現在・${p.electors.districts.length}区）` : "が入った"}（選挙区のページと一覧に出る）`
            : "- 載せなくなった（いまの選挙区・定数と合う表がない）",
        ],
  );
  // 古い総選挙の党派別の当選者数（決定事項71）。運営者が書き写した表を変えたときだけ変わる
  const past = next.pastElections;
  section(
    "古い総選挙の党派別の当選者数",
    JSON.stringify(past) === JSON.stringify(p.pastElections)
      ? []
      : [
          past
            ? `- ${past.rounds[0]?.name}から${past.rounds.at(-1)?.name}まで・${past.rounds.length}回分${p.pastElections ? "に変わった" : "が入った"}（衆議院の「選挙の結果」のページに出る）`
            : "- 載せなくなった",
        ],
  );
  // 政党交付金（決定事項75）。新しい年の資料を置いたときと、政党の一覧が変わったときに変わる
  const subsidies = next.partySubsidies;
  section(
    "政党交付金",
    JSON.stringify(subsidies) === JSON.stringify(p.partySubsidies)
      ? []
      : [
          subsidies
            ? `- ${subsidies.year}年分・${subsidies.parties.length}の党と団体${p.partySubsidies ? `に変わった（前回：${p.partySubsidies.year}年分・${p.partySubsidies.parties.length}）` : "が入った"}（政党のページと「政党交付金」のページに出る）`
            : "- 載せなくなった",
          ...(subsidies?.parties ?? [])
            .filter((x) => x.partyId === null)
            .map((x) => `- いまの政党の一覧にない：${x.name}`),
        ],
  );
  // 国会で出た言葉（決定事項78）。運営者が会議録を読み直したときに変わる
  const wordList = (y: {
    year: number;
    whole: { speeches: number };
    months: { month: string }[];
  }) => `- ${y.year}年：発言${y.whole.speeches}件・${y.months.length}か月分`;
  section(
    "国会で出た言葉",
    JSON.stringify(next.kokkaiWords) === JSON.stringify(p.kokkaiWords)
      ? []
      : (next.kokkaiWords?.years.map(wordList) ?? ["- 載せなくなった"]),
  );
  // 歴代の内閣での役職（決定事項90）。名簿を取り直したときと、議員・登録が変わったときに変わる
  const posts = keyedDiff(
    p.cabinetHistory?.posts ?? [],
    next.cabinetHistory?.posts ?? [],
    (x) => `${x.personId}/${x.cabinetId}/${x.titles.join()}`,
  );
  const cabinetName = new Map(
    [...(p.cabinetHistory?.cabinets ?? []), ...(next.cabinetHistory?.cabinets ?? [])].map((c) => [
      c.id,
      c.name,
    ]),
  );
  const postLine = (x: NonNullable<Dataset["cabinetHistory"]>["posts"][number]) =>
    `${x.personId}：${cabinetName.get(x.cabinetId) ?? x.cabinetId} ${x.titles.join("・")}`;
  const SHOWN = 30;
  section(
    "歴代の内閣での役職",
    empty(posts)
      ? []
      : [
          `- ${count(posts)}（議員のページの「国会と内閣での経歴」に出る）`,
          ...[
            ...posts.added.map((x) => `- 追加：${postLine(x)}`),
            ...posts.changed.map(([, b]) => `- 変更：${postLine(b)}`),
            ...posts.removed.map((x) => `- 削除：${postLine(x)}`),
          ].slice(0, SHOWN),
        ],
  );
  section(
    "選挙",
    empty(el) && empty(er) && empty(et) && empty(cr)
      ? []
      : [
          ...el.added.map((e) => `- 追加：${e.name}（${e.date}）`),
          ...el.changed.map(
            ([a, b]) => `- ${b.name}：${changedFields(a, b).join("・")} が変わった`,
          ),
          ...el.removed.map((e) => `- 削除：${e.name}`),
          ...(empty(er)
            ? []
            : [
                `- 党派別の結果：${count(er)}（${[
                  ...new Set(
                    [...er.added, ...er.removed, ...er.changed.map(([, b]) => b)].map(
                      (r) => elName.get(r.electionId) ?? r.electionId,
                    ),
                  ),
                ].join("、")}）`,
              ]),
          ...(empty(et)
            ? []
            : [
                `- 有権者数・投票者数（投票率のもとの数）：${count(et)}（${[
                  ...et.added,
                  ...et.removed,
                  ...et.changed.map(([, b]) => b),
                ]
                  .map((t) => elName.get(t.electionId) ?? t.electionId)
                  .join("、")}）`,
              ]),
          ...(empty(cr)
            ? []
            : [
                `- 候補者ごとの結果：${count(cr)}`,
                ...[
                  ...cr.changed.map(
                    ([a, b]) =>
                      `  - ${crPlace.get(b.districtId) ?? b.districtId} ${b.name}：${changedFields(a, b).join("・")} が変わった`,
                  ),
                  ...cr.removed.map(
                    (r) => `  - 削除 ${crPlace.get(r.districtId) ?? r.districtId} ${r.name}`,
                  ),
                ].slice(0, LIMIT),
              ]),
        ],
  );

  // 議員と会派
  const personName = new Map(
    [...p.people, ...next.people].map((x) => [x.id, x.name.value ?? x.id]),
  );
  const factionName = new Map([...p.factions, ...next.factions].map((f) => [f.id, f.shortName]));
  const districtName = new Map([...p.districts, ...next.districts].map((d) => [d.id, d.name]));
  const ms = keyedDiff(p.memberships, next.memberships, (x) => x.id);
  /** 当選した回（決定事項39）が入っただけの在職。取り込みを始めた週は多いので、1行にまとめる */
  const onlyElectedInFilled = (a: object, b: object) =>
    !("electedIn" in a) && changedFields(a, b).join() === "electedIn";
  const filled = ms.changed.filter(([a, b]) => onlyElectedInFilled(a, b));
  /** この取り込みで在職が終わった人（議員一覧から外れた人。決定事項35） */
  const justLeft = new Set(
    ms.changed.flatMap(([a, b]) => (a.to === null && b.to !== null ? [b.personId] : [])),
  );
  const people = keyedDiff(p.people, next.people, (x) => x.id);
  // 在職が終わった人は、値の出典が載っていたときの一覧に替わるだけなので、値が同じなら人の変更に数えない
  const pe = {
    ...people,
    changed: people.changed.filter(
      ([a, b]) => !justLeft.has(b.id) || withoutSourceIds(a) !== withoutSourceIds(b),
    ),
  };
  const houseName = new Map([...p.chambers, ...next.chambers].map((c) => [c.id, c.name]));
  const fa = keyedDiff(p.factions, next.factions, (x) => x.id);
  const msOf = new Map(next.memberships.map((m) => [m.personId, m]));
  const where = (id: string) => {
    const m = msOf.get(id);
    const d = m?.districtId.value;
    return d ? `、${districtName.get(d) ?? d}` : "";
  };
  const lastFaction = (m: (typeof next.memberships)[number]) =>
    m.affiliations.at(-1)?.value?.factionId ?? "";
  // 新しい議員の URL のうち、ローマ字の長音を読みの区切りで決めたもの（人が確かめる。件数で切らない）
  const uncertainSlugs = pe.added.flatMap((x) => {
    const words = uncertainRomajiWords(x.nameKana.value ?? "");
    return words.length > 0 ? [`- \`${x.slug}\`（${words.join("・")}）`] : [];
  });
  const memberLines = [
    ...pe.added.map(
      (x) => `- 新しい議員：${x.name.value}（${x.id}${where(x.id)}）URL \`${x.slug}\``,
    ),
    ...pe.removed.map((x) => `- 削除：${x.name.value}（${x.id}）`),
    ...pe.changed.map(
      ([a, b]) =>
        `- ${b.name.value}（${b.id}）：${changedFields(a, b).join("・")} が変わった${
          a.slug !== b.slug
            ? `（URL が \`${a.slug}\` → \`${b.slug}\`。apps/web/public/_redirects に 301 の転送を足す）`
            : ""
        }`,
    ),
    // すでにいる人の新しい在職（院を移った・議員に戻った）。新しい人の在職は、上の「新しい議員」に出ている
    ...ms.added
      .filter((m) => !pe.added.some((x) => x.id === m.personId))
      .map((m) => {
        const d = m.districtId.value;
        return `- 新しい在職：${personName.get(m.personId) ?? m.personId}（${m.personId}）${
          houseName.get(m.chamberId) ?? m.chamberId
        }議員${d ? `、${districtName.get(d) ?? d}` : ""}。院を移った人・議員に戻った人`;
      }),
    ...(filled.length > 0
      ? [
          `- 当選した回を取り込んだ：${filled.length}人（議員個人のページを読み直した人。ほかの項目は変わっていない）`,
        ]
      : []),
    ...ms.changed.flatMap(([a, b]) => {
      if (onlyElectedInFilled(a, b)) return [];
      const who = `${personName.get(b.personId) ?? b.personId}（${b.personId}）`;
      const house = houseName.get(b.chamberId) ?? b.chamberId;
      const d = b.districtId.value;
      const district = d ? `、${districtName.get(d) ?? d}` : "";
      if (a.to === null && b.to !== null)
        return `- 在職が終わった：${who}${house}議員${district}。${b.to} まで${
          b.end?.note ? `（${b.end.note}）` : ""
        }`;
      if (a.to !== null && b.to !== null && a.to !== b.to)
        return `- ${who}：${house}の在職の終わりの日 ${a.to} → ${b.to}${
          b.end?.note ? `（${b.end.note}）` : ""
        }`;
      const fields = changedFields(a, b);
      const fa0 = lastFaction(a);
      const fa1 = lastFaction(b);
      const faction =
        fa0 !== fa1
          ? `（会派 ${factionName.get(fa0) ?? fa0} → ${factionName.get(fa1) ?? fa1}）`
          : "";
      return `- ${personName.get(b.personId) ?? b.personId}：在職の ${fields.join("・")} が変わった${faction}`;
    }),
    ...ms.removed.map(
      (m) => `- 在職の削除：${personName.get(m.personId) ?? m.personId}（${m.id}）`,
    ),
  ];
  section(
    "議員",
    empty(pe) && empty(ms)
      ? []
      : [
          `人：${count(pe)}、在職：${count(ms)}`,
          "",
          ...memberLines.slice(0, LIMIT),
          ...more(memberLines.length),
          ...(uncertainSlugs.length > 0
            ? [
                "",
                "新しい議員の URL のうち、ローマ字の長音（こう＋いち → koichi、いの＋うえ → inoue など）を、かなの形だけで決めたもの。URL はあとから変えないので、マージの前に確かめる。違っていたら `data/normalized/people/{ID}.json` の `slug` を直し、`pnpm data:lastmod data/normalized` を実行して、その日のうちにマージする（夜間の取り込みは毎晩このブランチを作り直すので、マージの前に次の晩が来ると直した URL が元に戻る）：",
                ...uncertainSlugs,
              ]
            : []),
        ],
  );
  section(
    "会派",
    empty(fa)
      ? []
      : [
          ...fa.added.map((f) => `- 追加：${f.name}（${f.id}）`),
          // 同じ院で同じ変わり方の会派はまとめる（院の資料の「〇日現在」が進んだだけの晩に、会派の数だけ並べない）。
          // 衆参で同じ名前の会派があるので、院の名前を添える
          ...(() => {
            const chamberName = new Map(
              [...p.chambers, ...next.chambers].map((c) => [c.id, c.name]),
            );
            const groups = new Map<string, { chamber: string; text: string; names: string[] }>();
            for (const [a, b] of fa.changed) {
              const text = describeFieldChanges(a, b, FACTION_FIELDS).join("、");
              const chamber = chamberName.get(b.chamberId) ?? b.chamberId;
              const key = `${b.chamberId}|${text}`;
              const g = groups.get(key) ?? { chamber, text, names: [] };
              g.names.push(b.name);
              groups.set(key, g);
            }
            return [...groups.values()].map(({ chamber, text, names }) =>
              names.length > 3
                ? `- ${chamber}の${names.length}会派（${names.join("、")}）：${text}`
                : names.map((n) => `- ${chamber}の${n}：${text}`).join("\n"),
            );
          })(),
          ...fa.removed.map((f) => `- 削除：${f.name}（${f.id}）`),
        ],
  );

  // 委員会と役職
  const co = keyedDiff(p.committees, next.committees, (x) => x.id);
  const ro = keyedDiff(p.roles, next.roles, (x) => x.id);
  const orgName = new Map<string, string>([
    ...[...p.committees, ...next.committees].map((c): [string, string] => [c.id, c.name]),
    ...[...p.chambers, ...next.chambers].map((c): [string, string] => [c.id, c.name]),
    ...[...p.parties, ...next.parties].map((x): [string, string] => [x.id, x.name]),
  ]);
  const roleText = (r: (typeof next.roles)[number]) =>
    `${personName.get(r.personId) ?? r.personId}：${r.orgId ? `${orgName.get(r.orgId) ?? r.orgId} ` : ""}${r.title}`;
  section(
    "委員会と役職",
    empty(co) && empty(ro)
      ? []
      : [
          `委員会：${count(co)}、役職：${count(ro)}`,
          "",
          ...[
            ...co.added.map((c) => `- 委員会の追加：${c.name}（${c.id}）`),
            ...co.changed.map(
              ([a, b]) => `- ${b.name}：${changedFields(a, b).join("・")} が変わった`,
            ),
            ...co.removed.map((c) => `- 委員会の削除：${c.name}（${c.id}）`),
            ...ro.added.map((r) => `- 追加 ${roleText(r)}`),
            ...ro.changed.map(([a, b]) =>
              a.title !== b.title
                ? `- ${roleText(b)}（${a.title} から）`
                : `- ${roleText(b)}：${changedFields(a, b).join("・")} が変わった`,
            ),
            ...ro.removed.map((r) => `- 削除 ${roleText(r)}`),
          ].slice(0, LIMIT),
          ...more(
            co.added.length +
              co.changed.length +
              co.removed.length +
              ro.added.length +
              ro.changed.length +
              ro.removed.length,
          ),
        ],
  );

  // サイトの「最近の変更」に足す分（決定事項36）。中身は上の会派・役職などの差分と同じなので、件数だけを出す
  const newChanges = next.changes.slice(p.changes.length);
  const KIND: Record<(typeof newChanges)[number]["kind"], string> = {
    dissolution: "院の解散",
    "general-election": "総選挙のあとの切り替え",
    member: "議員一覧",
    org: "委員会・会派の新設と廃止",
    faction: "会派の異動",
    role: "役職",
    party: "政党の一覧",
    "party-leader": "政党の代表者",
  };
  section(
    "「最近の変更」に載る分",
    newChanges.length === 0
      ? []
      : [
          `${newChanges.length}件（${(Object.keys(KIND) as (keyof typeof KIND)[])
            .map((k) => [KIND[k], newChanges.filter((c) => c.kind === k).length] as const)
            .filter(([, n]) => n > 0)
            .map(([label, n]) => `${label} ${n}`)
            .join("・")}）。マージすると「公式の資料の変更」としてサイトに出る`,
        ],
  );

  // 政党と政党への所属（決定事項33）。党を移った・離れた人をマージの前に確かめられるよう、氏名と党名で出す
  const partyName = new Map([...p.parties, ...next.parties].map((x) => [x.id, x.name]));
  const pa = keyedDiff(p.parties, next.parties, (x) => x.id);
  const pm = keyedDiff(
    p.partyMemberships,
    next.partyMemberships,
    (x) => `${x.personId}|${x.partyId}|${x.from}`,
  );
  const pmText = (x: (typeof next.partyMemberships)[number]) =>
    `${personName.get(x.personId) ?? x.personId}（${partyName.get(x.partyId) ?? x.partyId}）`;
  const pmEnded = pm.changed.filter(([a, b]) => a.to === null && b.to !== null);
  const pmOther = pm.changed.filter(([a, b]) => !(a.to === null && b.to !== null));
  const pmLines = [
    ...pmEnded.map(([, b]) => `- 載らなくなった：${pmText(b)}（${b.to}に載っていないことを確認）`),
    ...pm.added.map(
      (x) => `- 載った：${pmText(x)}${x.to === null ? "" : `（${x.from}〜${x.to}）`}`,
    ),
    ...pmOther.map(([a, b]) => `- ${pmText(b)}：${changedFields(a, b).join("・")} が変わった`),
    ...pm.removed.map((x) => `- 記録の削除：${pmText(x)}（${x.from}〜${x.to ?? ""}）`),
  ];
  // 初めての取り込みは人数が多いので、党ごとの人数だけを出す
  const firstImport = p.partyMemberships.length === 0;
  const perParty = [...new Set(pm.added.map((x) => x.partyId))].map(
    (id) => `${partyName.get(id) ?? id} ${pm.added.filter((x) => x.partyId === id).length}人`,
  );
  const PARTY_LIMIT = 100;
  section(
    "政党の所属",
    empty(pa) && empty(pm)
      ? []
      : [
          `政党：${count(pa)}、所属の記録：${count(pm)}`,
          "",
          ...pa.added.map((x) => `- 政党の追加：${x.name}（${x.id}）`),
          ...pa.changed.map(
            ([a, b]) => `- ${b.name}：${changedFields(a, b).join("・")} が変わった`,
          ),
          ...pa.removed.map((x) => `- 政党の削除：${x.name}（${x.id}）`),
          ...(firstImport
            ? [`- 初めて取り込んだ所属の記録：${perParty.join("、")}`]
            : [
                ...pmLines.slice(0, PARTY_LIMIT),
                ...(pmLines.length > PARTY_LIMIT
                  ? [`- ほか ${pmLines.length - PARTY_LIMIT}件`]
                  : []),
              ]),
        ],
  );

  // 議員の資金管理団体（総務省の政治団体名簿。決定事項31）
  const po = keyedDiff(p.politicalOrganizations, next.politicalOrganizations, (x) => x.id);
  const prefName = (code: string) => PREFECTURES.find((x) => x.code === code)?.name ?? code;
  const orgText = (o: Pick<PoliticalOrganization, "name" | "filedWith">) =>
    `${o.name}（${o.filedWith.kind === "minister" ? "総務大臣届出" : `${prefName(o.filedWith.prefCode)}選挙管理委員会届出`}）`;
  section(
    "議員の資金管理団体",
    empty(po)
      ? []
      : [
          count(po),
          "",
          ...[
            ...po.added.map(
              (o) => `- 追加：${personName.get(o.personId) ?? o.personId}：${orgText(o)}`,
            ),
            ...po.changed.map(
              ([a, b]) =>
                `- ${personName.get(b.personId) ?? b.personId}：${orgText(a)} → ${orgText(b)}`,
            ),
            ...po.removed.map(
              (o) => `- 削除：${personName.get(o.personId) ?? o.personId}：${orgText(o)}`,
            ),
          ].slice(0, LIMIT),
          ...more(po.added.length + po.changed.length + po.removed.length),
        ],
  );

  // 議員に関係する国会議員関係政治団体（決定事項49）。初めて取り込むときは千件を超えるので、件数だけ
  const related = keyedDiff(p.relatedOrganizations, next.relatedOrganizations, (x) => x.id);
  const relatedText = (o: (typeof next.relatedOrganizations)[number]) =>
    `${personName.get(o.personId) ?? o.personId}：${orgText(o)}・区分${o.categories.join("・")}`;
  section(
    "議員に関係する政治団体",
    empty(related)
      ? []
      : [
          count(related),
          ...(p.relatedOrganizations.length === 0
            ? []
            : [
                "",
                ...[
                  ...related.added.map((o) => `- 追加：${relatedText(o)}`),
                  ...related.changed.map(([a, b]) => `- ${relatedText(a)} → ${relatedText(b)}`),
                  ...related.removed.map((o) => `- 削除：${relatedText(o)}`),
                ].slice(0, LIMIT),
                ...more(related.added.length + related.changed.length + related.removed.length),
              ]),
        ],
  );

  // 発言件数（議員ごとに7日ごとに数え直す）。数え直した日（checkedOn）だけの違いは、変わったものに数えない
  const withoutChecked = (xs: Dataset["speechStats"]) =>
    xs.map(({ checkedOn: _, ...rest }) => rest);
  const spKey = (x: { personId: string; chamberId: string }) => `${x.personId}|${x.chamberId}`;
  const sp = keyedDiff(withoutChecked(p.speechStats), withoutChecked(next.speechStats), spKey);
  const prevChecked = new Map(p.speechStats.map((x) => [spKey(x), x.checkedOn]));
  const rechecked = next.speechStats.filter((x) => {
    const before = prevChecked.get(spKey(x));
    return before !== undefined && before !== x.checkedOn;
  }).length;
  section(
    "発言件数",
    empty(sp)
      ? rechecked > 0
        ? [`件数の変化なし（数え直した ${rechecked}人）`]
        : []
      : [
          `追加 ${sp.added.length}・削除 ${sp.removed.length}・件数が変わった ${sp.changed.length}（数え直した ${rechecked}人）`,
          "",
          ...sp.changed
            .slice(0, LIMIT)
            .map(
              ([a, b]) =>
                `- ${personName.get(b.personId) ?? b.personId}：${a.counts.value?.total ?? "データなし"} → ${b.counts.value?.total ?? "データなし"}件（${b.period.to}時点の会議録で）`,
            ),
          ...more(sp.changed.length),
        ],
  );

  if (lines.length === 4) lines.push("", "（データの中身の変化はありません）");

  // 発言件数の状態（変化ではない）。前回の記録のままの議員やデータなしの議員に、Actions のログを開かずに気づけるように。
  // データの日付（出典の取得日のうち最も新しい日）は、出典が変わらない間は進まないので、日数の起点には実行した日を使う
  const today =
    runDate ??
    [next.manifest.generatedAt, ...next.speechStats.map((x) => x.checkedOn)].sort().at(-1) ??
    next.manifest.generatedAt;
  const daysSince = (d: string) =>
    Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000);
  const stale = next.speechStats.filter((x) => daysSince(x.checkedOn) > STALE_SPEECH_DAYS);
  const unknown = next.speechStats.filter((x) => x.counts.value === null);
  const nameOf = (personId: string) => personName.get(personId) ?? personId;
  const statusLines = [
    ...(stale.length > 0
      ? [
          `- 最後に数え直してから${STALE_SPEECH_DAYS}日を超えた議員 ${stale.length}人（取得の失敗が続いている、または夜間の Pull Request をしばらくマージしていない）：` +
            stale
              .slice(0, LIMIT)
              .map((x) => `${nameOf(x.personId)}（${x.checkedOn}）`)
              .join("、") +
            (stale.length > LIMIT ? ` ほか ${stale.length - LIMIT}人` : ""),
        ]
      : []),
    ...unknown
      .slice(0, LIMIT)
      .map((x) => `- 件数がデータなし：${nameOf(x.personId)}（${x.counts.note ?? "注記なし"}）`),
    ...more(unknown.length),
  ];
  section("発言件数で確かめてほしいこと", statusLines);
  section("取り込みで確かめてほしいこと", reviewNotes);
  lines.push(
    "",
    "---",
    "この Pull Request は夜間の取り込み（GitHub Actions）が作りました。自動ではマージしません。中身を確かめてからマージしてください。",
  );
  return `${lines.join("\n")}\n`;
}
