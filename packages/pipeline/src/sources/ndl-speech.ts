/**
 * 国会会議録検索システムの検索用 API（国立国会図書館。利用条件は PDL1.0 に準拠）の発言単位出力。
 * https://kokkai.ndl.go.jp/api.html
 *
 * - 多重リクエストをせず、取得し終えてから数秒あけて次を送る（fetcher の設定で 5 秒）
 * - 発言者は「ひらがな可・部分一致」。半角空白は OR になるので、読みは空白を除いて渡す
 * - 1回に最大100件、会議の日付の新しい順
 * - 発言の本文は保存しない（著作権は発言者にある）。立場の判定のために冒頭の「○岩田委員長」の書き方だけを見る。
 *   応答の原本も data/raw/ に残さない（取得したらその場で読み、件数と冒頭の書き方だけを使う）
 */

const ORIGIN = "https://kokkai.ndl.go.jp";

export const NDL = {
  host: "kokkai.ndl.go.jp",
  publisher: "国立国会図書館",
  licenseId: "pdl-1.0",
  /** 取得し終えてから次を送るまでの間隔（「数秒程度空けて」） */
  minIntervalMs: 5000,
  maximumRecords: 100,
} as const;

/** 国会会議録検索システムのトップ（出典のリンク。検索結果のページの決まった URL はないため） */
export const NDL_TOP_URL = `${ORIGIN}/`;

/** 発言者（読みのひらがな、または氏名）と期間で、発言を新しい順に取得する URL */
export function speechQueryUrl(q: {
  speaker: string;
  from: string;
  until: string;
  startRecord?: number;
  maximumRecords?: number;
  /** 発言者の肩書き（部分一致。半角空白は OR） */
  position?: string;
}): string {
  const u = new URL(`${ORIGIN}/api/speech`);
  // 半角空白は OR になるので除く
  u.searchParams.set("speaker", q.speaker.replace(/[\s　]/g, ""));
  if (q.position) u.searchParams.set("speakerPosition", q.position);
  u.searchParams.set("from", q.from);
  u.searchParams.set("until", q.until);
  u.searchParams.set("maximumRecords", String(q.maximumRecords ?? NDL.maximumRecords));
  u.searchParams.set("recordPacking", "json");
  if (q.startRecord && q.startRecord > 1) u.searchParams.set("startRecord", String(q.startRecord));
  return u.toString();
}

/** 発言1件（本文は持たない） */
export interface SpeechRecord {
  speechID: string;
  issueID: string;
  nameOfHouse: string;
  nameOfMeeting: string;
  date: string;
  speechOrder: number;
  speaker: string;
  speakerYomi: string | null;
  speakerPosition: string | null;
  /** 冒頭の「○岩田委員長」の「岩田委員長」（立場の判定だけに使う） */
  label: string;
  speechURL: string;
}

export interface SpeechPage {
  numberOfRecords: number;
  nextRecordPosition: number | null;
  records: SpeechRecord[];
}

const str = (x: unknown) => (typeof x === "string" ? x : null);

/** 発言1件の項目が欠けているとき（その検索結果だけの事情で、API 全体の障害ではない） */
export class SpeechRecordError extends Error {}

export function parseSpeechPage(json: unknown, url: string): SpeechPage {
  const j = json as Record<string, unknown>;
  if (typeof j.numberOfRecords !== "number")
    throw new Error(
      `国会会議録の API の応答を読めません（${String(j.message ?? "numberOfRecords がない")}）: ${url}`,
    );
  const raw = Array.isArray(j.speechRecord) ? (j.speechRecord as Record<string, unknown>[]) : [];
  const records = raw.map((r): SpeechRecord => {
    const speech = str(r.speech) ?? "";
    const label = /^○([^\s　]+)/.exec(speech)?.[1] ?? "";
    const speechURL = str(r.speechURL);
    const date = str(r.date);
    const speechID = str(r.speechID);
    const nameOfHouse = str(r.nameOfHouse);
    const nameOfMeeting = str(r.nameOfMeeting);
    const issueID = str(r.issueID);
    // 画面に出す項目（院・会議名・リンク）と、重複を除く・会議ごとにまとめるための ID が欠けていたら止める
    if (
      !speechURL ||
      !date ||
      !speechID ||
      !issueID ||
      !nameOfHouse ||
      !nameOfMeeting ||
      typeof r.speechOrder !== "number"
    )
      throw new SpeechRecordError(
        `国会会議録の API の発言を読めません（${String(r.speechID)}）: ${url}`,
      );
    return {
      speechID,
      issueID,
      nameOfHouse,
      nameOfMeeting,
      date,
      speechOrder: r.speechOrder,
      speaker: str(r.speaker) ?? "",
      speakerYomi: str(r.speakerYomi),
      speakerPosition: str(r.speakerPosition),
      label,
      speechURL,
    };
  });
  const next = j.nextRecordPosition;
  return {
    numberOfRecords: j.numberOfRecords,
    nextRecordPosition: typeof next === "number" ? next : null,
    records,
  };
}

/** 発言の立場（docs/plan.md の決定事項24） */
export type Stance = "member" | "government" | "presiding";

/**
 * 議事進行の役（冒頭の書き方の役の部分）。委員長・議長・会長・主査・座長（とその代理）。
 * 座長は、委員会が地方で開く公聴会などで議事を進める役。
 * 「理事（…君）」は、委員長の代わりに理事が議事を進めるときの書き方（委員として質問する理事は「○氏名君」「○氏名委員」）
 */
const PRESIDING = /(委員長|議長|会長|主査|座長)(代理)?(（|$)|^理事（/;
/** 政府の立場（肩書の欄か冒頭の書き方） */
const GOVERNMENT = /(国務大臣|内閣総理大臣|副大臣|大臣政務官|政務官|大臣|長官|補佐官)(（|$)/;

/**
 * 発言の立場を決める。委員長などの議事進行は肩書の欄が空で、冒頭の書き方（「○岩田委員長」「○議長（…君）」）でしか分からない。
 * 大臣などの答弁は肩書の欄（「経済産業大臣…」）か冒頭の書き方（「○赤澤国務大臣」）で分かる
 */
export function stanceOf(r: Pick<SpeechRecord, "label" | "speakerPosition">): Stance {
  if (PRESIDING.test(r.label)) return "presiding";
  if (r.speakerPosition || GOVERNMENT.test(r.label)) return "government";
  return "member";
}
