/**
 * 国会会議録の発言から、議員ごとの発言件数（立場ごとの内訳・会議の数・最近発言した会議）を作る（docs/plan.md の決定事項24）。
 *
 * - 発言者の検索は読みの部分一致なので、読みと氏名（空白を除く）が議員と同じ発言だけを数える
 * - 会議録の冒頭（発言番号 0。出席者などの情報）は数えない
 * - 数える期間は、いまの任期の始まり（在職の始まりの日）から、数えた日まで
 */
import { createHash } from "node:crypto";
import type { Membership, Person, RecentMeeting, Source, SpeechStats } from "@gikai-lens/schema";
import { NDL, type SpeechRecord, stanceOf } from "../sources/ndl-speech.ts";
import type { Fetched } from "./shugiin-members.ts";

const noSpace = (s: string) => s.replace(/[\s　]/g, "");
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

export const speechSourceId = (personId: string) => `src-ndl-speech-${personId}`;

export interface MemberSpeeches {
  person: Person;
  membership: Membership;
  /** 取得した発言（全ページ分） */
  records: SpeechRecord[];
  /** 1ページ目の取得（出典の記録に使う） */
  firstPage: Omit<Fetched<unknown>, "parsed">;
  /** 数えた日（期間の終わり） */
  until: string;
}

export interface MemberSpeechStats {
  stats: SpeechStats;
  source: Source;
  /** 読みは同じで氏名が違うため数えなかった発言の件数（表記の揺れの確認用） */
  nameMismatches: number;
}

export function buildSpeechStats(m: MemberSpeeches): MemberSpeechStats {
  const kana = noSpace(m.person.nameKana.value ?? "");
  const name = noSpace(m.person.name.value ?? "");
  let nameMismatches = 0;
  const mine = m.records.filter((r) => {
    if (r.speechOrder === 0 || r.date < m.membership.from || r.date > m.until) return false;
    if (noSpace(r.speakerYomi ?? "") !== kana) return false;
    if (noSpace(r.speaker) !== name) {
      nameMismatches++;
      return false;
    }
    return true;
  });
  const counts = { total: 0, asMember: 0, asGovernment: 0, presiding: 0, meetings: 0 };
  const meetings = new Set<string>();
  const recent: RecentMeeting[] = [];
  // 新しい順に並べ、会議ごとに最初に出てきた発言（その会議でのいちばん後の発言）へリンクする
  const sorted = [...mine].sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.speechOrder - a.speechOrder,
  );
  for (const r of sorted) {
    counts.total++;
    const s = stanceOf(r);
    if (s === "member") counts.asMember++;
    else if (s === "government") counts.asGovernment++;
    else counts.presiding++;
    if (!meetings.has(r.issueID)) {
      meetings.add(r.issueID);
      if (recent.length < 5)
        recent.push({
          date: r.date,
          house: r.nameOfHouse,
          meeting: r.nameOfMeeting,
          url: r.speechURL,
        });
    }
  }
  counts.meetings = meetings.size;

  const id = speechSourceId(m.person.id);
  const value = {
    total: counts.total,
    asMember: counts.asMember,
    asGovernment: counts.asGovernment,
    presiding: counts.presiding,
    meetings: counts.meetings,
  };
  return {
    stats: {
      personId: m.person.id,
      chamberId: m.membership.chamberId,
      period: { from: m.membership.from, to: m.until },
      counts: { value, sourceId: id },
      recent,
    },
    source: {
      id,
      url: m.firstPage.url,
      title: `国会会議録検索システム 検索用API（発言者：${m.person.name.value ?? ""}、${m.membership.from}から）`,
      publisher: NDL.publisher,
      retrievedAt: m.firstPage.retrievedOn,
      raw: {
        ...m.firstPage.raw,
        contentSha256: digest({ value, recent, from: m.membership.from }),
      },
      licenseId: NDL.licenseId,
    },
    nameMismatches,
  };
}
