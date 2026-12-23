/**
 * 総務省の政治団体名簿「現職国会議員に係る国会議員関係政治団体」（docs/plan.md の決定事項49）。利用条件は PDL1.0。
 * 資金管理団体の名簿（soumu-fund-orgs.ts）と同じページからリンクされている、別の PDF。
 * 政党の支部・後援会・政策研究団体などが、都道府県届出の分も載っている。
 *
 * PDF は横長の表を回転して置いたもので、表の1行が x の位置1つ、行の中の欄は y の方向（小さい y から読む）。
 * 議員1人に何行もあり、氏名・衆参・選挙区は、その議員の行のまん中に1つだけ書かれている。どの行がどの議員のものかを示す
 * 文字はない（罫線だけ）ので、「まだどの議員のものでもない最初の行」から、衆・参の字がまん中に来る行数だけを、その議員の行とする。
 * まん中がずれる・行が余る・団体の数が名簿に書かれた数と合わないときは、読み違いなので problems に入れる（書き出さない）
 */
import type { PdfGlyph, PdfPage } from "../util/pdf.ts";

export const RELATED_ORG_LIST = {
  linkLabel: /現職国会議員に係る国会議員関係政治団体$/,
} as const;

export interface RelatedOrgRow {
  /** 団体名（外字は UNREADABLE か ●） */
  name: string;
  /** 届出先の都道府県名（「岡山県」）。総務大臣届出は null */
  prefecture: string | null;
  /** 国会議員関係政治団体の区分（「１・２」→ ["1", "2"]） */
  categories: ("1" | "2" | "3")[];
  /** 区分3（政策研究団体）での議員の立場：主宰する（主）・主要な構成員（構） */
  role: "organizer" | "member" | null;
}

export interface RelatedOrgMember {
  name: string;
  chamber: "衆" | "参";
  district: string;
  page: number;
  orgs: RelatedOrgRow[];
}

/** 列の境目（行の中の位置 y）。令和8年3月31日時点の名簿で確かめた位置。見出しが動いていたら止める */
const COLUMNS = [
  { key: "name", to: 137 },
  { key: "chamber", to: 160 },
  { key: "district", to: 214 },
  { key: "ministerOrg", to: 451 },
  { key: "ministerCategory", to: 484 },
  { key: "prefecture", to: 524 },
  { key: "prefectureOrg", to: 756 },
  { key: "prefectureCategory", to: Number.POSITIVE_INFINITY },
] as const;
type ColumnKey = (typeof COLUMNS)[number]["key"];
const columnAt = (y: number): ColumnKey =>
  COLUMNS.find((c) => y < c.to)?.key ?? "prefectureCategory";
/**
 * 字の欄。総務大臣届出の区分（「３（構）」の終わり）と届出先（「神奈川県」の始まり）は、位置が重なることがあるので、
 * 字の種類で分ける（都道府県の名前に、区分に使う字はない）
 */
function columnOf(g: PdfGlyph): ColumnKey {
  const key = columnAt(g.y);
  if (key !== "ministerCategory" && key !== "prefecture") return key;
  return /[１２３・（）主構]/.test(g.text) ? "ministerCategory" : "prefecture";
}

/** 見出しの行で、その位置から始まるはずの文字 */
const EXPECTED_HEADERS: [string, number][] = [
  ["氏名", 87],
  ["衆・参", 139],
  ["選挙区", 174],
  ["届出先選管", 483],
];
const HEADER_TOLERANCE = 6;
/** 表の行の間隔 */
const PITCH = 18.47;
/** まん中のずれを許す大きさ（行の高さに対する割合。行が1つ違うと、まん中は半行ずれる） */
const CENTER_TOLERANCE = 0.2;

const CATEGORY = /^([１２３](?:・[１２３])*)(?:（([主構])）)?$/;
const half = (s: string) =>
  s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

type Cells = Record<ColumnKey, PdfGlyph[]>;
interface TableRow {
  x: number;
  cells: Cells;
}

