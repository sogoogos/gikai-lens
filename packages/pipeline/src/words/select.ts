/**
 * 国会会議録に出た言葉を、規則で選ぶ（決定事項78）。運営者が言葉を選ぶと主張になりうるので、数だけで決める。
 *
 * - 月：ほかの月の RATIO 倍以上の割合で出た言葉を、偏りの大きい順（対数尤度比）に MONTH_WORDS 語
 * - 年：月ごとに選んだ言葉（上から MONTH_POOL 語ずつ）のうち、1年の発言の数が多い YEAR_WORDS 語
 * - 外すもの：人名（議員・参考人など）、党名、役所の名前、国会の用語、日付や数、手で外した言葉
 */
import type { WordField } from "@gikai-lens/schema";

export const RATIO = 2;
export const MONTH_WORDS = 54;
const MONTH_POOL = 36;
export const YEAR_WORDS = 100;
/** 1年の月（会議録のない月も入れる） */
export const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
/** 月の図を作る、発言の数の下限 */
export const MIN_SPEECHES = 1000;

/** 発言1件の、会議と、出てきた言葉（重ねて数えない） */
export interface SpeechWords {
  /** 会議録の ID */
  i: string;
  /** 会議の名前 */
  m: string;
  st: "member" | "government" | "presiding" | "header";
  /** 漢字・カタカナ・英字の続き */
  runs: string[];
  /** 文の区切り（送りがなの付いた言葉を見分けるため） */
  seg: string[];
}

export interface MonthCounts {
  speeches: number;
  meetings: number;
  words: Map<string, { speeches: number; meetings: Set<string>; fields: Map<WordField, number> }>;
  fields: Map<WordField, number>;
  /** 送りがなの付く言葉の、漢字の部分（「受け止め」の「受」など） */
  stems: Set<string>;
}

/** 上から順に、会議の名前に当てはまる最初の分野にする。どれにも当てはまらなければ「地方・行政・国会」 */
const FIELD_RULES: [WordField, RegExp][] = [
  // 参議院の「沖縄・北方問題及び地方に関する特別委員会」は地方の議題も扱うので、外交には入れない
  ["foreign", /外務|外交|安全保障|沖縄及び|拉致/],
  ["economy", /経済産業|財務|財政|エネルギー|資源/],
  ["living", /文部|文教|厚生|法務|環境|内閣|消費|こども|政治改革|憲法/],
  ["land", /国土|災害|震災|農林/],
];
export const fieldOf = (meeting: string): WordField =>
  FIELD_RULES.find(([, re]) => re.test(meeting))?.[0] ?? "governance";

const bump = <K>(m: Map<K, number>, k: K) => m.set(k, (m.get(k) ?? 0) + 1);

export function countMonth(speeches: readonly SpeechWords[]): MonthCounts {
  const out: MonthCounts = {
    speeches: 0,
    meetings: 0,
    words: new Map(),
    fields: new Map(),
    stems: new Set(),
  };
  const meetings = new Set<string>();
  for (const s of speeches) {
    if (s.st !== "member" && s.st !== "government") continue;
    out.speeches++;
    meetings.add(s.i);
    const field = fieldOf(s.m);
    bump(out.fields, field);
    for (const w of new Set(s.runs)) {
      let e = out.words.get(w);
      if (!e) {
        e = { speeches: 0, meetings: new Set(), fields: new Map() };
        out.words.set(w, e);
      }
      e.speeches++;
      e.meetings.add(s.i);
      bump(e.fields, field);
    }
    for (const t of s.seg) {
      const stem = /^([一-龠々ァ-ヴー]{2,})[ぁ-ん]+$/.exec(t)?.[1];
      if (stem) out.stems.add(stem);
    }
  }
  out.meetings = meetings.size;
  return out;
}

export interface Exclusions {
  /** 会議録の発言者と議員の氏名（空白なし） */
  names: ReadonlySet<string>;
  /** 議員の姓 */
  surnames: ReadonlySet<string>;
  parties: ReadonlySet<string>;
  /** 手で外した言葉 */
  words: ReadonlySet<string>;
}

const TITLE =
  /^(総理|大臣|議員|委員|委員長|副大臣|政務官|君|氏|先生|参考人|局長|さん|元総理|首相|公述人|会長|教授|理事|知事|社長|総裁|幹事長|政権|内閣|.{0,8}(大臣|総理|長官|局長|議員|参考人|公述人|政権|内閣))$/;
const ORGAN = /(省|庁|内閣府|内閣官房|委員会|審議会|事務局|本部|当局)$/;
const NUMBER =
  /[〇一二三四五六七八九十百千万億兆]+(年|月|日|条|項|号|円|人|件|割|回|点|歳|つ|度|名|社|党|パーセント|ポイント)|会派|年度|^[〇一二三四五六七八九十百千万億兆]+$/;
const PREFIX = /^[御各本当同両全諸現前昨今来約第数毎]/;
const SUFFIX =
  /(的|大臣|総理|長官|局長|議員|委員|室長|課長|部長|審議官|等|側|他|中|後|前|以上|以下|以外|以降|以内|同士|自身|自体|自ら|側面|事件|参考人|公述人|氏|大統領|首相|書記|主席|法案|法律案|設置法|条約)$/;
const LAW = /(憲法|民法|刑法|国際法)$/;

