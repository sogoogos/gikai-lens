/**
 * 総務省の速報結果のうち、衆議院議員総選挙の候補者ごとの PDF を読む（docs/plan.md の決定事項16）。
 *   「候補者別得票数（小選挙区）」：届出の名前・党派・新前元・得票数・当落・重複立候補
 *   「党派別当選人数（比例代表）」：ブロック・党派ごとの当選人と、小選挙区で落選した重複立候補者か
 * 本名（通称を使う人の括弧書き）・年齢・職業・惜敗率は読み飛ばし、返さない。
 * 名前のふりがな（ルビ）は、議員との突き合わせにだけ使う（記録しない）。
 * 表の形が想定と違えば、取り違えないように止める。
 */
import { unexpectedCandidateChars } from "@gikai-lens/core";
import {
  isKanaChar,
  kanaFlags,
  toHiragana,
  withoutVariationSelectors,
} from "../util/japanese-name.ts";
import type { PdfGlyph, PdfPage } from "../util/pdf.ts";
import type { Cell, Sheet } from "../util/xlsx.ts";

/** 名前の字の並び（字の間を空けた表記）を、姓と名の間だけ空白1つにする */
export function candidateName(raw: string): string {
  return withoutVariationSelectors(raw)
    .replace(/[ 　]{2,}/g, " ")
    .replace(/　/g, "")
    .trim();
}

/**
 * 届出の名前・党派に、入るはずのない字（本名の括弧書き・年齢の数字・PDF で読めなかった字・外字）があれば止める。
 * 行の間がつまって下の行の本名が混ざったときや、字が欠けたときに、そのまま載せないため（決定事項16）
 */
export function checkCandidateText(where: string, name: string, party: string): void {
  const odd = [
    ...unexpectedCandidateChars(name, "name"),
    ...unexpectedCandidateChars(party, "party"),
  ];
  if (odd.length > 0)
    throw new Error(
      `${where}：候補者の名前か党派に入るはずのない字（${odd.join("・")}）がある（本名の括弧書きや年齢が混ざったか、読めない字がある）`,
    );
}

/**
 * 外字（私用領域の字）と、文字になっていない名前を、運営者が原本の字形を見て書き起こしたもの
 * （data/curated/pdf-text/。読み込みは curated/pdf-text.ts）
 */
export interface PdfTextFixes {
  /** 外字 → 字（キーは PDF の中の私用領域の字そのもの） */
  chars: ReadonlyMap<string, string>;
  /** 文字になっていない名前（キーは nameFixKey の形） */
  names: ReadonlyMap<string, { name: string; reading: string | null }>;
  /** 使った登録（使われなかった登録を見つけるため） */
  used: { chars: Set<string>; names: Set<string> };
}

/** 登録のないとき */
export const noFixes = (): PdfTextFixes => ({
  chars: new Map(),
  names: new Map(),
  used: { chars: new Set(), names: new Set() },
});

/** 文字になっていない名前の書き起こしのキー（ページ・区・得票数、または、ページ・ブロック・党派・名簿の順位） */
export function nameFixKey(page: number, where: string, row: number): string {
  return `${page}|${where}|${row}`;
}

const isPrivateUse = (ch: string) => {
  const cp = ch.codePointAt(0) as number;
  return (cp >= 0xe000 && cp <= 0xf8ff) || cp >= 0xf0000;
};

/** 外字を書き起こしの字に置き換える（登録のない外字はそのまま残し、checkCandidateText で止める） */
export function replaceGaiji(s: string, fixes: PdfTextFixes): { text: string; replaced: boolean } {
  let replaced = false;
  let out = "";
  for (const ch of s) {
    const fixed = isPrivateUse(ch) ? fixes.chars.get(ch) : undefined;
    if (fixed) {
      replaced = true;
      fixes.used.chars.add(ch);
    }
    out += fixed ?? ch;
  }
  return { text: out, replaced };
}

export const isSpace = (t: string) => t === " " || t === "　";
const isKana = (t: string) => t !== "" && [...t].every(isKanaChar);

/**
 * 名前の欄の文字。ふつうは字の間を空白の文字（「　」）であけているが、第47回の資料は空白の文字を使わず、
 * 字の位置で間をあけている。空白の文字がないときは、字の間のあき（字の幅の何個分か）を「　」に置き換える
 * （字1つ分は字の間、2つ分は姓と名の間。candidateName で整える）。
 * 2つ分のあきがない名前で、かなを詰めて書いた部分（2字以上）の前後に1つ分のあきがあれば、そこを姓と名の間とみる
 * （「しのはら豪」は「しのはら 豪」。名の中の「ゆ う 子」のように、かなを1字ずつあけて書いた部分は区切らない）
 */
