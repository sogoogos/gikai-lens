/**
 * 国会会議録の発言から、議員ごとの発言件数（立場ごとの内訳・会議の数・最近発言した会議）を作る（docs/plan.md の決定事項24）。
 *
 * - 発言者の検索は読みの部分一致なので、読みと氏名（空白を除く）が議員と同じ発言だけを数える
 * - 読みが同じで氏名が違う発言（同じ読みの別の議員など）は数えず、その件数を注記に書く
 * - 会議録の冒頭（発言番号 0。出席者などの情報）は数えない。同じ発言（speechID）は1回だけ数える
 * - 数える期間は、いまの任期の始まり（在職の始まりの日）から、数えた日まで
 * - 会議録での読みの書き方がふりがなと違う議員は、運営者が会議録で確かめて登録した読み（data/curated/speech-speaker/）と
 *   氏名の表記が同じ発言も数え、そのことを注記と数えた条件に書く
 */
import type { Membership, Person, RecentMeeting, Source, SpeechStats } from "@gikai-lens/schema";
import type { SpeakerAlias } from "../curated/speech-speaker.ts";
import { NDL, NDL_TOP_URL, type SpeechRecord, stanceOf } from "../sources/ndl-speech.ts";
import { CHAMBER_IDS } from "./kokkai-districts.ts";

const noSpace = (s: string) => s.replace(/[\s　]/g, "");

export const speechSourceId = (personId: string) => `src-ndl-speech-${personId}`;

/** 在職の院の名前（注記で「〇〇院のサイトのふりがな」と書くため） */
export const houseOf = (chamberId: string) =>
  chamberId === CHAMBER_IDS.sangiin ? "参議院" : "衆議院";

export interface MemberSpeeches {
  person: Person;
  membership: Membership;
  /** 取得した発言（全ページ分。重複があってもよい） */
  records: SpeechRecord[];
  /** 数えた日（期間の終わり） */
  until: string;
  /** 運営者が登録した、会議録での読みと氏名の表記 */
  alias?: SpeakerAlias;
}

export interface MemberSpeechStats {
  stats: SpeechStats;
  source: Source;
  /** 読みは同じで氏名が違うため数えなかった発言の件数 */
  nameMismatches: number;
  /**
   * 「議員として」に数えた発言のうち、冒頭が「役（…君）」の書き方のものの、役の部分ごとの件数。
   * 議事を進める役の書き方（「委員長（…君）」など）と同じ形なので、見落とした議事進行の役がないかを確かめるのに使う
   * （応答の原本を残さないので、役の名前と件数だけを出す。氏名と本文は出さない）
   */
  roleLabels: Record<string, number>;
}

/** 冒頭が「役（氏名君）」の書き方のときの、役の部分 */
const ROLE_LABEL = /^([^（）]+)（[^（）]+君）$/;
/**
 * 「役（…君）」の書き方でも、議事を進める役ではないと分かっているもの（数えない。毎晩出て、新しい役が埋もれないように）。
 * 他院の議員（法案の提出者などとして答える）・委員以外の議員・発議者・証人
 */
const NOT_PRESIDING_ROLES = new Set([
  "衆議院議員",
  "参議院議員",
  "委員以外の議員",
  "発議者",
  "証人",
]);

/** 件数を確かめられないときの記録（件数は null） */
export function unknownSpeechStats(
  m: Pick<MemberSpeeches, "person" | "membership" | "until" | "alias">,
  note: string,
): MemberSpeechStats {
  const id = speechSourceId(m.person.id);
  return {
    stats: {
      personId: m.person.id,
      chamberId: m.membership.chamberId,
      period: { from: m.membership.from, to: m.until },
      counts: { value: null, sourceId: id, note },
      recent: [],
      checkedOn: m.until,
    },
    source: sourceOf(m.person, m.membership, m.until, m.alias),
    nameMismatches: 0,
    roleLabels: {},
  };
}

function sourceOf(
  person: Person,
  membership: Membership,
  until: string,
  alias?: SpeakerAlias,
): Source {
  // 応答の原本は保存しない（発言の本文を含むため）。出典のリンクは、人が読めるシステムのトップにする
  return {
    id: speechSourceId(person.id),
    url: NDL_TOP_URL,
    title: `国会会議録検索システム（発言者「${person.name.value ?? ""}」${alias ? `・会議録での読み「${alias.yomi}」` : ""}、${membership.from}以降の会議録で検索）`,
    publisher: NDL.publisher,
    retrievedAt: until,
    licenseId: NDL.licenseId,
  };
}