/** 言葉を外すかどうかを決める関数を作る */
export function excluder(ex: Exclusions, stems: ReadonlySet<string>): (w: string) => boolean {
  // 参考人など、議員でない人の姓（氏名のはじめの2字と、長い氏名なら3字）
  const heads = new Set<string>();
  for (const n of ex.names) {
    if (n.length < 3 || n.length > 6) continue;
    heads.add(n.slice(0, 2));
    if (n.length >= 5) heads.add(n.slice(0, 3));
  }
  const isPerson = (w: string) => {
    if (ex.names.has(w) || ex.surnames.has(w) || (w.length <= 3 && heads.has(w))) return true;
    for (let i = 2; i <= Math.min(4, w.length - 1); i++)
      if (ex.surnames.has(w.slice(0, i)) && TITLE.test(w.slice(i))) return true;
    return false;
  };
  return (w) =>
    w.length < 2 ||
    ex.words.has(w) ||
    ex.parties.has(w) ||
    stems.has(w) ||
    ORGAN.test(w) ||
    NUMBER.test(w) ||
    (w.length <= 3 && PREFIX.test(w)) ||
    SUFFIX.test(w) ||
    (w.endsWith("法") && !LAW.test(w)) ||
    isPerson(w);
}

interface Candidate {
  word: string;
  score: number;
  speeches: number;
}

/** 似た言葉（3字以上の片方がもう片方を含む、はじめや終わりの4字が同じ）を重ねて選ばない。2字の言葉は、含み合う言葉を2つまで一緒に選ぶ（「証拠」「開示」「証拠開示」） */
function pickDistinct(rows: readonly Candidate[], max: number): Candidate[] {
  const out: Candidate[] = [];
  for (const r of rows) {
    const related = out.filter((o) => o.word.includes(r.word) || r.word.includes(o.word));
    if (related.length > 2) continue;
    if (related.some((o) => Math.min(o.word.length, r.word.length) >= 3)) continue;
    if (
      r.word.length >= 4 &&
      out.some(
        (o) =>
          o.word.length >= 4 &&
          (o.word.slice(0, 4) === r.word.slice(0, 4) || o.word.slice(-4) === r.word.slice(-4)),
      )
    )
      continue;
    out.push(r);
    if (out.length >= max) break;
  }
  return out;
}

const byScore = (a: Candidate, b: Candidate) =>
  b.score - a.score || (a.word < b.word ? 1 : a.word > b.word ? -1 : 0);

export interface Picked {
  word: string;
  speeches: number;
  meetings: number;
  field: WordField;
}

export interface Selection {
  whole: { speeches: number; meetings: number; words: Picked[] };
  months: { month: string; speeches: number; meetings: number; words: Picked[] }[];
}

export function selectWords(counts: ReadonlyMap<string, MonthCounts>, ex: Exclusions): Selection {
  const all = [...counts.values()];
  const total = all.reduce((n, c) => n + c.speeches, 0);
  const stems = new Set(all.flatMap((c) => [...c.stems]));
  const drop = excluder(ex, stems);
  const whole = new Map<string, number>();
  for (const c of all) for (const [w, e] of c.words) whole.set(w, (whole.get(w) ?? 0) + e.speeches);

  /** その言葉が、いちばん多い割合で出た分野 */
  const fieldFor = (word: string, within: readonly MonthCounts[]): WordField => {
    const hits = new Map<WordField, number>();
    const sizes = new Map<WordField, number>();
    for (const c of within) {
      for (const [f, n] of c.words.get(word)?.fields ?? []) hits.set(f, (hits.get(f) ?? 0) + n);
      for (const [f, n] of c.fields) sizes.set(f, (sizes.get(f) ?? 0) + n);
    }
    const [best] = [...hits].sort(
      ([a, x], [b, y]) => y / (sizes.get(b) ?? 1) - x / (sizes.get(a) ?? 1) || (a < b ? -1 : 1),
    );
    if (!best) throw new Error(`${word}：出た会議がない`);
    return best[0];
  };
  const picked = (rows: readonly Candidate[], within: readonly MonthCounts[]): Picked[] =>
    rows
      .map((r) => ({
        word: r.word,
        speeches: r.speeches,
        meetings: within.reduce((n, c) => n + (c.words.get(r.word)?.meetings.size ?? 0), 0),
        field: fieldFor(r.word, within),
      }))
      .sort((a, b) => b.speeches - a.speeches || (a.word < b.word ? -1 : 1));

  const pool = new Set<string>();
  const months: Selection["months"] = [];
  for (const [month, c] of [...counts].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const rest = total - c.speeches;
    // ほかの月と比べて選ぶので、ほかの月の発言が少なすぎても選ばない
    if (c.speeches < MIN_SPEECHES || rest < MIN_SPEECHES) continue;
    const rows: Candidate[] = [];
    for (const [word, e] of c.words) {
      const n = e.speeches;
      if (n < Math.max(8, c.speeches * 0.0015)) continue;
      if (e.meetings.size < 2 || e.meetings.size > c.meetings / 2) continue;
      const others = (whole.get(word) ?? 0) - n;
      if (n / c.speeches < RATIO * ((others + 0.5) / rest)) continue;
      if (drop(word)) continue;
      const expected = (n + others) / total;
      const part = (k: number, size: number) => (k ? k * Math.log(k / (size * expected)) : 0);
      rows.push({ word, speeches: n, score: 2 * (part(n, c.speeches) + part(others, rest)) });
    }
    const chosen = pickDistinct(rows.sort(byScore).slice(0, 200), MONTH_WORDS);
    for (const r of chosen.slice(0, MONTH_POOL)) pool.add(r.word);
    months.push({
      month,
      speeches: c.speeches,
      meetings: c.meetings,
      words: picked(chosen, [c]),
    });
  }
  const yearly = [...pool]
    .map((word) => ({ word, speeches: whole.get(word) ?? 0, score: whole.get(word) ?? 0 }))
    .sort(byScore);
  return {
    whole: {
      speeches: total,
      meetings: all.reduce((n, c) => n + c.meetings, 0),
      words: picked(pickDistinct(yearly, YEAR_WORDS), all),
    },
    months,
  };
}
