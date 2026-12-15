/**
 * 国会会議録の API から、国会議員（衆議院・参議院）の発言件数を作る（取得・集計）。docs/plan.md の決定事項24。
 *
 * - 議員ごとに、いまの任期の始まりから今日までの発言を、新しい順に100件ずつ取得し、すべて数え直す
 *   （会議録は数週間遅れて公開されるので、前回より後の日付だけを足していく方法では取りこぼす）
 * - 数え直すのは、まだ数えていない議員と、最後に数え直した日（checkedOn）から7日以上たった議員。
 *   1回に数える人数には上限があり、残りは次の日以降に回す（夜間の実行時間を一定に保つ。
 *   夜間の Pull Request をマージしなくても、main の記録が古いままなら翌日また数え直すので、作業が失われない。
 *   そのかわり、数え直しが次の議員へ進むのはマージしたときだけ）
 * - 取得し直しても件数と最近の会議が前回と同じなら、件数の記録（数えた日・出典）は前回のまま（ページの更新日が進まない）
 * - 応答の原本は保存しない（発言の本文を含むため）
 * - 1人分の取得に失敗したとき・上限を超えたとき・件数が合わないときは、前回の記録を残して警告にとどめる
 *   （ほかのデータの更新を止めない）
 * - API が止まっている夜に再試行を重ねないよう、取得の失敗が続いたら、その晩の残りは取りにいかない。
 *   まだ1人も数え直せていないうちの失敗が続くときも、種類によらず止める（断られている・API が変わったなど）。
 *   1回の実行で使うリクエストの数と時間にも上限がある（夜間の実行の制限時間の中に収める）。残りは次の日以降に回す
 * - 会議録での読みの書き方がふりがなと違う議員は、運営者が登録した読み（data/curated/speech-speaker/）でも検索する。
 *   登録した読みでまだ数えていない議員は、7日たっていなくても数え直す
 */
import { canonicalJson } from "@gikai-lens/core";
import { type Membership, type Person, type Source, SpeechStats } from "@gikai-lens/schema";
import type { SpeakerAlias } from "../curated/speech-speaker.ts";
import { FetchError, type PoliteFetcher } from "../fetch/http.ts";
import {
  buildSpeechStats,
  houseOf,
  type MemberSpeechStats,
  speechSourceId,
  unknownSpeechStats,
} from "../normalize/speech-stats.ts";
import {
  NDL,
  parseSpeechPage,
  type SpeechRecord,
  SpeechRecordError,
  speechQueryUrl,
} from "../sources/ndl-speech.ts";

/** fetcher に設定する、国会会議録検索システムへの間隔 */
export const NDL_HOST_INTERVAL = { [NDL.host]: NDL.minIntervalMs };

/** 数え直すまでの日数 */
export const RECHECK_DAYS = 7;
/** 1回に数え直す人数の上限（夜間の実行時間を一定に保つ。--all-speeches では使わない） */
export const MAX_MEMBERS_PER_RUN = 80;
/** 1人あたりの取得の上限（100件ずつ） */
const MAX_PAGES = 100;
/** 取得の失敗がこの人数だけ続いたら、その晩の残りは取りにいかない（API が止まっているとみる） */
export const MAX_CONSECUTIVE_FAILURES = 2;
/**
 * その晩まだ1人も数え直せていないうちに、失敗の種類によらずこの人数だけ失敗したら、その晩の残りは取りにいかない
 * （全員が同じ400番台で失敗するとき。断られている・API の URL や項目名が変わったなど、議員の事情ではないとみる）
 */
export const MAX_FAILURES_BEFORE_FIRST_SUCCESS = 5;
/** 1回の実行で使うリクエストの数と時間の上限（--all-speeches では使わない）。超えたら、残りは次の日以降に回す */
export const RUN_BUDGET = { requests: 300, ms: 25 * 60_000 };

/** その議員だけの事情で数えられないとき（件数が多すぎる・合わない）。API が止まっているとはみなさない */
class MemberSpecificError extends Error {}