export function nameText(gs: PdfGlyph[]): string {
  const sorted = [...gs].sort((a, b) => a.x - b.x);
  if (sorted.some((g) => isSpace(g.text))) return text(sorted);
  const gaps = sorted.map((g, i) => {
    const prev = sorted[i - 1];
    return prev ? Math.max(0, Math.floor((g.x - (prev.x + prev.width)) / prev.size + 0.25)) : 0;
  });
  if (!gaps.some((n) => n >= 2)) {
    const kana = sorted.map((g) => isKana(g.text));
    // i 番目の字の前のあきが1つ分で、その前か後ろが、詰めて書いたかな（2字以上）
    const tightBefore = (i: number) => i >= 2 && kana[i - 1] && kana[i - 2] && gaps[i - 1] === 0;
    const tightAfter = (i: number) =>
      i + 1 < sorted.length && kana[i] && kana[i + 1] && gaps[i + 1] === 0;
    const at = gaps.findIndex(
      (n, i) => n === 1 && kana[i - 1] !== kana[i] && (tightBefore(i) || tightAfter(i)),
    );
    if (at > 0) gaps[at] = 2;
  }
  return sorted.map((g, i) => "　".repeat(gaps[i] ?? 0) + g.text).join("");
}

export const text = (gs: PdfGlyph[]) =>
  [...gs]
    .sort((a, b) => a.x - b.x)
    .map((g) => g.text)
    .join("");

/** 見出しの文字の位置（同じ行で、続けて書かれた文字列の先頭）。見つからなければ例外 */
export function findAll(glyphs: PdfGlyph[], word: string): PdfGlyph[] {
  const hits: PdfGlyph[] = [];
  for (const row of rowsOf(
    glyphs.filter((g) => !isSpace(g.text)),
    1,
  )) {
    const gs = row.glyphs;
    for (let i = 0; i + word.length <= gs.length; i++) {
      if ([...word].every((ch, k) => gs[i + k]?.text === ch)) hits.push(gs[i] as PdfGlyph);
    }
  }
  return hits;
}

/** 文字を行（y の差が tolerance 未満）にまとめる。行は上から、行の中は左から */
export function rowsOf(glyphs: PdfGlyph[], tolerance: number): { y: number; glyphs: PdfGlyph[] }[] {
  const rows: { y: number; glyphs: PdfGlyph[] }[] = [];
  for (const g of [...glyphs].sort((a, b) => b.y - a.y)) {
    const row = rows.find((r) => Math.abs(r.y - g.y) < tolerance);
    if (row) row.glyphs.push(g);
    else rows.push({ y: g.y, glyphs: [g] });
  }
  for (const r of rows) r.glyphs.sort((a, b) => a.x - b.x);
  return rows.sort((a, b) => b.y - a.y);
}

// ---------------------------------------------------------------- 小選挙区

export type CandidateStatus = "new" | "incumbent" | "former";
const STATUS: Record<string, CandidateStatus> = { 新: "new", 前: "incumbent", 元: "former" };

export interface SingleMemberCandidateRow {
  prefName: string;
  /** 区の番号 */
  number: number;
  /** 届出の名前（姓と名の間は空白1つ） */
  name: string;
  /** 名前の読み（ルビから。議員との突き合わせにだけ使う）。読めなければ null */
  reading: string | null;
  party: string;
  status: CandidateStatus;
  votes: number;
  elected: boolean;
  /** 比例代表との重複立候補 */
  dualCandidacy: boolean;
  /** 名前の一部か全部を、原本の字形を見て書き起こした（外字・文字になっていない名前） */
  transcribed: boolean;
  /** 資料の中の位置（PDF は「12ページ」、Excel は「35行目」） */
  locator: string;
}

/** 列の境目（見出しの x からの距離。第51回の表（8.5pt）で確かめ、ほかの回は文字の大きさに比例させる） */
interface Columns {
  start: number;
  name: number;
  /** 名前の列の終わり（性別の欄がある回は、その前まで） */
  nameEnd: number;
  age: number;
  status: number;
  job: number;
  votes: number;
  dual: number;
  rate: number;
  end: number;
}