/** 欄の文字（折り返しは上の行から、行の中は y の順）。空白は除く */
function textOf(glyphs: readonly PdfGlyph[]): string {
  return [...glyphs]
    .sort((a, b) => (Math.abs(a.x - b.x) > 3 ? a.x - b.x : a.y - b.y))
    .map((g) => g.text)
    .join("")
    .replace(/[\s　]/g, "");
}

export function parseRelatedOrgList(pages: readonly PdfPage[]): {
  members: RelatedOrgMember[];
  problems: string[];
} {
  const members: RelatedOrgMember[] = [];
  const problems: string[] = [];
  let stated: { minister: number; prefecture: number } | null = null;

  for (const [i, page] of pages.entries()) {
    const pageNo = i + 1;
    if (!stated) {
      const m =
        /総務大臣届出：([0-9０-９]+)団体、都道府県選挙管理委員会届出：([0-9０-９]+)団体/.exec(
          textOf(page.glyphs),
        );
      if (m) stated = { minister: Number(half(m[1] ?? "")), prefecture: Number(half(m[2] ?? "")) };
    }
    const marks = page.glyphs
      .filter((g) => columnOf(g) === "chamber" && (g.text === "衆" || g.text === "参"))
      // 見出し「衆・参」の字は、表の本体より上（x が小さい）
      .filter((g) => g.x > HEADER_BOTTOM)
      .sort((a, b) => a.x - b.x);
    // 表のないページ（注意事項・外字の別添）。区分の字もないことを確かめる
    const body = page.glyphs.filter((g) => g.x > HEADER_BOTTOM);
    if (marks.length === 0) {
      if (body.some((g) => /^[１２３]$/.test(g.text) && columnOf(g).endsWith("Category")))
        if (hasHeader(page)) problems.push(`${pageNo}ページ：表があるのに、議員の行がない`);
      continue;
    }
    for (const [label, y] of EXPECTED_HEADERS)
      if (!headerAt(page, label, y))
        problems.push(
          `${pageNo}ページ：見出し「${label}」が ${y} の位置にない。名簿の表の形が変わったので、列の位置（COLUMNS）を確かめる`,
        );

    // 表の行：区分の字がある x の位置
    const rows: TableRow[] = [];
    for (const g of body
      .filter((x) => columnOf(x).endsWith("Category"))
      .sort((a, b) => a.x - b.x)) {
      const last = rows.at(-1);
      if (last && g.x - last.x < 3) continue;
      rows.push({ x: g.x, cells: emptyCells() });
    }
    // 団体名・届出先・区分の字を、いちばん近い行に入れる（団体名の折り返しは、行のまん中の上と下に分かれる）
    for (const g of body) {
      const key = columnOf(g);
      if (key === "name" || key === "chamber" || key === "district") continue;
      const row = rows.reduce<TableRow | null>(
        (best, r) => (!best || Math.abs(r.x - g.x) < Math.abs(best.x - g.x) ? r : best),
        null,
      );
      if (!row || Math.abs(row.x - g.x) > PITCH / 2)
        problems.push(`${pageNo}ページ：どの行のものか分からない字「${g.text}」がある`);
      else row.cells[key].push(g);
    }

    // 行の上と下の端：団体名が折り返している行は、その行数の分だけ高い。区分の字は、いつも行のまん中にある
    const edges = rows.map((r) => {
      const h = Math.max(lineCount(r.cells.ministerOrg), lineCount(r.cells.prefectureOrg), 1);
      return { top: r.x - (h * PITCH) / 2, bottom: r.x + (h * PITCH) / 2 };
    });

    let next = 0;
    for (const mark of marks) {
      const where = `${pageNo}ページの ${members.length + 1}人目`;
      const top = edges[next]?.top;
      if (top === undefined) {
        problems.push(`${where}：団体の行がない`);
        break;
      }
      // 衆・参の字がまん中に来る、最後の行
      const last = edges.findIndex(
        (e, k) => k >= next && Math.abs((top + e.bottom) / 2 - mark.x) <= PITCH * CENTER_TOLERANCE,
      );
      // 途中で行が離れていれば（五十音の見出しなど）、別の議員の行までまとめてしまっている
      const gap = edges
        .slice(next, last)
        .some((e, k) => Math.abs((edges[next + k + 1]?.top ?? 0) - e.bottom) > PITCH / 4);
      if (last < 0 || gap) {
        problems.push(`${where}：衆・参の字が、団体の行のまん中にない`);
        break;
      }
      const mine = rows.slice(next, last + 1);
      const bottom = edges[last]?.bottom ?? top;
      next = last + 1;
      const inBlock = body.filter((g) => g.x > top && g.x < bottom);
      const cell = (key: ColumnKey) => textOf(inBlock.filter((g) => columnOf(g) === key));
      // 氏名の欄のかっこ書き（届出上の氏名）は除く
      const name = cell("name").replace(/（.*$/, "");
      if (!name) problems.push(`${where}：氏名がない`);
      const orgs = mine.flatMap((r) => readRow(r, `${pageNo}ページ（${name}）`, problems));
      members.push({
        name,
        chamber: mark.text === "参" ? "参" : "衆",
        district: cell("district"),
        page: pageNo,
        orgs,
      });
    }
    if (next < rows.length)
      problems.push(`${pageNo}ページ：どの議員のものか分からない行が ${rows.length - next} ある`);
  }

  const all = members.flatMap((m) => m.orgs);
  const counted = {
    minister: all.filter((o) => o.prefecture === null).length,
    prefecture: all.filter((o) => o.prefecture !== null).length,
  };
  if (!stated)
    problems.push("表の題の下の団体数（総務大臣届出・都道府県選挙管理委員会届出）がない");
  else if (counted.minister !== stated.minister || counted.prefecture !== stated.prefecture)
    problems.push(
      `読んだ団体の数（総務大臣届出 ${counted.minister}・都道府県届出 ${counted.prefecture}）が、名簿に書かれた数（${stated.minister}・${stated.prefecture}）と合わない`,
    );
  return { members, problems };
}

