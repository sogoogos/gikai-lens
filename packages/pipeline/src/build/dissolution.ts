/**
 * 衆議院の解散（docs/plan.md の決定事項47）。
 *
 * 衆議院の「国会会期一覧」を毎晩1ページだけ取得し、いちばん新しい解散の日が、データにあるいちばん新しい総選挙の日より
 * 後なら、解散している（総選挙のあとに議員を切り替えるまで）とする。解散の日は、院の記録（Chamber.dissolution）に書く。
 * 解散しているあいだは、衆議院のサイトが議員一覧などを見せないのは起こると分かっていることとして、失敗にしない。
 */
import { createHash } from "node:crypto";
import type { Chamber, Election, Source } from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { CHAMBER_IDS } from "../normalize/kokkai-districts.ts";
import {
  type Dissolution,
  parseDissolutions,
  SESSIONS_URL,
  SHUGIIN_SITE,
  shugiinPage,
} from "../sources/shugiin.ts";
import { daysBetween, jstDate } from "../util/date.ts";
import { errorText, type Kept } from "./keep-previous.ts";
import { checkShugiinInterval } from "./shugiin-members.ts";

export const SESSIONS_SOURCE_ID = "src-shugiin-kaiki";

/**
 * 解散の日から、これを超えても解散したままなら失敗として知らせる。日本国憲法第54条により、解散の日から40日以内に
 * 総選挙、その日から30日以内に国会の召集なので、そのころには議員一覧が戻り、議員を切り替えているはず
 */
export const MAX_DISSOLVED_DAYS = 70;

export type ChamberDissolution = NonNullable<Chamber["dissolution"]>;

export interface DissolutionBuild {
  /** 衆議院が解散していなければ null */
  dissolution: ChamberDissolution | null;
  /** dissolution が使う出典（解散していなければ空） */
  sources: Source[];
  fetched: number;
  /** 国会会期一覧を読めず、前回の記録のまま進んだ */
  kept: Kept | null;
}

/** データにある、いちばん新しい衆議院の総選挙の日。なければ null */
export function lastGeneralElection(elections: readonly Election[]): string | null {
  return (
    elections
      .filter((e) => e.chamberId === CHAMBER_IDS.shugiin && e.kind === "general")
      .map((e) => e.date)
      .sort()
      .at(-1) ?? null
  );
}

/**
 * 解散しているか：いちばん新しい解散が、いちばん新しい総選挙より後。総選挙のデータがなければ決めない（null）。
 * 総選挙の結果は、議員を切り替える晩に一緒に載せるので（withoutNewElections）、選挙が済んでも切り替えるまでは解散中のまま
 */
export function currentDissolution(
  dissolutions: readonly Dissolution[],
  lastElection: string | null,
): Dissolution | null {
  const latest = [...dissolutions].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (!latest || lastElection === null || latest.date <= lastElection) return null;
  return latest;
}

const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

export async function buildDissolutionFromSite(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: { elections: readonly Election[]; today?: string },
): Promise<Omit<DissolutionBuild, "kept">> {
  checkShugiinInterval(fetcher);
  const o = await obtain(fetcher, repoRoot, SESSIONS_URL, ctx.today ?? jstDate());
  const fetched = o.reused ? 0 : 1;
  const d = currentDissolution(
    parseDissolutions(shugiinPage(o.body, SESSIONS_URL)),
    lastGeneralElection(ctx.elections),
  );
  if (!d) return { dissolution: null, sources: [], fetched };
  return {
    dissolution: {
      sourceId: SESSIONS_SOURCE_ID,
      locator: `第${d.session}回国会の会期終了日の欄`,
      date: d.date,
    },
    sources: [
      {
        id: SESSIONS_SOURCE_ID,
        url: SESSIONS_URL,
        title: "国会会期一覧",
        publisher: SHUGIIN_SITE.publisher,
        retrievedAt: o.retrievedOn,
        // 使った部分は、解散した会期と日だけ（ほかの会期が増えても、中身が変わったとしない）
        raw: { ...o.snapshot, contentSha256: digest(d) },
        licenseId: SHUGIIN_SITE.licenseId,
      },
    ],
    fetched,
  };
}

/**
 * 国会会期一覧を読めなかった晩は、前回の記録のまま進む（夜間の取り込みは最後に失敗にする）。
 * 前回のあとに総選挙の結果を載せていれば（議員を切り替えたあと）、解散は終わっている
 */
export async function buildDissolutionOrKeepPrevious(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: { elections: readonly Election[]; today?: string },
  previous: { chambers: readonly Chamber[]; sources: readonly Source[] } | null,
): Promise<DissolutionBuild> {
  try {
    return { ...(await buildDissolutionFromSite(fetcher, repoRoot, ctx)), kept: null };
  } catch (e) {
    if (!previous) throw e;
    const before = previous.chambers.find((c) => c.id === CHAMBER_IDS.shugiin)?.dissolution ?? null;
    const last = lastGeneralElection(ctx.elections);
    const dissolution = before && last !== null && before.date > last ? before : null;
    const detail = errorText(e);
    const message = `衆議院の国会会期一覧を読めなかったので、衆議院の解散の記録は前回のまま（${
      dissolution ? `${dissolution.date}に解散` : "解散していない"
    }）にした：${detail}`;
    return {
      dissolution,
      sources: dissolution ? previous.sources.filter((s) => s.id === dissolution.sourceId) : [],
      fetched: 0,
      kept: { message, expected: false, details: [detail] },
    };
  }
}

/** 解散の日から MAX_DISSOLVED_DAYS 日を超えたか */
export const overdue = (dissolution: ChamberDissolution, today: string): boolean =>
  daysBetween(dissolution.date, today) > MAX_DISSOLVED_DAYS;

/**
 * 衆議院のサイトが「ご覧いただくことができません」と案内していたので前回のまま進んだ部分を、起こると分かっていること
 * （失敗にしない）とするのは、解散していて、解散の日から MAX_DISSOLVED_DAYS 日以内のときだけ。
 * 国会会期一覧に解散が載っていないのに見られないのは、解散では説明が付かない（解散の当日の晩に、国会会期一覧の更新が
 * 遅れていることはある）
 */
export function explainUnavailable(
  kept: Kept | null,
  dissolution: ChamberDissolution | null,
  today: string,
): Kept | null {
  if (!kept?.expected) return kept;
  if (dissolution && !overdue(dissolution, today))
    return { ...kept, message: `衆議院は ${dissolution.date} に解散している。${kept.message}` };
  return {
    ...kept,
    expected: false,
    message: `${kept.message}（${
      dissolution
        ? `解散の日（${dissolution.date}）から${MAX_DISSOLVED_DAYS}日を超えている`
        : "国会会期一覧に、いちばん新しい総選挙より後の解散が載っていない。解散の当日なら、国会会期一覧が直るまで続くことがある"
    }ので、失敗として知らせる）`,
  };
}

/** 解散してから MAX_DISSOLVED_DAYS 日を超えても、総選挙のあとの議員の切り替えをしていないときの知らせ。なければ null */
export function overdueMessage(
  dissolution: ChamberDissolution | null,
  today: string,
): string | null {
  if (!dissolution || !overdue(dissolution, today)) return null;
  return `衆議院が ${dissolution.date} に解散してから${MAX_DISSOLVED_DAYS}日を超えたが、総選挙のあとの議員の切り替えをしていない（docs/data-pipeline.md の「うまくいかない晩と、衆議院の解散」）`;
}
