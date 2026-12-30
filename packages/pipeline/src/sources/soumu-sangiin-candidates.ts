/**
 * 総務省の速報結果のうち、参議院議員通常選挙の候補者ごとの表を読む（docs/plan.md の決定事項16・72）。
 *   「候補者別得票数（選挙区）」（PDF。第25・27回は Excel）：届出の名前・党派・新現元・得票数・当落・補欠
 *   「党派別名簿登載者別得票数、当選人数（比例代表）」（Excel）：党派ごとの当選人と、その人の得票数
 * 本名（通称を使う人の括弧書き）・性別・年齢・職業は読み飛ばし、返さない。
 * 名前のふりがな（ルビ）は、議員との突き合わせにだけ使う（記録しない）。
 * 表の形が想定と違えば、取り違えないように止める。
 */
import type { PdfGlyph, PdfPage } from "../util/pdf.ts";
import type { Cell, Sheet } from "../util/xlsx.ts";
import {
  type CandidateStatus,
  candidateName,
  cellText,
  checkCandidateText,
  findAll,
  isSpace,
  nameFixKey,
  nameText,
  noFixes,
  type PdfTextFixes,
  readingFromRuby,
  readingOf,
  replaceGaiji,
  rowsOf,
  squeeze,
  text,
} from "./soumu-candidates.ts";

/** 参議院の表では「現」（第21回だけ「前」）と書く */
const STATUS: Record<string, CandidateStatus> = {
  新: "new",
  現: "incumbent",
  前: "incumbent",
  元: "former",
};
const DISTRICT_HEAD = /^(.+[都道府県])\(定数(\d+)(?:\((\d+)\))?名\)$/;
const VOTES = /^\d{1,3}(,\d{3})*(\.\d+)?$/;

export interface PrefecturalCandidateRow {
  /** 選挙区の都道府県の名前（合区は「鳥取県・島根県」） */
  district: string;
  name: string;
  /** 名前の読み（議員との突き合わせにだけ使う）。読めなければ null */
  reading: string | null;
  party: string;
  status: CandidateStatus;
  votes: number;
  elected: boolean;
  /** 欠けた議席を補う選挙を兼ねた選挙区で、任期の短い補欠として当選した人 */
  substitute: boolean;
  transcribed: boolean;
  locator: string;
}
export interface PrefecturalCandidates {
  rows: PrefecturalCandidateRow[];
  /** 選挙区ごとの、表に書かれた定数（補欠の分を含まない） */
  districts: { district: string; seats: number }[];
}

const compact = (s: string) => s.normalize("NFKC").replace(/\s/g, "");

/** 区の見出し（「北海道(定数2名)」）。見出しでなければ null */
function districtHead(line: string): { district: string; seats: number } | null {
  const m = DISTRICT_HEAD.exec(compact(line));
  // 「定数6(1)名」のかっこの中は、補欠の人数
  return m ? { district: m[1] as string, seats: Number(m[2]) } : null;
}

/** 片側の表の列の境目 */
interface Columns {
  start: number;
  name: number;
  nameEnd: number;
  age: number;
  status: number;
  job: number;
  votes: number;
  end: number;
}

function columnsOf(page: PdfPage): { cols: Columns[]; headBottom: number } {
  const names = findAll(page.glyphs, "候補者氏名");
  const headY = Math.max(...names.map((g) => g.y));
  const near = (words: string[]) =>
    words
      .flatMap((w) => findAll(page.glyphs, w))
      .filter((g) => Math.abs(g.y - headY) < 12)
      .sort((a, b) => a.x - b.x);
  const n = near(["候補者氏名"]);
  const ages = near(["年齢"]);
  const statuses = near(["新現", "新前"]);
  const votes = near(["得票数"]).filter((g) => Math.abs(g.y - headY) < 6);
  const sexes = near(["性別"]);
  const marks = page.glyphs
    .filter((g) => g.text === "当" && g.y - headY > -2 && g.y - headY < 12)
    .sort((a, b) => a.x - b.x);
  if (n.length === 0 || [ages, statuses, votes, marks].some((xs) => xs.length !== n.length))
    throw new Error("参議院の候補者別得票数：見出し（当落・氏名・年齢・新現・得票数）がそろわない");
  if (sexes.length !== 0 && sexes.length !== n.length)
    throw new Error("参議院の候補者別得票数：性別の見出しがそろわない");
  const at = (xs: PdfGlyph[], i: number) => (xs[i] as PdfGlyph).x;
  const cols = n.map((_, i) => {
    const mark = marks[i] as PdfGlyph;
    const k = mark.size / 7.4;
    const c: Columns = {
      start: mark.x - 4 * k,
      name: mark.x + 9 * k,
      nameEnd: (sexes.length > 0 ? at(sexes, i) : at(ages, i)) - 2 * k,
      age: at(ages, i) - 2 * k,
      status: at(statuses, i) - 1 * k,
      job: at(statuses, i) + 14 * k,
      votes: at(votes, i) - 25 * k,
      end: i + 1 < n.length ? at(marks, i + 1) - 4 * k : page.width + 1,
    };
    const order = [c.start, c.name, c.nameEnd, c.age, c.status, c.job, c.votes, c.end];
    if (order.some((x, j) => j > 0 && x < (order[j - 1] as number)))
      throw new Error("参議院の候補者別得票数：見出しの並びが想定と違う");
    return c;
  });
  return { cols, headBottom: headY - 6 };
}