/** 欄の中の行の数（団体名の折り返し） */
function lineCount(glyphs: readonly PdfGlyph[]): number {
  const xs = glyphs.map((g) => g.x).sort((a, b) => a - b);
  return xs.filter((x, i) => i === 0 || x - (xs[i - 1] ?? 0) > 3).length;
}

/** 見出しの下の端（x）。表の本体はこれより下 */
const HEADER_BOTTOM = 92;

const emptyCells = (): Cells =>
  Object.fromEntries(COLUMNS.map((c) => [c.key, [] as PdfGlyph[]])) as Cells;

/** 見出しの文字が、その位置から並んでいるか */
function headerAt(page: PdfPage, label: string, y: number): boolean {
  const glyphs = page.glyphs.filter((g) => g.x <= HEADER_BOTTOM);
  return glyphs.some((g) => {
    if (g.text !== label[0] || Math.abs(g.y - y) > HEADER_TOLERANCE) return false;
    const line = glyphs
      .filter((x) => Math.abs(x.x - g.x) < 3 && x.y >= g.y)
      .sort((a, b) => a.y - b.y);
    return line
      .map((x) => x.text)
      .join("")
      .startsWith(label);
  });
}
const hasHeader = (page: PdfPage) => EXPECTED_HEADERS.every(([l, y]) => headerAt(page, l, y));

/** 表の1行（総務大臣届出と都道府県届出の団体が、左と右に1つずつまで） */
function readRow(row: TableRow, where: string, problems: string[]): RelatedOrgRow[] {
  const out: RelatedOrgRow[] = [];
  for (const side of ["minister", "prefecture"] as const) {
    const name = textOf(row.cells[`${side}Org`]);
    const category = textOf(row.cells[`${side}Category`]);
    const prefecture = side === "prefecture" ? textOf(row.cells.prefecture) : null;
    if (!name && !category && !prefecture) continue;
    const m = CATEGORY.exec(category);
    if (!name || !m || prefecture === "") {
      problems.push(
        `${where}：団体の欄が読めない（届出先「${prefecture ?? "総務大臣"}」・団体名「${name}」・区分「${category}」）`,
      );
      continue;
    }
    out.push({
      name,
      prefecture,
      categories: half(m[1] ?? "").split("・") as RelatedOrgRow["categories"],
      role: m[2] === "主" ? "organizer" : m[2] === "構" ? "member" : null,
    });
  }
  return out;
}