/** 片側の表の見出し（当落・年齢・新前・得票数・重複・惜敗率）から列の境目を決める */
function singleColumns(page: PdfPage): Columns[] {
  // 見出しは表の上の数行（下の注記の「惜敗率」「重複」や、「当」の行の「落合」さんなどは除く）
  const allMarks = findAll(page.glyphs, "当落");
  const headY = Math.max(...allMarks.map((g) => g.y));
  const marks = allMarks.filter((g) => Math.abs(g.y - headY) < 1);
  const near = (word: string) =>
    findAll(page.glyphs, word).filter((g) => Math.abs(g.y - headY) < 10);
  const ages = near("年齢");
  const statuses = near("新前");
  const votes = near("得票数");
  const duals = near("重複");
  const rates = near("惜敗率");
  // 性別の欄（第45〜48回の小選挙区の表にある。読まない。決定事項21）
  const sexes = near("性別");
  const n = marks.length;
  if (n === 0 || [ages, statuses, votes, duals, rates].some((xs) => xs.length !== n))
    throw new Error("候補者別得票数：見出し（当落・年齢・新前・得票数・重複・惜敗率）がそろわない");
  if (sexes.length !== 0 && sexes.length !== n)
    throw new Error("候補者別得票数：性別の見出しがそろわない");
  const byX = (xs: PdfGlyph[]) => [...xs].sort((p, q) => p.x - q.x);
  const [m, a, s, v, d] = [marks, ages, statuses, votes, duals].map(byX) as [
    PdfGlyph[],
    PdfGlyph[],
    PdfGlyph[],
    PdfGlyph[],
    PdfGlyph[],
  ];
  const sx = byX(sexes);
  // 片側の表の始まり：区の見出しは「当落」の見出しと同じ x から書かれる
  const startOf = (mark: PdfGlyph) => mark.x - 1.5;
  return m.map((mark, i) => {
    const at = (xs: PdfGlyph[]) => (xs[i] as PdfGlyph).x;
    const k = mark.size / 8.5;
    const sex = sx[i];
    const next = m[i + 1];
    const cols: Columns = {
      start: startOf(mark),
      name: mark.x + 14 * k,
      nameEnd: sex ? sex.x - 2 * k : at(a) - 6 * k,
      age: at(a) - 6 * k,
      status: at(s) - 3 * k,
      job: at(s) + 12 * k,
      votes: at(v) - 20 * k,
      dual: at(d) - 2 * k,
      rate: at(d) + 14 * k,
      end: next ? startOf(next) : page.width + 1,
    };
    const ordered = [
      mark.x,
      cols.name,
      cols.nameEnd,
      cols.age,
      cols.status,
      cols.job,
      cols.votes,
      cols.dual,
      cols.rate,
      cols.end,
    ];
    // 性別の欄がない回は、名前の列の終わりと年齢の列の始まりが同じ
    if (ordered.some((x, j) => j > 0 && x < (ordered[j - 1] as number)))
      throw new Error("候補者別得票数：見出しの並びが想定と違う");
    return cols;
  });
}

/** 名前の字と、その上のルビから読みを作る（漢字などのまとまりごとに、その上にあるルビを当てる） */
export function readingOf(name: string, nameGlyphs: PdfGlyph[], ruby: PdfGlyph[]): string | null {
  const chars = nameGlyphs.filter((g) => !isSpace(g.text)).sort((a, b) => a.x - b.x);
  const flags = kanaFlags(name);
  const segs: { kana: boolean; start: number; text: string; ruby: string }[] = [];
  for (const [i, g] of chars.entries()) {
    const kana = flags.length === chars.length ? (flags[i] as boolean) : isKana(g.text);
    const last = segs.at(-1);
    if (last && last.kana === kana) last.text += g.text;
    else segs.push({ kana, start: g.x, text: g.text, ruby: "" });
  }
  for (const r of ruby.filter((g) => !isSpace(g.text)).sort((a, b) => a.x - b.x)) {
    const seg = [...segs].reverse().find((s) => s.start <= r.x + 2);
    if (seg) seg.ruby += r.text;
  }
  let out = "";
  for (const s of segs) {
    if (s.kana) out += s.text;
    else if (s.ruby && isKana(s.ruby)) out += s.ruby;
    else return null;
  }
  return toHiragana(out);
}

export const NUMBER = /^\d{1,3}(,\d{3})*(\.\d+)?$/;
/** 区の見出しの行（空白を除いたもの） */
const DISTRICT_HEAD = /^(.{2,3}?[都道府県])第(\d+)区供託物没収点[\d,.]+$/;