/** 「候補者別得票数（選挙区）」の PDF を読む（左の表→右の表→次のページ） */
export function parsePrefecturalCandidates(
  pages: PdfPage[],
  fixes: PdfTextFixes = noFixes(),
): PrefecturalCandidates {
  const out: PrefecturalCandidates = { rows: [], districts: [] };
  let current: string | null = null;
  for (const [pageIndex, page] of pages.entries()) {
    const { cols, headBottom } = columnsOf(page);
    for (const col of cols) {
      const rows = rowsOf(
        page.glyphs.filter((g) => g.x >= col.start && g.x < col.end && g.y < headBottom),
        3,
      );
      const zone = (row: { glyphs: PdfGlyph[] } | undefined, a: number, b: number) =>
        (row?.glyphs ?? []).filter((g) => g.x >= a && g.x < b);
      const markOf = (row: { glyphs: PdfGlyph[] } | undefined) =>
        compact(text(zone(row, col.start, col.name)));
      const isHead = (row: { glyphs: PdfGlyph[] } | undefined) =>
        row !== undefined && districtHead(text(row.glyphs)) !== null;
      const wrapped = new Set<(typeof rows)[number]>();
      rows.forEach((row, i) => {
        const head = districtHead(text(row.glyphs));
        if (head) {
          current = head.district;
          out.districts.push(head);
          return;
        }
        const mark = markOf(row);
        if (mark !== "当" && mark !== "落") return;
        if (!current) throw new Error("参議院の候補者別得票数：区の見出しより前に候補者がある");
        const size = row.glyphs[0]?.size ?? 7.4;
        const above = rows[i - 1];
        const below = rows[i + 1];
        const next = (r: typeof above) =>
          r !== undefined &&
          Math.abs(r.y - row.y) < 2.2 * size &&
          !/^[当落]$/.test(markOf(r)) &&
          !isHead(r);
        const nameGlyphs = zone(row, col.name, col.nameEnd);
        const ap = /^\d{2}(?=.)/.test(text(zone(row, col.age, col.status)).trim());
        const status = STATUS[compact(text(zone(row, col.status, col.job)))];
        const rest = zone(row, col.job, col.end)
          .filter((g) => !isSpace(g.text))
          .sort((a, b) => a.x - b.x);
        let k = rest.length;
        while (
          k > 0 &&
          /^[\d,.]$/.test((rest[k - 1] as PdfGlyph).text) &&
          (rest[k - 1] as PdfGlyph).x >= col.votes
        )
          k--;
        const votesText = text(rest.slice(k));
        const unread = [
          ...(ap ? [] : ["年齢・党派"]),
          ...(status ? [] : ["新現元"]),
          ...(VOTES.test(votesText) ? [] : ["得票数"]),
        ];
        const where = `参議院の候補者別得票数（${pageIndex + 1}ページ）：${current}`;
        if (!ap || !status || unread.length > 0)
          throw new Error(`${where}の候補者の行の欄（${unread.join("・")}）が読めない`);
        const ruby = next(above) ? zone(above, col.name, col.nameEnd) : [];
        // 党派の名前が長いと、上下の行に折り返される
        const partyOf = (r: typeof above) => {
          const t = next(r)
            ? text(zone(r, col.age, col.status).filter((g) => !isSpace(g.text)))
            : "";
          // 上の人の下の行と、下の人の上の行が同じ行だと、どちらの続きか決められない
          if (r && t !== "" && wrapped.has(r))
            throw new Error(`${where}の党派の折り返しの行が、2人の候補者の間にあって読めない`);
          if (r && t !== "") wrapped.add(r);
          return t;
        };
        const party =
          partyOf(above) +
          text(zone(row, col.age, col.status).filter((g) => !isSpace(g.text))).replace(
            /^\d{2}/,
            "",
          ) +
          partyOf(below);
        const votes = Number(votesText.replace(/,/g, ""));
        out.rows.push(
          candidateRow({
            district: current,
            where,
            fixKey: nameFixKey(pageIndex + 1, current, votes),
            rawName: nameText(nameGlyphs),
            readingFor: (name) => readingOf(name, nameGlyphs, ruby),
            party,
            status,
            votes,
            elected: mark === "当",
            substitute: next(below) && markOf(below) === "補欠",
            locator: `${pageIndex + 1}ページ`,
            fixes,
          }),
        );
      });
    }
  }
  return out;
}

