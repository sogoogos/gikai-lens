/**
 * 総務省の速報結果のうち、衆議院議員総選挙の候補者ごとの PDF を読む（docs/plan.md の決定事項16）。
 *   「候補者別得票数（小選挙区）」：届出の名前・党派・新前元・得票数・当落・重複立候補
 *   「党派別当選人数（比例代表）」：ブロック・党派ごとの当選人と、小選挙区で落選した重複立候補者か
 * 本名（通称を使う人の括弧書き）・年齢・職業・惜敗率は読み飛ばし、返さない。
 * 名前のふりがな（ルビ）は、議員との突き合わせにだけ使う（記録しない）。
 * 表の形が想定と違えば、取り違えないように止める。
 */
import { unexpectedCandidateChars } from "@gikai-lens/core";
import { isKanaChar, toHiragana, withoutVariationSelectors } from "../util/japanese-name.ts";
import type { PdfGlyph, PdfPage } from "../util/pdf.ts";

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
function checkCandidateText(where: string, name: string, party: string): void {
  const odd = [
    ...unexpectedCandidateChars(name, "name"),
    ...unexpectedCandidateChars(party, "party"),
  ];
  if (odd.length > 0)
    throw new Error(
      `${where}：候補者の名前か党派に入るはずのない字（${odd.join("・")}）がある（本名の括弧書きや年齢が混ざったか、読めない字がある）`,
    );
}

const isSpace = (t: string) => t === " " || t === "　";
const isKana = (t: string) => t !== "" && [...t].every(isKanaChar);

const text = (gs: PdfGlyph[]) =>
  [...gs]
    .sort((a, b) => a.x - b.x)
    .map((g) => g.text)
    .join("");