/**
 * API 全体の障害を示す失敗か（応答がない・429・500番台・JSON として読めない・応答全体の形が違う）。
 * 400番台・転送を断ったとき・発言1件の項目の欠け・件数が多すぎる・合わないは、その議員の検索結果だけの事情とみる
 * （いつも失敗する議員が続いても、ほかの議員の数え直しを止めないように）
 */
function isOutage(e: unknown): boolean {
  if (e instanceof MemberSpecificError || e instanceof SpeechRecordError) return false;
  if (e instanceof FetchError) return e.status === null || e.status === 429 || e.status >= 500;
  return true;
}

const noSpace = (s: string) => s.replace(/[\s　]/g, "");
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * 数えた日（期間の終わり・数え直した日・出典の取得日）のほかが、前回と同じか（同じなら件数の記録は前回のまま）。
 * 件数だけでなく、出典や注記の書き方も比べる（数え方や書き方を変えたときに、古い記録が残らないように）
 */
const sameRecord = (
  a: { stats: SpeechStats; source: Source },
  b: { stats: SpeechStats; source: Source },
) => {
  const key = (x: { stats: SpeechStats; source: Source }) => {
    const { checkedOn: _c, period, ...stats } = x.stats;
    const { retrievedAt: _r, ...source } = x.source;
    return canonicalJson({ stats, from: period.from, source });
  };
  return key(a) === key(b);
};

async function getJson(fetcher: PoliteFetcher, url: string): Promise<unknown> {
  const res = await fetcher.get(url);
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(res.body));
}

/** 発言者（読み）の発言を全ページ取得する。件数が API の件数と合わなければ例外 */
async function fetchAll(
  fetcher: PoliteFetcher,
  q: { speaker: string; from: string; until: string },
): Promise<{ records: SpeechRecord[]; requests: number }> {
  const records = new Map<string, SpeechRecord>();
  let start = 1;
  let total = 0;
  let requests = 0;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES)
      throw new MemberSpecificError(
        `発言が ${MAX_PAGES * NDL.maximumRecords} 件を超える（上限を確かめる）`,
      );
    const url = speechQueryUrl({ ...q, startRecord: start });
    const p = parseSpeechPage(await getJson(fetcher, url), url);
    requests++;
    total = p.numberOfRecords;
    for (const r of p.records) records.set(r.speechID, r);
    if (p.nextRecordPosition === null || p.records.length === 0) break;
    start = p.nextRecordPosition;
  }
  // 取得の途中で会議録が公開されると、新しい順の位置がずれて重複や取りこぼしが出る。重複は除き、件数を照合する
  if (records.size !== total)
    throw new MemberSpecificError(
      `集めた発言 ${records.size}件が、API の件数 ${total}件と合わない`,
    );
  return { records: [...records.values()], requests };
}

export interface SpeechStatsBuild {
  speechStats: SpeechStats[];
  sources: Source[];
  /** 前回の記録を残した議員など（取り込みは止めない） */
  warnings: string[];
  requests: number;
  refreshed: number;
  /** 上限や取得の失敗が続いたため、次の日以降に回した人数 */
  deferred: number;
  /**
   * 「議員として」に数えた発言のうち、冒頭が「役（…君）」の書き方のものがあれば、役の名前と件数（夜間の Pull Request の本文に出す）。
   * 見落とした議事進行の役（年長の委員・団長など）がないかを確かめるため。氏名と本文は出さない
   */
  roleNote: string | null;
}

/** 役の名前ごとの件数を、夜間の Pull Request の本文に出す1行にする */
export function roleLabelNote(counts: Record<string, number>): string | null {
  const entries = Object.entries(counts).sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
  if (entries.length === 0) return null;
  return `国会での発言件数：今回数え直した議員の「議員として」に数えた発言に、冒頭が「役（…君）」の書き方のものがある（${entries
    .map(([role, n]) => `${role} ${n}件`)
    .join("、")}）。議事を進める役なら、ndl-speech.ts の PRESIDING に足す`;
}

