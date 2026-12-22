/**
 * 衆議院のウェブサイトの委員名簿から、委員会と委員会の役職を作る（取得・読み込み・突き合わせ）。
 * 毎回取得するのは、委員名簿の一覧と委員会ごとの名簿（約30件）。間隔は fetcher の設定（3秒以上）で守る。
 */
import type { Membership, Person, Role } from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import { sourceIdsOf } from "../normalize/former-members.ts";
import { CHAMBER_IDS } from "../normalize/kokkai-districts.ts";
import { buildShugiinCommittees, type ShugiinCommittees } from "../normalize/shugiin-committees.ts";
import type { Fetched } from "../normalize/shugiin-members.ts";
import {
  COMMITTEE_LIST_URL,
  type CommitteeRoster,
  parseCommitteeList,
  parseCommitteeRoster,
  ShugiinUnavailableError,
  shugiinPage,
} from "../sources/shugiin.ts";
import {
  errorText,
  type Kept,
  type PreviousData,
  previousCommittees,
  reasonText,
} from "./keep-previous.ts";
import { checkShugiinInterval } from "./shugiin-members.ts";

/**
 * 委員会の名前 → 読みがな（URL 用の名前のもと。外務省ヘボン式に直す。長音は書かない）。
 * 新しい委員会ができたら、ここに足すまで委員会は前回のデータのままになる（URL を恒久的に保つため、自動では決めない）。
 * 長い名前の特別委員会は、主な語だけにする
 */
export const SHUGIIN_COMMITTEE_READINGS: Record<string, string> = {
  内閣委員会: "ないかく",
  総務委員会: "そうむ",
  法務委員会: "ほうむ",
  外務委員会: "がいむ",
  財務金融委員会: "ざいむ きんゆう",
  文部科学委員会: "もんぶ かがく",
  厚生労働委員会: "こうせい ろうどう",
  農林水産委員会: "のうりん すいさん",
  経済産業委員会: "けいざい さんぎょう",
  国土交通委員会: "こくど こうつう",
  環境委員会: "かんきょう",
  安全保障委員会: "あんぜん ほしょう",
  国家基本政策委員会: "こっか きほん せいさく",
  予算委員会: "よさん",
  決算行政監視委員会: "けっさん ぎょうせい かんし",
  議院運営委員会: "ぎいん うんえい",
  懲罰委員会: "ちょうばつ",
  災害対策特別委員会: "さいがい たいさく",
  政治改革に関する特別委員会: "せいじ かいかく",
  沖縄及び北方問題に関する特別委員会: "おきなわ ほっぽう",
  北朝鮮による拉致問題等に関する特別委員会: "らち もんだい",
  消費者問題に関する特別委員会: "しょうひしゃ もんだい",
  東日本大震災復興及び原子力問題調査特別委員会: "ふっこう げんしりょく",
  "地域活性化・こども政策・デジタル社会形成に関する特別委員会": "ちいき こども でじたる",
  憲法審査会: "けんぽう しんさかい",
  情報監視審査会: "じょうほう かんし しんさかい",
  政治倫理審査会: "せいじ りんり しんさかい",
};

interface ShugiinCommitteesContext {
  people: Person[];
  memberships: Membership[];
  prevRoles: Role[];
  /**
   * 総選挙のあとの議員に切り替えた晩（決定事項47）。解散したときの委員会の役職は引き継がない。名簿を取り込めなければ、
   * 委員会だけを前回のまま残し、役職は載せずに待つ
   */
  newTerm?: boolean;
}

/**
 * 衆議院の委員会と委員会の役職を取り込む。議員が前回のままの晩（membersKept）は、名簿の人と議員が合わなくなるので
 * 取得せず、前回のデータのまま進む。ページが見られない・失敗した・確かめに通らないときも同じ（決定事項47）
 */
export async function buildShugiinCommitteesOrKeepPrevious(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: ShugiinCommitteesContext,
  previous: PreviousData | null,
  membersKept: boolean,
): Promise<ShugiinCommittees & { fetched: number; kept: Kept | null }> {
  checkShugiinInterval(fetcher);
  const keep = (kept: Kept | null) => {
    const p = previousCommittees(
      previous ?? { committees: [], roles: [], sources: [] },
      ctx.newTerm ? [] : ctx.memberships,
      CHAMBER_IDS.shugiin,
      "src-shugiin-iin-",
    );
    // 役職を載せないときは、役職だけが使っていた名簿の出典も外す
    const used = sourceIdsOf(p.committees);
    return {
      ...p,
      sources: ctx.newTerm ? p.sources.filter((s) => used.has(s.id)) : p.sources,
      notes: [],
      problems: [],
      fetched: 0,
      kept,
    };
  };
  // 理由は、議員の手順で知らせてある
  if (previous && membersKept) return keep(null);
  let details: string[];
  let expected = false;
  try {
    const built = await buildShugiinCommitteesFromSite(fetcher, repoRoot, ctx);
    if (!previous || built.problems.length === 0) return { ...built, kept: null };
    details = built.problems;
  } catch (e) {
    if (!previous) throw e;
    details = [errorText(e)];
    expected = e instanceof ShugiinUnavailableError && e.wholeSection;
  }
  return keep({
    message: `${expected ? "衆議院のサイトが、委員名簿をいまは見せていない" : "衆議院の委員会を取り込めなかった"}ので、${ctx.newTerm ? "衆議院の委員会は前回のデータのままにし、総選挙のあとの委員会の役職は、名簿を取り込めるまで載せない" : "衆議院の委員会と委員会の役職は前回のデータのままにした"}：${reasonText(details)}`,
    expected,
    details,
  });
}

export async function buildShugiinCommitteesFromSite(
  fetcher: PoliteFetcher,
  repoRoot: string,
  ctx: ShugiinCommitteesContext,
): Promise<ShugiinCommittees & { fetched: number }> {
  checkShugiinInterval(fetcher);
  let fetched = 0;
  const get = async (url: string) => {
    const o = await obtain(fetcher, repoRoot, url);
    if (!o.reused) fetched++;
    return o;
  };

  const lo = await get(COMMITTEE_LIST_URL);
  const listed = parseCommitteeList(shugiinPage(lo.body, COMMITTEE_LIST_URL), COMMITTEE_LIST_URL);
  const rosters = new Map<string, Fetched<CommitteeRoster>>();
  for (const c of listed) {
    const o = await get(c.url);
    rosters.set(c.url, {
      url: c.url,
      parsed: parseCommitteeRoster(shugiinPage(o.body, c.url), c.url),
      raw: o.snapshot,
      retrievedOn: o.retrievedOn,
    });
  }
  const built = buildShugiinCommittees({
    list: {
      url: COMMITTEE_LIST_URL,
      parsed: listed,
      raw: lo.snapshot,
      retrievedOn: lo.retrievedOn,
    },
    rosters,
    people: ctx.people,
    memberships: ctx.memberships,
    prevRoles: ctx.newTerm ? [] : ctx.prevRoles,
    readings: SHUGIIN_COMMITTEE_READINGS,
  });
  return { ...built, fetched };
}
