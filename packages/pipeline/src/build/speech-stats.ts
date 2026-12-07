/**
 * 国会会議録の API から、衆議院議員の発言件数を作る（取得・集計）。docs/plan.md の決定事項24。
 *
 * - 議員ごとに、いまの任期の始まりから今日までの発言を、新しい順に100件ずつ取得する
 * - 取得は議員ごとに週1回（議員プロフィールと同じ曜日の割り振り）。それ以外の日は前回の記録をそのまま使う
 * - 取得し直しても件数と最近の会議が前回と同じなら、前回の記録（数えた日・出典）のまま
 *   （ページの更新日が毎週進まないように）
 */
import type { Membership, Person, Source, SpeechStats } from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { CHAMBER_IDS } from "../normalize/kokkai-districts.ts";
import { buildSpeechStats, speechSourceId } from "../normalize/speech-stats.ts";
import { NDL, parseSpeechPage, type SpeechRecord, speechQueryUrl } from "../sources/ndl-speech.ts";
import { profileDue } from "./shugiin-members.ts";

/** fetcher に設定する、国会会議録検索システムへの間隔 */
export const NDL_HOST_INTERVAL = { [NDL.host]: NDL.minIntervalMs };

/** 1人あたりの取得の上限（大臣などで件数がとても多いとき。超えたら止めて確かめる） */
const MAX_PAGES = 30;

const same = (a: SpeechStats, b: SpeechStats) =>
  JSON.stringify([a.counts.value, a.recent, a.period.from]) ===
  JSON.stringify([b.counts.value, b.recent, b.period.from]);

export async function buildSpeechStatsFromApi(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: {
    people: Person[];
    memberships: Membership[];
    prev: { speechStats: SpeechStats[]; sources: Source[] };
    today: string;
    /** 週1回の順番によらず全員分を取得し直す */
    all?: boolean;
  },
): Promise<{
  speechStats: SpeechStats[];
  sources: Source[];
  problems: string[];
  fetched: number;
  refreshed: number;
  nameMismatches: string[];
}> {
  if (fetcher.intervalFor(NDL.host) < NDL.minIntervalMs)
    throw new Error(`国会会議録検索システムへの間隔が ${NDL.minIntervalMs} ミリ秒より短い`);
  const problems: string[] = [];
  const nameMismatches: string[] = [];
  const prevStats = new Map(ctx.prev.speechStats.map((s) => [s.personId, s]));
  const prevSources = new Map(ctx.prev.sources.map((s) => [s.id, s]));
  const personById = new Map(ctx.people.map((p) => [p.id, p]));
  const speechStats: SpeechStats[] = [];
  const sources: Source[] = [];
  let fetched = 0;
  let refreshed = 0;

  const members = ctx.memberships.filter(
    (m) => m.chamberId === CHAMBER_IDS.shugiin && m.to === null,
  );
  for (const membership of members) {
    const person = personById.get(membership.personId);
    if (!person) continue;
    const prev = prevStats.get(person.id);
    const prevSource = prevSources.get(speechSourceId(person.id));
    const reusable = prev && prevSource && prev.period.from === membership.from;
    if (reusable && !ctx.all && !profileDue(person.id, ctx.today)) {
      speechStats.push(prev);
      sources.push(prevSource);
      continue;
    }
    const kana = person.nameKana.value;
    if (!kana) {
      problems.push(`${person.name.value}（${person.id}）：ふりがながないので発言を検索できない`);
      continue;
    }
    // 1ページ目から、次がなくなるまで取得する
    const records: SpeechRecord[] = [];
    let first: Awaited<ReturnType<typeof obtain>> | null = null;
    let firstUrl = "";
    let start = 1;
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) {
        problems.push(
          `${person.name.value}（${person.id}）：発言が ${MAX_PAGES * NDL.maximumRecords} 件を超える（上限を確かめる）`,
        );
        break;
      }
      const url = speechQueryUrl({
        speakerKana: kana,
        from: membership.from,
        until: ctx.today,
        startRecord: start,
      });
      const o = await obtain(fetcher, repoRoot, url);
      if (!o.reused) fetched++;
      const p = parseSpeechPage(JSON.parse(new TextDecoder().decode(o.body)), url);
      if (!first) {
        first = o;
        firstUrl = url;
      }
      records.push(...p.records);
      if (p.nextRecordPosition === null || p.records.length === 0) break;
      start = p.nextRecordPosition;
    }
    if (!first) continue;
    refreshed++;
    const built = buildSpeechStats({
      person,
      membership,
      records,
      firstPage: { url: firstUrl, raw: first.snapshot, retrievedOn: first.retrievedOn },
      until: ctx.today,
    });
    if (built.nameMismatches > 0)
      nameMismatches.push(
        `${person.name.value}（${person.id}）：読みが同じで氏名が違う発言 ${built.nameMismatches}件`,
      );
    if (prev && prevSource && same(prev, built.stats)) {
      speechStats.push(prev);
      sources.push(prevSource);
    } else {
      speechStats.push(built.stats);
      sources.push(built.source);
    }
  }
  return { speechStats, sources, problems, fetched, refreshed, nameMismatches };
}