export function buildSpeechStats(m: MemberSpeeches): MemberSpeechStats {
  // 読み → その読みでの氏名の表記（ふりがなと、登録した会議録での読み）
  const expected = new Map([
    [noSpace(m.person.nameKana.value ?? ""), noSpace(m.person.name.value ?? "")],
  ]);
  if (m.alias) expected.set(m.alias.yomi, noSpace(m.alias.name));
  const seen = new Set<string>();
  let nameMismatches = 0;
  const mine: SpeechRecord[] = [];
  for (const r of m.records) {
    if (seen.has(r.speechID)) continue;
    seen.add(r.speechID);
    if (r.speechOrder === 0 || r.date < m.membership.from || r.date > m.until) continue;
    const name = expected.get(noSpace(r.speakerYomi ?? ""));
    if (name === undefined) continue;
    if (noSpace(r.speaker) !== name) {
      nameMismatches++;
      continue;
    }
    mine.push(r);
  }
  const counts = { total: 0, asMember: 0, asGovernment: 0, presiding: 0, meetings: 0 };
  const roleLabels: Record<string, number> = {};
  // 会議ごとの、いちばん初めの発言（発言番号がいちばん小さいもの）
  const firstInMeeting = new Map<string, SpeechRecord>();
  for (const r of mine) {
    counts.total++;
    const s = stanceOf(r);
    if (s === "member") {
      counts.asMember++;
      const role = ROLE_LABEL.exec(r.label)?.[1];
      // 役の部分に議員の氏名が入る書き方（「氏名（…君）」）は数えない（本文の1行に氏名を出さないため。
      // 氏名がない議員はここまで来ないが、来ても数えない）
      const name = noSpace(m.person.name.value ?? "");
      if (role && !NOT_PRESIDING_ROLES.has(role) && name !== "" && !noSpace(role).includes(name))
        roleLabels[role] = (roleLabels[role] ?? 0) + 1;
    } else if (s === "government") counts.asGovernment++;
    else counts.presiding++;
    const f = firstInMeeting.get(r.issueID);
    if (!f || r.speechOrder < f.speechOrder) firstInMeeting.set(r.issueID, r);
  }
  counts.meetings = firstInMeeting.size;
  const recent: RecentMeeting[] = [...firstInMeeting.values()]
    .sort((a, b) =>
      a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.issueID < b.issueID ? 1 : -1,
    )
    .slice(0, 5)
    .map((r) => ({
      date: r.date,
      house: r.nameOfHouse,
      meeting: r.nameOfMeeting,
      url: r.speechURL,
    }));

  const id = speechSourceId(m.person.id);
  // 0件で、読みが同じで氏名の違う発言だけがあるときは、字体の違いなどで本人の発言を除いたのかもしれないので、
  // 0件とは言わずにデータなしにする
  if (counts.total === 0 && nameMismatches > 0)
    return {
      ...unknownSpeechStats(
        m,
        `読みが同じで氏名の表記が違う発言（${nameMismatches}件）があり、本人のものか確かめるまで数えていない`,
      ),
      nameMismatches,
      roleLabels,
    };
  const value = { ...counts };
  // 別の人の発言かどうかは確かめていないので、言い切らない
  const notes = [
    ...(m.alias
      ? [
          `会議録での読みの書き方が${houseOf(m.membership.chamberId)}のサイトのふりがなと違うため、会議録での読み「${m.alias.yomi}」の発言も、運営者が会議録で本人のものと確かめて（${m.alias.checkedAt}）数えている`,
        ]
      : []),
    ...(nameMismatches > 0
      ? [`読みが同じで氏名の表記が違う発言（${nameMismatches}件）は数えていない`]
      : []),
  ];
  const note = notes.length > 0 ? notes.join("。") : undefined;
  return {
    stats: {
      personId: m.person.id,
      chamberId: m.membership.chamberId,
      period: { from: m.membership.from, to: m.until },
      counts: {
        value,
        sourceId: id,
        // 数えた日は入れない（数え直すたびに変わり、件数が同じでもページの更新日が進んでしまう）
        locator: `発言者の読み「${m.person.nameKana.value ?? ""}」${m.alias ? `と会議録での読み「${m.alias.yomi}」` : ""}、${m.membership.from}以降`,
        ...(note ? { note } : {}),
      },
      recent,
      checkedOn: m.until,
    },
    source: sourceOf(m.person, m.membership, m.until, m.alias),
    nameMismatches,
    roleLabels,
  };
}