export async function buildSpeechStatsFromApi(
  fetcher: PoliteFetcher,
  ctx: {
    people: Person[];
    memberships: Membership[];
    prev: { speechStats: SpeechStats[]; sources: Source[] };
    today: string;
    /** 期限や上限によらず全員分を数え直す（数え方を変えたとき） */
    all?: boolean;
    /** 取得しない（ほかの手順で問題があり、書き出さないと分かっているとき）。前回の記録だけを使う */
    skip?: boolean;
    /** 時計（テスト用） */
    now?: () => number;
    /** 運営者が登録した、会議録での読み（人の ID ごと） */
    aliases?: ReadonlyMap<string, SpeakerAlias>;
  },
): Promise<SpeechStatsBuild> {
  if (fetcher.intervalFor(NDL.host) < NDL.minIntervalMs)
    throw new Error(`国会会議録検索システムへの間隔が ${NDL.minIntervalMs} ミリ秒より短い`);
  const warnings: string[] = [];
  const roleCounts: Record<string, number> = {};
  const prevStats = new Map(ctx.prev.speechStats.map((s) => [s.personId, s]));
  const prevSources = new Map(ctx.prev.sources.map((s) => [s.id, s]));
  const personById = new Map(ctx.people.map((p) => [p.id, p]));
  const members = ctx.memberships
    .filter((m) => m.to === null)
    .flatMap((membership) => {
      const person = personById.get(membership.personId);
      return person ? [{ person, membership }] : [];
    });

  // 数え直す順番：まだ数えていない議員（任期が変わった議員・登録した読みでまだ数えていない議員を含む）→ 最後に数えた日が古い議員
  const ageOf = (personId: string, from: string) => {
    const p = prevStats.get(personId);
    const alias = ctx.aliases?.get(personId);
    if (alias && !p?.counts.locator?.includes(`会議録での読み「${alias.yomi}」`))
      return Number.POSITIVE_INFINITY;
    return p && p.period.from === from
      ? daysBetween(p.checkedOn, ctx.today)
      : Number.POSITIVE_INFINITY;
  };
  const due = members
    .filter(
      ({ person, membership }) => ctx.all || ageOf(person.id, membership.from) >= RECHECK_DAYS,
    )
    .sort(
      (a, b) =>
        ageOf(b.person.id, b.membership.from) - ageOf(a.person.id, a.membership.from) ||
        Number(a.person.id.slice(1)) - Number(b.person.id.slice(1)),
    );
  const toCount = new Set(
    (ctx.skip ? [] : ctx.all ? due : due.slice(0, MAX_MEMBERS_PER_RUN)).map((d) => d.person.id),
  );

  const out: { stats: SpeechStats; source: Source }[] = [];
  // 前回の記録を使う。任期が変わった議員の前回の記録は前の任期のものなので使わない（データなしになる）
  const keepPrev = (personId: string, from: string) => {
    const s = prevStats.get(personId);
    const src = prevSources.get(speechSourceId(personId));
    if (s && src && s.period.from === from) out.push({ stats: s, source: src });
  };
  const now = ctx.now ?? Date.now;
  const startedAt = now();
  let requests = 0;
  let refreshed = 0;
  let stopped = 0;
  let consecutiveFailures = 0;
  let failures = 0;
  let stopReason: string | null = null;
  for (const { person, membership } of members) {
    if (!toCount.has(person.id)) {
      keepPrev(person.id, membership.from);
      continue;
    }
    if (stopReason === null && !ctx.all) {
      if (requests >= RUN_BUDGET.requests)
        stopReason = `リクエストが ${RUN_BUDGET.requests}件に達した`;
      else if (now() - startedAt >= RUN_BUDGET.ms)
        stopReason = `${Math.round(RUN_BUDGET.ms / 60_000)}分を超えた`;
    }
    if (stopReason !== null) {
      stopped++;
      keepPrev(person.id, membership.from);
      continue;
    }
    const kana = person.nameKana.value;
    const name = person.name.value;
    const who = `${name}（${person.id}）`;
    if (!kana || !name) {
      warnings.push(`${who}：氏名かふりがながないので数えない`);
      keepPrev(person.id, membership.from);
      continue;
    }
    let built: MemberSpeechStats;
    const alias = ctx.aliases?.get(person.id);
    try {
      const fetchWithRetry = async (speaker: string) => {
        const q = { speaker, from: membership.from, until: ctx.today };
        try {
          return await fetchAll(fetcher, q);
        } catch (e) {
          if (!(e instanceof Error) || !e.message.includes("合わない")) throw e;
          return await fetchAll(fetcher, q); // 取得の途中で会議録が公開されたときは、1回だけ取り直す
        }
      };
      const got = await fetchWithRetry(kana);
      requests += got.requests;
      // 登録した会議録での読みでも検索する
      if (alias) {
        const more = await fetchWithRetry(alias.yomi);
        requests += more.requests;
        got.records.push(...more.records);
      }
      built = buildSpeechStats({
        person,
        membership,
        records: got.records,
        until: ctx.today,
        ...(alias ? { alias } : {}),
      });
      // 0件のときは、会議録の読みの書き方が議員のふりがなと違って数え漏れていないか、氏名で確かめる
      if (built.stats.counts.value?.total === 0) {
        const url = speechQueryUrl({ speaker: name, from: membership.from, until: ctx.today });
        const p = parseSpeechPage(await getJson(fetcher, url), url);
        requests++;
        const other = p.records.find(
          (r) =>
            r.speechOrder > 0 &&
            noSpace(r.speaker) === noSpace(name) &&
            noSpace(r.speakerYomi ?? "") !== noSpace(kana) &&
            noSpace(r.speakerYomi ?? "") !== alias?.yomi,
        );
        if (other) {
          built = unknownSpeechStats(
            { person, membership, until: ctx.today },
            `会議録の読み「${other.speakerYomi ?? "なし"}」が、${houseOf(membership.chamberId)}のサイトのふりがなと違うため、確かめるまで数えていない`,
          );
          warnings.push(
            `${who}：会議録の読み「${other.speakerYomi}」がふりがなと違う（件数はデータなし）`,
          );
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      warnings.push(`${who}：数えられなかったので前回の記録のまま（${msg}）`);
      keepPrev(person.id, membership.from);
      failures++;
      // API 全体の障害を示す失敗が続くときは、API が止まっているとみて、その晩の残りは取りにいかない
      if (isOutage(e)) {
        consecutiveFailures++;
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES)
          stopReason = `国会会議録の API の取得に ${consecutiveFailures}人続けて失敗した`;
      }
      // まだ1人も数え直せていないうちの失敗が続くときは、種類によらず止める（断られている・API が変わったなど）
      if (stopReason === null && refreshed === 0 && failures >= MAX_FAILURES_BEFORE_FIRST_SUCCESS)
        stopReason = `その晩まだ1人も数え直せていないうちに、国会会議録の API の取得に ${failures}人続けて失敗した（断られているか、API が変わったおそれ）`;
      continue;
    }
    consecutiveFailures = 0;
    const parsed = SpeechStats.safeParse(built.stats);
    if (!parsed.success) {
      warnings.push(
        `${who}：記録がスキーマに合わないので前回のまま（${parsed.error.issues[0]?.message}）`,
      );
      keepPrev(person.id, membership.from);
      continue;
    }
    refreshed++;
    for (const [role, n] of Object.entries(built.roleLabels))
      roleCounts[role] = (roleCounts[role] ?? 0) + n;
    if (built.nameMismatches > 0)
      warnings.push(`${who}：読みが同じで氏名が違う発言 ${built.nameMismatches}件を数えていない`);
    const prev = prevStats.get(person.id);
    const prevSource = prevSources.get(speechSourceId(person.id));
    if (prev && prevSource && sameRecord({ stats: prev, source: prevSource }, built)) {
      // 件数は前回のまま。数え直した日だけ進める（ページの更新日には含めない）
      out.push({ stats: { ...prev, checkedOn: ctx.today }, source: prevSource });
    } else {
      out.push({ stats: built.stats, source: built.source });
    }
  }
  if (stopReason !== null && stopped > 0)
    warnings.unshift(
      `${stopReason}ので、残りの ${stopped}人は取りにいかず、前回の記録のまま（次の日以降に数え直す）`,
    );
  return {
    speechStats: out.map((x) => x.stats),
    sources: out.map((x) => x.source),
    warnings,
    requests,
    refreshed,
    deferred: Math.max(0, due.length - toCount.size) + stopped,
    roleNote: roleLabelNote(roleCounts),
  };
}