function candidateRow(a: {
  district: string;
  where: string;
  fixKey: string;
  rawName: string;
  readingFor: (name: string) => string | null;
  party: string;
  status: CandidateStatus;
  votes: number;
  elected: boolean;
  substitute: boolean;
  locator: string;
  fixes: PdfTextFixes;
}): PrefecturalCandidateRow {
  // 名の字の間も広くあけた名前（「カクウ　　洋　　一」）は、最初の空白を姓と名の間とみる
  const spaced = candidateName(a.rawName).replace(/^(\S+ )(.+)$/, (_, sei: string, mei: string) => {
    return sei + mei.replaceAll(" ", "");
  });
  const read = replaceGaiji(spaced, a.fixes);
  const partyRead = replaceGaiji(a.party, a.fixes);
  let name = read.text;
  let reading = a.readingFor(name);
  let transcribed = read.replaced || partyRead.replaced;
  const fix = a.fixes.names.get(a.fixKey);
  if (fix) {
    if (name !== "")
      throw new Error(`${a.where}：名前は文字で読めるのに、書き起こしが登録されている`);
    a.fixes.used.names.add(a.fixKey);
    ({ name, reading } = fix);
    transcribed = true;
  }
  if (name === "" || partyRead.text === "")
    throw new Error(`${a.where}：得票数 ${a.votes} の候補者の名前か党派が文字になっていない`);
  checkCandidateText(a.where, name, partyRead.text);
  return {
    district: a.district,
    name,
    reading,
    party: partyRead.text,
    status: a.status,
    votes: a.votes,
    elected: a.elected,
    substitute: a.substitute,
    transcribed,
    locator: a.locator,
  };
}

const numberOf = (c: Cell | undefined): number | null => {
  if (typeof c === "number") return c;
  const t = cellText(c).trim();
  return VOTES.test(t) ? Number(t.replace(/,/g, "")) : null;
};

/**
 * Excel（第25・27回）の、印刷の1ページの行数。ページごとに、左の表→右の表の順に並ぶ。
 * 違っていれば、区ごとの当選人数が定数と合わず、照らし合わせで止まる
 */
const PAGE_ROWS = 42;

/** 「候補者別得票数（選挙区）」の Excel（第25・27回）を読む */
export function parsePrefecturalCandidatesSheet(
  sheets: Sheet[],
  fixes: PdfTextFixes = noFixes(),
): PrefecturalCandidates {
  const sheet = sheets[0];
  if (!sheet || sheets.length !== 1)
    throw new Error("参議院の候補者別得票数（Excel）：シートが1枚でない");
  const h = sheet.rows.findIndex((r) => (r ?? []).some((c) => squeeze(c) === "候補者氏名"));
  const head = (sheet.rows[h] ?? []).map(squeeze);
  const starts = head.flatMap((c, i) => (c === "候補者氏名" ? [i - 1] : []));
  const width = (starts[1] ?? 0) - (starts[0] ?? 0);
  const col = (word: RegExp) => head.slice(0, width).findIndex((c) => word.test(c));
  const [age, party, status, votesAt] = [/^年齢$/, /^党派$/, /^新[現前]/, /^得票数$/].map(col) as [
    number,
    number,
    number,
    number,
  ];
  if (h < 0 || starts.length !== 2 || starts[0] !== 0 || [age, party, status, votesAt].includes(-1))
    throw new Error("参議院の候補者別得票数（Excel）：見出しが想定と違う");
  const out: PrefecturalCandidates = { rows: [], districts: [] };
  const first = h + 2;
  let current: string | null = null;
  for (let top = first; top < sheet.rows.length; top += PAGE_ROWS) {
    for (const x of starts) {
      const at = (i: number, k: number) =>
        i >= top && i < top + PAGE_ROWS ? (sheet.rows[i]?.[x + k] ?? null) : null;
      const plain = (i: number) =>
        !/^[当落]$/.test(squeeze(at(i, 0))) && !districtHead(cellText(at(i, 0)));
      for (let i = top; i < Math.min(top + PAGE_ROWS, sheet.rows.length); i++) {
        const hd = districtHead(cellText(at(i, 0)));
        if (hd) {
          current = hd.district;
          out.districts.push(hd);
          continue;
        }
        const mark = squeeze(at(i, 0));
        if (mark !== "当" && mark !== "落") continue;
        if (!current)
          throw new Error("参議院の候補者別得票数（Excel）：区の見出しより前に候補者がある");
        const where = `参議院の候補者別得票数（Excel の ${i + 1}行目）：${current}`;
        const st = STATUS[squeeze(at(i, status))];
        const votes = numberOf(at(i, votesAt));
        if (!st || votes === null || numberOf(at(i, age)) === null)
          throw new Error(`${where}の候補者の行の欄（年齢・新現元・得票数）が読めない`);
        const ruby = plain(i - 1) ? cellText(at(i - 1, 1)) : "";
        const around = (j: number) => (plain(j) ? squeeze(at(j, party)) : "");
        out.rows.push(
          candidateRow({
            district: current,
            where,
            fixKey: nameFixKey(i + 1, current, votes),
            rawName: cellText(at(i, 1)),
            readingFor: (name) => (ruby.trim() ? readingFromRuby(name, ruby) : null),
            party: around(i - 1) + squeeze(at(i, party)) + around(i + 1),
            status: st,
            votes,
            elected: mark === "当",
            substitute: squeeze(at(i + 1, 0)) === "補欠",
            locator: `${i + 1}行目`,
            fixes,
          }),
        );
      }
    }
  }
  return out;
}

