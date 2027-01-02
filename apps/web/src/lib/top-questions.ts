/**
 * トップページの「問いから見る」（#128。決定事項59）。
 * 答えの数は、行き先のページと同じ計算の結果を受け取って並べるだけで、ここでは数えない。
 * 会派・議員の名前が出る問いと、「多い」「少ない」などの評価に聞こえる言葉は使わない
 */

export interface Answer {
  /** 院の名前。院によらない問いは空 */
  chamber: string;
  text: string;
  /** 行き先。数を出せない院の答え（「準備中」など）は null */
  href: string | null;
}
export interface Question {
  text: string;
  answers: Answer[];
}

/** 院ごとの、行き先のページと同じ数 */
export interface ChamberAnswers {
  name: string;
  /** レンズの slug → 該当する人数。数を短く出せない院は、そのわけ（「準備中」「解散中」「データなし」） */
  lens: Record<LensSlug, { count: number; href: string } | string>;
  /** いちばん新しい選挙の投票率（「56.26%」）。まだなければ null */
  turnout: { text: string; href: string } | null;
  /** 党派別の当選者数のある選挙の回数 */
  elections: { count: number; href: string };
}

export const QUESTION_LENSES = ["first-term", "women", "age-70-plus"] as const;
export type LensSlug = (typeof QUESTION_LENSES)[number];

const LENS_TEXT: Record<LensSlug, string> = {
  "first-term": "当選1回の議員は、何人いる？",
  women: "女性の議員は、何人いる？",
  "age-70-plus": "70歳以上の議員は、何人いる？",
};

/** 行き先のある答えが1つもない問いは出さない */
export function topQuestions(
  chambers: readonly ChamberAnswers[],
  areaHref: string,
  /** 国会議員と人口のページ（決定事項61）。人口のデータがまだなければ null */
  populationHref: string | null = null,
  /** 同い年の国会議員のページ（決定事項91）。議員の生まれた年がそろっていなければ null */
  sameAgeHref: string | null = null,
): Question[] {
  const each = (pick: (c: ChamberAnswers) => Omit<Answer, "chamber"> | null) =>
    chambers.flatMap((c) => {
      const a = pick(c);
      return a ? [{ chamber: c.name, ...a }] : [];
    });
  return [
    ...QUESTION_LENSES.map((slug) => ({
      text: LENS_TEXT[slug],
      answers: each((c) => {
        const l = c.lens[slug];
        return typeof l === "string"
          ? { text: l, href: null }
          : { text: `${l.count}人`, href: l.href };
      }),
    })),
    {
      text: "自分と同い年の議員は、何人いる？",
      answers: [{ chamber: "", text: "生まれ年を選ぶ", href: sameAgeHref }],
    },
    {
      text: "議員の年代と女性の割合を、人口と並べると？",
      answers: [{ chamber: "", text: "並べて見る", href: populationHref }],
    },
    { text: "前回の選挙の投票率は、何%だった？", answers: each((c) => c.turnout) },
    {
      text: "党派ごとの当選者数は、どう変わってきた？",
      answers: each((c) =>
        c.elections.count > 1 ? { text: `${c.elections.count}回分`, href: c.elections.href } : null,
      ),
    },
    {
      text: "わたしの地域の代表は、だれ？",
      answers: [{ chamber: "", text: "郵便番号から調べる", href: areaHref }],
    },
  ].filter((q) => q.answers.some((a) => a.href !== null));
}