/** 見出しの文字の位置（同じ行で、続けて書かれた文字列の先頭）。見つからなければ例外 */
function findAll(glyphs: PdfGlyph[], word: string): PdfGlyph[] {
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
function rowsOf(glyphs: PdfGlyph[], tolerance: number): { y: number; glyphs: PdfGlyph[] }[] {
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
  /** PDF のページ（1から） */
  page: number;
}

/** 列の境目（片側の表の「当落」の見出しの x からの距離。第51回の表で確かめたもの） */
interface Columns {
  start: number;
  name: number;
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
  const marks = findAll(page.glyphs, "当落");
  // 見出しは表の上の数行（下の注記の「惜敗率」「重複」などは除く）
  const headY = Math.max(...marks.map((g) => g.y));
  const near = (word: string) =>
    findAll(page.glyphs, word).filter((g) => Math.abs(g.y - headY) < 10);
  const ages = near("年齢");
  const statuses = near("新前");
  const votes = near("得票数");
  const duals = near("重複");
  const rates = near("惜敗率");
  const n = marks.length;
  if (n === 0 || [ages, statuses, votes, duals, rates].some((xs) => xs.length !== n))
    throw new Error("候補者別得票数：見出し（当落・年齢・新前・得票数・重複・惜敗率）がそろわない");
  const byX = (xs: PdfGlyph[]) => [...xs].sort((p, q) => p.x - q.x);
  const [m, a, s, v, d] = [marks, ages, statuses, votes, duals].map(byX) as [
    PdfGlyph[],
    PdfGlyph[],
    PdfGlyph[],
    PdfGlyph[],
    PdfGlyph[],
  ];
  return m.map((mark, i) => {
    const at = (xs: PdfGlyph[]) => (xs[i] as PdfGlyph).x;
    const cols: Columns = {
      start: mark.x - 6,
      name: mark.x + 14,
      age: at(a) - 6,
      status: at(s) - 3,
      job: at(s) + 12,
      votes: at(v) - 20,
      dual: at(d) - 2,
      rate: at(d) + 14,
      end: (m[i + 1]?.x ?? page.width + 1) - 1,
    };
    const ordered = [
      mark.x,
      cols.name,
      cols.age,
      cols.status,
      cols.job,
      cols.votes,
      cols.dual,
      cols.rate,
      cols.end,
    ];
    if (ordered.some((x, k) => k > 0 && x <= (ordered[k - 1] as number)))
      throw new Error("候補者別得票数：見出しの並びが想定と違う");
    return cols;
  });
}

/** 名前の字と、その上のルビから読みを作る（漢字などのまとまりごとに、その上にあるルビを当てる） */
function readingOf(nameGlyphs: PdfGlyph[], ruby: PdfGlyph[]): string | null {
  const chars = nameGlyphs.filter((g) => !isSpace(g.text)).sort((a, b) => a.x - b.x);
  const segs: { kana: boolean; start: number; text: string; ruby: string }[] = [];
  for (const g of chars) {
    const kana = isKana(g.text);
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

const NUMBER = /^\d{1,3}(,\d{3})*(\.\d+)?$/;

/** 「候補者別得票数（小選挙区）」の PDF を読む。区の見出しのあとに、その区の候補者が並ぶ（左の表→右の表→次のページ） */
export function parseSingleMemberCandidates(pages: PdfPage[]): SingleMemberCandidateRow[] {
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
        const head = /^(.{2,3}?[都道府県])第(\d+)区供託物没収点[\d,.]+$/.exec(line);
        if (head) {
          current = { prefName: head[1] as string, number: Number(head[2]) };
          continue;
        }
        const zone = (a: number, b: number) => row.glyphs.filter((g) => g.x >= a && g.x < b);
        const mark = text(zone(col.start, col.name)).trim();
        if (mark !== "当" && mark !== "落") continue;
        if (!current) throw new Error("候補者別得票数：区の見出しより前に候補者がある");
        const nameGlyphs = zone(col.name, col.age);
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
          above && above.y - row.y < 16 && !/^[当落]/.test(text(above.glyphs).trim())
            ? above.glyphs.filter((g) => g.x >= col.name && g.x < col.age)
            : [];
        const name = candidateName(text(nameGlyphs));
        const party = ap[2] as string;
        checkCandidateText(
          `候補者別得票数（${pageIndex + 1}ページ）：${current.prefName}第${current.number}区`,
          name,
          party,
        );
        out.push({
          ...current,
          name,
          reading: readingOf(nameGlyphs, ruby),
          party,
          status,
          votes: Number(votesText.replace(/,/g, "")),
          elected: mark === "当",
          dualCandidacy: dual === "重",
          page: pageIndex + 1,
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
  /** PDF のページ（1から） */
  page: number;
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
export function parsePrWinners(pages: PdfPage[]): {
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
    const partyHeads = findAll(all, "党派名");
    // 党派の数が4つに満たないページでも、空の列の見出し（名簿・氏名…）は書かれている
    if (groups.length === 0 || partyHeads.length === 0 || partyHeads.length > groups.length)
      throw new Error(`比例代表の当選人数（${block}）：党派の見出しがそろわない`);
    const headY = (groups[0] as PdfGlyph).y;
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
        .replace(/^党派名/, "");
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
      seats.push({ block, party, seats: Number(sm[1]) });

      // 名簿の行（見出しより下）
      for (const { glyphs: gs } of rowsOf(
        inGroup.filter((g) => g.y < headY - 2),
        2,
      )) {
        const zone = (a: number, b: number) => gs.filter((g) => g.x >= x0 + a && g.x < x0 + b);
        const rank = text(zone(-2, 12)).trim();
        if (!/^\d+$/.test(rank)) continue; // 注記など
        const name = candidateName(text(zone(12, 108)));
        const order = text(zone(108, 125)).replace(/[ 　]/g, "");
        const single = text(zone(125, 150)).replace(/[ 　]/g, "");
        // 行の文字は文言に入れず、名簿の順位で示す（公開のログに出るため）
        const where = `比例代表の当選人数（${pageIndex + 1}ページ）：${block}・${party}の名簿${rank}位`;
        const unread = [
          ...(name ? [] : ["氏名"]),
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
          page: pageIndex + 1,
        });
      }
    });
  }
  return { winners, seats };
}