/** 「候補者別得票数（小選挙区）」の PDF を読む。区の見出しのあとに、その区の候補者が並ぶ（左の表→右の表→次のページ） */
export function parseSingleMemberCandidates(
  pages: PdfPage[],
  fixes: PdfTextFixes = noFixes(),
): SingleMemberCandidateRow[] {
  const out: SingleMemberCandidateRow[] = [];
  let current: { prefName: string; number: number } | null = null;
  for (const [pageIndex, page] of pages.entries()) {
    const halves = singleColumns(page);
    for (const col of halves) {
      const inHalf = page.glyphs.filter((g) => g.x >= col.start && g.x < col.end);
      // 行（y が近いもの）ごとに、上から読む
      const rows = rowsOf(inHalf, 3);
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i] as { y: number; glyphs: PdfGlyph[] };
        const line = text(row.glyphs).replace(/[ 　]/g, "");
        const head = DISTRICT_HEAD.exec(line);
        if (head) {
          current = { prefName: head[1] as string, number: Number(head[2]) };
          continue;
        }
        const zone = (a: number, b: number) => row.glyphs.filter((g) => g.x >= a && g.x < b);
        const mark = text(zone(col.start, col.name)).trim();
        if (mark !== "当" && mark !== "落") continue;
        if (!current) throw new Error("候補者別得票数：区の見出しより前に候補者がある");
        const nameGlyphs = zone(col.name, col.nameEnd);
        const ageParty = text(zone(col.age, col.status)).replace(/[ 　]/g, "");
        const ap = /^(\d+)(.+)$/.exec(ageParty);
        const status = STATUS[text(zone(col.status, col.job)).trim()];
        const jobVotes = zone(col.job, col.dual)
          .filter((g) => !isSpace(g.text))
          .sort((a, b) => a.x - b.x);
        // 得票数は右寄せの数（職業の列の後ろの、数字とカンマの続き）
        let k = jobVotes.length;
        while (
          k > 0 &&
          /^[\d,.]$/.test((jobVotes[k - 1] as PdfGlyph).text) &&
          (jobVotes[k - 1] as PdfGlyph).x >= col.votes
        )
          k--;
        const votesText = text(jobVotes.slice(k));
        const dual = text(zone(col.dual, col.rate)).trim();
        // 行の文字は文言に入れない（年齢・職業や、行がつまれば本名が入り、公開のログに出るため）
        const unread = [
          ...(ap ? [] : ["年齢・党派"]),
          ...(status ? [] : ["新前元"]),
          ...(NUMBER.test(votesText) ? [] : ["得票数"]),
          ...(dual === "" || dual === "重" ? [] : ["重複"]),
        ];
        if (!ap || !status || unread.length > 0)
          throw new Error(
            `候補者別得票数（${pageIndex + 1}ページ）：${current.prefName}第${current.number}区の候補者の行の欄（${unread.join("・")}）が読めない`,
          );
        // ルビは名前の上の行（ほかの候補者の行ではないもの）
        const above = rows[i - 1];
        const ruby =
          above &&
          above.y - row.y < (16 * (row.glyphs[0]?.size ?? 8.5)) / 8.5 &&
          !/^[当落]/.test(text(above.glyphs).trim())
            ? above.glyphs.filter((g) => g.x >= col.name && g.x < col.nameEnd)
            : [];
        // 党派の名前が長いと、下の行（本名の行）に折り返される（第50回の「（お金をみんなへ　シン独立党）」など）
        const below = rows[i + 1];
        const wrapped =
          below &&
          row.y - below.y < (14 * (row.glyphs[0]?.size ?? 8.5)) / 8.5 &&
          !/^[当落]$/.test(text(below.glyphs.filter((g) => g.x < col.name)).trim()) &&
          !DISTRICT_HEAD.test(text(below.glyphs).replace(/[ 　]/g, ""))
            ? text(below.glyphs.filter((g) => g.x >= col.age && g.x < col.status)).replace(
                /[ 　]/g,
                "",
              )
            : "";
        const where = `${current.prefName}第${current.number}区`;
        const votes = Number(votesText.replace(/,/g, ""));
        const read = replaceGaiji(candidateName(nameText(nameGlyphs)), fixes);
        const partyRead = replaceGaiji((ap[2] as string) + wrapped, fixes);
        let name = read.text;
        let reading = readingOf(name, nameGlyphs, ruby);
        let transcribed = read.replaced || partyRead.replaced;
        // 名前が文字になっていない行（第49回の、外字を含む名前の欄など）は、書き起こしたものを使う
        const key = nameFixKey(pageIndex + 1, where, votes);
        const fix = fixes.names.get(key);
        if (fix) {
          if (name !== "")
            throw new Error(
              `候補者別得票数（${pageIndex + 1}ページ）：${where}の、得票数 ${votes} の候補者の名前は文字で読めるのに、書き起こしが登録されている`,
            );
          fixes.used.names.add(key);
          name = fix.name;
          reading = fix.reading;
          transcribed = true;
        }
        if (name === "")
          throw new Error(
            `候補者別得票数（${pageIndex + 1}ページ）：${where}の、得票数 ${votes} の候補者の名前が文字になっていない（data/curated/pdf-text/ に書き起こしを登録する）`,
          );
        const party = partyRead.text;
        checkCandidateText(`候補者別得票数（${pageIndex + 1}ページ）：${where}`, name, party);
        out.push({
          ...current,
          name,
          reading,
          party,
          status,
          votes,
          elected: mark === "当",
          dualCandidacy: dual === "重",
          transcribed,
          locator: `${pageIndex + 1}ページ`,
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- 比例代表

export interface PrWinnerRow {
  /** ブロックの名前（「北海道」「東京都」など。資料の「〇〇選挙区」から「選挙区」を除いたもの） */
  block: string;
  party: string;
  /** 届出の名前（姓と名の間は空白1つ） */
  name: string;
  /** 当選の順位 */
  order: number;
  /** 小選挙区との重複立候補で、小選挙区で落選した（比例復活） */
  lostSingle: boolean;
  /** 名前の一部を、原本の字形を見て書き起こした（外字） */
  transcribed: boolean;
  /** 資料の中の位置（PDF は「12ページ」、Excel は「35行目」） */
  locator: string;
}

export interface PrPartySeats {
  block: string;
  party: string;
  seats: number;
}

/**
 * 「党派別当選人数（比例代表）」の PDF を読む。1ページに1ブロック、横に党派が並び、
 * 党派ごとに名簿の順位・氏名・当選の順位・小選挙区（当・落）・惜敗率の列がある。
 * 当選の順位が書かれた人だけを当選人として返す。党派ごとの当選人数も返す（突き合わせ用）
 */
export function parsePrWinners(
  pages: PdfPage[],
  fixes: PdfTextFixes = noFixes(),
): {
  winners: PrWinnerRow[];
  seats: PrPartySeats[];
} {
  const winners: PrWinnerRow[] = [];
  const seats: PrPartySeats[] = [];
  for (const [pageIndex, page] of pages.entries()) {
    const all = page.glyphs;
    const blockTitle = rowsOf(all, 1)
      .map((r) => text(r.glyphs).replace(/[ 　]/g, ""))
      .find((s) => /^.+選挙区$/.test(s));
    if (!blockTitle) throw new Error("比例代表の当選人数：ブロックの見出しがない");
    const block = blockTitle.replace(/選挙区$/, "");
    // 党派ごとの列のまとまり：見出し「名簿」の位置
    // 見出しの行の「名簿」だけ（下の注記の「衆議院名簿登載者」は除く）
    const meibo = findAll(all, "名簿");
    const top = Math.max(...meibo.map((g) => g.y));
    const groups = meibo.filter((g) => Math.abs(g.y - top) < 1).sort((a, b) => a.x - b.x);
    // 党派の見出しは「党派名」（第51回）または「政党等名」（第45〜50回）
    const partyHeads = [...findAll(all, "党派名"), ...findAll(all, "政党等名")];
    // 党派の数が4つに満たないページでも、空の列の見出し（名簿・氏名…）は書かれている
    if (groups.length === 0 || partyHeads.length === 0 || partyHeads.length > groups.length)
      throw new Error(`比例代表の当選人数（${block}）：党派の見出しがそろわない`);
    const headY = (groups[0] as PdfGlyph).y;
    // 列の見出し（順位・小選挙区・惜敗率）。回によって行が少しずれる
    const headsNear = (word: string) => findAll(all, word).filter((g) => Math.abs(g.y - headY) < 3);
    const orderHeads = headsNear("順位");
    const singleHeads = headsNear("小選挙区");
    const rateHeads = headsNear("惜敗率");
    groups.forEach((g0, gi) => {
      const x0 = g0.x;
      const x1 = groups[gi + 1]?.x ?? page.width + 1;
      const inGroup = all.filter((g) => g.x >= x0 - 2 && g.x < x1 - 2);
      const ph = partyHeads.find((h) => Math.abs(h.x - x0) < 5);
      if (!ph) {
        if (inGroup.some((g) => g.y < headY - 2 && /^\d$/.test(g.text) && g.y > 20))
          throw new Error(`比例代表の当選人数（${block}）：党派名のない列に名簿がある`);
        return;
      }
      const party = text(inGroup.filter((g) => Math.abs(g.y - ph.y) < 1))
        .replace(/[ 　]/g, "")
        .replace(/^(党派名|政党等名)/, "");
      if (!party) throw new Error(`比例代表の当選人数（${block}）：党派名がない`);
      // 当選人数（「当選人数 3 人」）
      const seatText = rowsOf(
        inGroup.filter((g) => g.y < ph.y && g.y > headY),
        1,
      )
        .map((r) => text(r.glyphs).replace(/[ 　]/g, ""))
        .find((s) => s.startsWith("当選人数"));
      const sm = /^当選人数(\d+)人$/.exec(seatText ?? "");
      if (!sm) throw new Error(`比例代表の当選人数（${block}・${party}）：当選人数が読めない`);
      addSeats(seats, { block, party, seats: Number(sm[1]) });

      // 列の境目：名簿の順位は「名簿」の下、氏名はその右から「順位」の前まで、当選の順位は「小選挙区」の前まで、
      // 小選挙区（当・落）は「惜敗率」の前まで
      const inX = (hs: PdfGlyph[]) => hs.find((h) => h.x >= x0 && h.x < x1);
      const oh = inX(orderHeads);
      const sh = inX(singleHeads);
      const rh = inX(rateHeads);
      if (!oh || !sh || !rh)
        throw new Error(`比例代表の当選人数（${block}・${party}）：列の見出しがそろわない`);
      const nameAt = x0 + 1.8 * g0.size;
      // 名簿の行（見出しより下）
      for (const { glyphs: gs } of rowsOf(
        inGroup.filter((g) => g.y < headY - 2),
        2,
      )) {
        const zone = (a: number, b: number) => gs.filter((g) => g.x >= a && g.x < b);
        const rank = text(zone(x0 - 2, nameAt)).trim();
        if (!/^\d+$/.test(rank)) continue; // 注記など
        const read = replaceGaiji(candidateName(nameText(zone(nameAt, oh.x - 3))), fixes);
        const name = read.text;
        const transcribed = read.replaced;
        const order = text(zone(oh.x - 3, sh.x - 1)).replace(/[ 　]/g, "");
        // 惜敗率（右寄せの数・「×」）は見出しより左にはみ出すことがあるので除く（惜敗率は読まない）
        const single = text(zone(sh.x - 1, rh.x - 1)).replace(/[ 　\d.×]/g, "");
        // 行の文字は文言に入れず、名簿の順位で示す（公開のログに出るため）
        const where = `比例代表の当選人数（${pageIndex + 1}ページ）：${block}・${party}の名簿${rank}位`;
        // 名前は当選人の行だけ求める（第49回の表には、名前が文字になっていない小選挙区の当選人の行がある）
        const unread = [
          ...(name || order === "" ? [] : ["氏名"]),
          ...(/^\d*$/.test(order) ? [] : ["当選順位"]),
          ...(/^[当落]?$/.test(single) ? [] : ["小選挙区"]),
        ];
        if (unread.length > 0)
          throw new Error(`${where}の行の欄（${unread.join("・")}）が読めない`);
        if (order === "") continue;
        if (single === "当") throw new Error(`${where}：小選挙区で当選した人に当選の順位がある`);
        checkCandidateText(
          `比例代表の当選人数（${pageIndex + 1}ページ）：${block}・${party}`,
          name,
          party,
        );
        winners.push({
          block,
          party,
          name,
          order: Number(order),
          lostSingle: single === "落",
          transcribed,
          locator: `${pageIndex + 1}ページ`,
        });
      }
    });
  }
  return { winners, seats };
}

/** 党派ごとの当選人数を足す。名簿が次のページに続く党派は、同じ見出し（当選人数）がもう一度書かれている */
function addSeats(seats: PrPartySeats[], s: PrPartySeats): void {
  const same = seats.find((x) => x.block === s.block && x.party === s.party);
  if (!same) seats.push(s);
  else if (same.seats !== s.seats)
    throw new Error(
      `比例代表の当選人数（${s.block}・${s.party}）：続きのページの当選人数（${s.seats}人）が前のページ（${same.seats}人）と違う`,
    );
}

// ---------------------------------------------------------------- Excel（第48回）

export const cellText = (c: Cell | undefined) => (c === null || c === undefined ? "" : String(c));
export const squeeze = (c: Cell | undefined) => cellText(c).replace(/[ 　]/g, "");

/** ルビ（漢字などのまとまりの読みを空白で区切ったもの）と名前から、読みを作る。まとまりの数が合わなければ null */
export function readingFromRuby(name: string, ruby: string): string | null {
  // まとまりは、かなかどうかの変わり目と、姓と名の間の空白で分ける
  const segs: { kana: boolean; text: string }[] = [];
  let gap = false;
  const flags = kanaFlags(name);
  let at = 0;
  for (const ch of name) {
    if (ch === " " || ch === "　") {
      gap = true;
      continue;
    }
    const kana = flags[at++] as boolean;
    const last = segs.at(-1);
    if (last && last.kana === kana && !gap) last.text += ch;
    else segs.push({ kana, text: ch });
    gap = false;
  }
  const words = ruby.split(/[ 　]+/).filter((w) => w !== "");
  if (words.length !== segs.filter((x) => !x.kana).length || !words.every(isKana)) return null;
  let w = 0;
  return toHiragana(segs.map((x) => (x.kana ? x.text : (words[w++] as string))).join(""));
}

/** 候補者別得票数（小選挙区）の表の見出し（片側10列） */
const SINGLE_SHEET_HEAD = [
  "当落",
  "候補者氏名",
  "性別",
  "年齢",
  "届出政党等",
  "新前",
  "職業",
  "得票数",
  "重複",
  "惜敗率",
];

/**
 * 「候補者別得票数（小選挙区）」の Excel（第48回）を読む。PDF と同じく、ページごとに左右2つの表（10列ずつ）があり、
 * ページの下に注記（「(注)」）がある。左の表→右の表→次のページの順に読む。性別・年齢・職業・惜敗率は読まない
 */
export function parseSingleMemberCandidatesSheet(
  sheets: Sheet[],
  fixes: PdfTextFixes = noFixes(),
): SingleMemberCandidateRow[] {
  const sheet = sheets.length === 1 ? sheets[0] : undefined;
  if (!sheet) throw new Error("候補者別得票数（Excel）：シートが1枚でない");
  const rows = sheet.rows;
  const h = rows.findIndex((r) => r[0] === "当落");
  const head = rows[h] ?? [];
  if (h < 0 || ![0, 10].every((x) => SINGLE_SHEET_HEAD.every((w, k) => squeeze(head[x + k]) === w)))
    throw new Error("候補者別得票数（Excel）：見出しが想定と違う");
  // ページ：注記の行で区切る
  const pages: number[][] = [];
  let page: number[] = [];
  for (let i = h + 1; i < rows.length; i++) {
    if (/^\(注\)/.test(cellText(rows[i]?.[0]).trim())) {
      if (page.length > 0) pages.push(page);
      page = [];
    } else if (!/^ +[２３]|^ {6,}/.test(cellText(rows[i]?.[0]))) page.push(i);
  }
  if (page.length > 0) pages.push(page);

  const out: SingleMemberCandidateRow[] = [];
  let current: { prefName: string; number: number } | null = null;
  const isMark = (c: Cell | undefined) => /^[当落]$/.test(squeeze(c));
  for (const lines of pages) {
    for (const x of [0, 10]) {
      const at = (i: number | undefined, k: number) =>
        i === undefined ? null : (rows[i]?.[x + k] ?? null);
      const isHead = (i: number | undefined) =>
        /^.{2,3}?[都道府県]第\d+区$/.test(squeeze(at(i, 0))) &&
        squeeze(at(i, 7)) === "供託物没収点";
      lines.forEach((i, li) => {
        const hd = /^(.{2,3}?[都道府県])第(\d+)区$/.exec(squeeze(at(i, 0)));
        if (hd && isHead(i)) {
          current = { prefName: hd[1] as string, number: Number(hd[2]) };
          return;
        }
        if (!isMark(at(i, 0))) return;
        if (!current) throw new Error("候補者別得票数（Excel）：区の見出しより前に候補者がある");
        const where = `${current.prefName}第${current.number}区`;
        const before = lines[li - 1];
        const after = lines[li + 1];
        const age = at(i, 3);
        const status = STATUS[squeeze(at(i, 5))];
        const votes = at(i, 7);
        const dual = squeeze(at(i, 8));
        const unread = [
          ...(typeof age === "number" ? [] : ["年齢"]),
          ...(squeeze(at(i, 4)) !== "" ? [] : ["党派"]),
          ...(status ? [] : ["新前元"]),
          ...(typeof votes === "number" && votes >= 0 ? [] : ["得票数"]),
          ...(dual === "" || dual === "重" ? [] : ["重複"]),
        ];
        if (!status || typeof votes !== "number" || unread.length > 0)
          throw new Error(
            `候補者別得票数（Excel の ${i + 1}行目）：${where}の候補者の行の欄（${unread.join("・")}）が読めない`,
          );
        // 党派の名前が長いと、下の行（本名の行）に折り返される
        const wrapped =
          after !== undefined && !isMark(at(after, 0)) && !isHead(after)
            ? squeeze(at(after, 4))
            : "";
        const ruby =
          before !== undefined && !isMark(at(before, 0)) && !isHead(before)
            ? cellText(at(before, 1))
            : "";
        const read = replaceGaiji(candidateName(cellText(at(i, 1))), fixes);
        const partyRead = replaceGaiji(squeeze(at(i, 4)) + wrapped, fixes);
        let name = read.text;
        let reading = ruby ? readingFromRuby(name, ruby) : null;
        let transcribed = read.replaced || partyRead.replaced;
        const key = nameFixKey(i + 1, where, votes);
        const fix = fixes.names.get(key);
        if (fix) {
          if (name !== "")
            throw new Error(
              `候補者別得票数（Excel の ${i + 1}行目）：${where}の候補者の名前は文字で読めるのに、書き起こしが登録されている`,
            );
          fixes.used.names.add(key);
          name = fix.name;
          reading = fix.reading;
          transcribed = true;
        }
        if (name === "")
          throw new Error(
            `候補者別得票数（Excel の ${i + 1}行目）：${where}の候補者の名前がない（data/curated/pdf-text/ に書き起こしを登録する）`,
          );
        checkCandidateText(
          `候補者別得票数（Excel の ${i + 1}行目）：${where}`,
          name,
          partyRead.text,
        );
        out.push({
          ...current,
          name,
          reading,
          party: partyRead.text,
          status,
          votes,
          elected: squeeze(at(i, 0)) === "当",
          dualCandidacy: dual === "重",
          transcribed,
          locator: `${i + 1}行目`,
        });
      });
    }
  }
  return out;
}

/**
 * 「党派別当選人数（比例代表）」の Excel（第48回）を読む。PDF と同じく、ブロックごとに横に党派が並ぶ
 * （党派ごとに7列：名簿の順位・氏名・…・当選の順位・小選挙区・惜敗率）
 */
export function parsePrWinnersSheet(
  sheets: Sheet[],
  fixes: PdfTextFixes = noFixes(),
): { winners: PrWinnerRow[]; seats: PrPartySeats[] } {
  const sheet = sheets.length === 1 ? sheets[0] : undefined;
  if (!sheet) throw new Error("比例代表の当選人数（Excel）：シートが1枚でない");
  const winners: PrWinnerRow[] = [];
  const seats: PrPartySeats[] = [];
  let block: string | null = null;
  let groups: { k: number; party: string }[] = [];
  sheet.rows.forEach((row, i) => {
    const first = squeeze(row[0]);
    const title = /^(.+)選挙区$/.exec(first);
    if (title && row.slice(1).every((c) => c === null)) {
      block = title[1] as string;
      groups = [];
      return;
    }
    const ks = row.flatMap((c, k) => (squeeze(c) === "政党等名" ? [k] : []));
    if (ks.length > 0) {
      if (!block)
        throw new Error("比例代表の当選人数（Excel）：ブロックの見出しより前に党派がある");
      groups = ks.map((k) => ({ k, party: squeeze(row[k + 2]) }));
      if (groups.some((g) => g.party === ""))
        throw new Error(`比例代表の当選人数（Excel）：${block}の党派名がない`);
      return;
    }
    if (!block || groups.length === 0) return;
    const b: string = block;
    for (const { k, party } of groups) {
      const label = squeeze(row[k]);
      if (label === "当選人数") {
        const m = /^(\d+)人$/.exec(squeeze(row[k + 2]));
        if (!m) throw new Error(`比例代表の当選人数（Excel）：${b}・${party}の当選人数が読めない`);
        addSeats(seats, { block: b, party, seats: Number(m[1]) });
        continue;
      }
      if (label === "名簿") {
        if (squeeze(row[k + 4]) !== "順位" || squeeze(row[k + 5]) !== "小選挙区")
          throw new Error(`比例代表の当選人数（Excel）：${b}・${party}の列の見出しが想定と違う`);
        continue;
      }
      const rank = row[k];
      if (typeof rank !== "number") continue;
      const order = row[k + 4] ?? null;
      const single = squeeze(row[k + 5]);
      const where = `比例代表の当選人数（Excel の ${i + 1}行目）：${b}・${party}の名簿${rank}位`;
      if (!(order === null || typeof order === "number") || !/^[当落]?$/.test(single))
        throw new Error(`${where}の行の欄（当選順位・小選挙区）が読めない`);
      if (order === null) continue;
      if (single === "当") throw new Error(`${where}：小選挙区で当選した人に当選の順位がある`);
      const read = replaceGaiji(candidateName(cellText(row[k + 1])), fixes);
      if (read.text === "") throw new Error(`${where}の行の欄（氏名）が読めない`);
      checkCandidateText(where, read.text, party);
      winners.push({
        block: b,
        party,
        name: read.text,
        order,
        lostSingle: single === "落",
        transcribed: read.replaced,
        locator: `${i + 1}行目`,
      });
    }
  });
  return { winners, seats };
}
