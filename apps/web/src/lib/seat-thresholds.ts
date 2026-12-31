/**
 * 議席の基準（過半数・3分の2）を、院の定数から計算する（#122）。
 * 基準は日本国憲法の条文による。定数から計算した数は目安で、欠員や出席した議員の数によって変わる。
 * 「安定多数」「絶対安定多数」のような、法令にない慣用の言葉は使わない。与党・野党の区別もしない（データにない）。
 *
 * ここはブラウザでも動かす（選んだ会派の合計と基準の差を出す）
 */

/** 日本国憲法（e-Gov 法令検索） */
export const CONSTITUTION_URL = "https://laws.e-gov.go.jp/law/321CONSTITUTION";
/** 条文を e-Gov 法令検索（法令 API）で確かめた日 */
export const CONSTITUTION_CHECKED_ON = "2026-12-12";

/** 「議席の基準」で選んだ会派を入れる、URL の項目の名前 */
export const THRESHOLDS_PARAM = "kaiha";

export interface SeatThreshold {
  id: "majority" | "repass" | "amendment";
  /** 何の基準か */
  label: string;
  /** 条文の要件（条文の言葉のまま） */
  requirement: string;
  /** 定数から計算したときの前提 */
  assumption: string;
  /** 根拠の条文 */
  article: string;
  /** 定数から計算した議席数 */
  seats: number;
}

/** 過半数：半数を超える最小の数 */
export const majorityOf = (n: number) => Math.floor(n / 2) + 1;
/** 3分の2以上：3分の2に達する最小の数 */
export const twoThirdsOf = (n: number) => Math.ceil((2 * n) / 3);

/**
 * 院の議席の基準。衆議院には、参議院が否決した法律案の再可決（憲法第59条第2項）を足す。
 * total は定数
 */
export function seatThresholds(total: number, isShugiin: boolean): SeatThreshold[] {
  return [
    {
      id: "majority",
      label: "本会議の議決",
      // 条文は「この憲法に特別の定のある場合を除いては」。除名・資格争訟・秘密会は出席議員の3分の2以上
      requirement: "出席議員の過半数（憲法に特別の定めがある場合を除く）",
      assumption: "全員が出席したとき",
      article: "日本国憲法第56条第2項",
      seats: majorityOf(total),
    },
    ...(isShugiin
      ? [
          {
            id: "repass" as const,
            label: "法律案の再可決（参議院が衆議院と異なる議決をしたとき）",
            requirement: "出席議員の3分の2以上",
            assumption: "全員が出席したとき",
            article: "日本国憲法第59条第2項",
            seats: twoThirdsOf(total),
          },
        ]
      : []),
    {
      id: "amendment",
      label: "憲法改正の発議",
      requirement: "各議院の総議員の3分の2以上",
      assumption: "総議員を定数とみたとき",
      article: "日本国憲法第96条第1項",
      seats: twoThirdsOf(total),
    },
  ];
}

/** 選んだ会派の合計と、基準との差の文（色や良し悪しの言葉は使わない） */
export function gapText(sum: number, seats: number): string {
  if (sum === seats) return `必要な${seats}人とちょうど同じ`;
  return sum < seats
    ? `必要な${seats}人まで、あと${seats - sum}人`
    : `必要な${seats}人より${sum - seats}人多い`;
}