export interface NationalPrWinnerRow {
  party: string;
  name: string;
  /** その人の名前で投じられた得票数。特定枠の人は「-」で、null */
  votes: number | null;
  transcribed: boolean;
  locator: string;
}

export interface NationalPrWinners {
  winners: NationalPrWinnerRow[];
  /** 党派ごとの、表に書かれた当選人数 */
  seats: { party: string; seats: number }[];
}

/** 「党派別名簿登載者別得票数、当選人数（比例代表）」の Excel から、当選人だけを読む（横に党派が並び、下に続く） */
export function parseNationalPrWinners(
  sheets: Sheet[],
  fixes: PdfTextFixes = noFixes(),
): NationalPrWinners {
  const sheet = sheets[0];
  if (!sheet || sheets.length !== 1) throw new Error("参議院の比例代表の名簿：シートが1枚でない");
  const winners: NationalPrWinnerRow[] = [];
  const seats: { party: string; seats: number }[] = [];
  let starts: number[] = [];
  let groups: { k: number; party: string }[] = [];
  let naming = false;
  sheet.rows.forEach((raw, i) => {
    const row = raw ?? [];
    const heads = row.flatMap((c, k) => (squeeze(c) === "政党等の名称" ? [k] : []));
    if (heads.length > 0) {
      starts = heads;
      groups = [];
      naming = true;
      return;
    }
    // 党派の名前は、見出しと「得票総数」の行の間に、1行か2行で書かれている
    if (naming) {
      if (!starts.some((k) => squeeze(row[k]).startsWith("得票総数"))) {
        for (const k of starts) {
          const part = [1, 2, 3, 4, 5].map((j) => squeeze(row[k + j])).join("");
          const g = groups.find((x) => x.k === k);
          if (g) g.party += part;
          else if (part) groups.push({ k, party: part });
        }
        return;
      }
      naming = false;
    }
    for (const { k, party } of groups) {
      const label = squeeze(row[k]);
      const where = `参議院の比例代表の名簿（${i + 1}行目）：${party}`;
      if (party === "合計") continue;
      if (label === "当選人数") {
        const n = numberOf(row[k + 3]);
        if (n === null) throw new Error(`${where}の当選人数が読めない`);
        seats.push({ party, seats: n });
        continue;
      }
      if (!/^\d+$/.test(label) || squeeze(row[k + 1]) !== "当") continue;
      const votes = numberOf(row[k + 5]);
      if (votes === null && squeeze(row[k + 5]) !== "-")
        throw new Error(`${where}の${label}位の得票数が読めない`);
      const read = replaceGaiji(candidateName(cellText(row[k + 2])), fixes);
      if (read.text === "") throw new Error(`${where}の${label}位の名前が読めない`);
      checkCandidateText(where, read.text, party);
      winners.push({
        party,
        name: read.text,
        votes,
        transcribed: read.replaced,
        locator: `${i + 1}行目`,
      });
    }
  });
  return { winners, seats };
}
