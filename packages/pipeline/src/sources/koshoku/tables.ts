/**
 * 公職選挙法の別表を読む。
 *   別表第一：衆議院小選挙区の区域（第十三条関係）
 *   別表第二：衆議院比例代表の選挙区（ブロック）と議員数
 *   別表第三：参議院選挙区と議員数
 */
import { findAll, type LawNode, textOf } from "../egov-law.ts";

export const KOSHOKU_LAW_ID = "325AC1000000100";

/** 都道府県（JIS X 0401）。名前は郵便番号データの都道府県名と照合して確かめる（build-districts） */
export const PREFECTURES: readonly { code: string; name: string; slug: string }[] = [
  ["01", "北海道", "hokkaido"],
  ["02", "青森県", "aomori"],
  ["03", "岩手県", "iwate"],
  ["04", "宮城県", "miyagi"],
  ["05", "秋田県", "akita"],
  ["06", "山形県", "yamagata"],
  ["07", "福島県", "fukushima"],
  ["08", "茨城県", "ibaraki"],
  ["09", "栃木県", "tochigi"],
  ["10", "群馬県", "gunma"],
  ["11", "埼玉県", "saitama"],
  ["12", "千葉県", "chiba"],
  ["13", "東京都", "tokyo"],
  ["14", "神奈川県", "kanagawa"],
  ["15", "新潟県", "niigata"],
  ["16", "富山県", "toyama"],
  ["17", "石川県", "ishikawa"],
  ["18", "福井県", "fukui"],
  ["19", "山梨県", "yamanashi"],
  ["20", "長野県", "nagano"],
  ["21", "岐阜県", "gifu"],
  ["22", "静岡県", "shizuoka"],
  ["23", "愛知県", "aichi"],
  ["24", "三重県", "mie"],
  ["25", "滋賀県", "shiga"],
  ["26", "京都府", "kyoto"],
  ["27", "大阪府", "osaka"],
  ["28", "兵庫県", "hyogo"],
  ["29", "奈良県", "nara"],
  ["30", "和歌山県", "wakayama"],
  ["31", "鳥取県", "tottori"],
  ["32", "島根県", "shimane"],
  ["33", "岡山県", "okayama"],
  ["34", "広島県", "hiroshima"],
  ["35", "山口県", "yamaguchi"],
  ["36", "徳島県", "tokushima"],
  ["37", "香川県", "kagawa"],
  ["38", "愛媛県", "ehime"],
  ["39", "高知県", "kochi"],
  ["40", "福岡県", "fukuoka"],
  ["41", "佐賀県", "saga"],
  ["42", "長崎県", "nagasaki"],
  ["43", "熊本県", "kumamoto"],
  ["44", "大分県", "oita"],
  ["45", "宮崎県", "miyazaki"],
  ["46", "鹿児島県", "kagoshima"],
  ["47", "沖縄県", "okinawa"],
].map(([code, name, slug]) => ({
  code: code as string,
  name: name as string,
  slug: slug as string,
}));

const PREF_BY_NAME = new Map(PREFECTURES.map((p) => [p.name, p]));

export function prefByName(name: string) {
  const p = PREF_BY_NAME.get(name);
  if (!p) throw new Error(`都道府県名ではありません: ${name}`);
  return p;
}

const DIGITS: Record<string, number> = {
  〇: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/** 漢数字（九千九百九十九まで）を数に。「二十三」→23、「百五」→105 */
export function kanjiNumber(s: string): number {
  if (!/^[〇一二三四五六七八九十百千]+$/.test(s)) throw new Error(`漢数字ではありません: ${s}`);
  let total = 0;
  let digit = 0;
  for (const ch of s) {
    const unit = ch === "千" ? 1000 : ch === "百" ? 100 : ch === "十" ? 10 : 0;
    if (unit > 0) {
      total += (digit || 1) * unit;
      digit = 0;
    } else digit = DIGITS[ch] ?? 0;
  }
  return total + digit;
}

function rowsOf(table: LawNode): string[][] {
  return [...findAll(table, "TableRow")].map((r) =>
    r.children
      .filter((c): c is LawNode => typeof c !== "string")
      .map((c) => textOf(c).replace(/[\s　]/g, "")),
  );
}

export interface PrBlockRow {
  name: string;
  seats: number;
  prefNames: string[];
}

/** 別表第二：ブロック名と議員数の行のあとに、そのブロックの都道府県の行が続く（北海道・東京都はブロック名＝都道府県名） */
export function parsePrBlocks(table: LawNode): PrBlockRow[] {
  const blocks: PrBlockRow[] = [];
  for (const [name = "", seats = ""] of rowsOf(table)) {
    if (name === "選挙区") continue;
    if (seats !== "") {
      const block: PrBlockRow = {
        name,
        seats: kanjiNumber(seats.replace(/人$/, "")),
        prefNames: [],
      };
      if (PREF_BY_NAME.has(name)) block.prefNames.push(name);
      blocks.push(block);
    } else {
      const last = blocks.at(-1);
      if (!last || !PREF_BY_NAME.has(name)) throw new Error(`別表第二の行を読めません: ${name}`);
      last.prefNames.push(name);
    }
  }
  return blocks;
}

export interface CouncillorDistrictRow {
  name: string;
  /** 議員数（2回の通常選挙の合計。1回の選挙で選ぶのはその半数） */
  seats: number;
  prefNames: string[];
}

/** 別表第三：選挙区と議員数。合区は「鳥取県及び島根県」 */
export function parseCouncillorDistricts(table: LawNode): CouncillorDistrictRow[] {
  return rowsOf(table)
    .filter(([name]) => name !== "選挙区")
    .map(([name = "", seats = ""]) => {
      const prefNames = name.split("及び");
      for (const p of prefNames) prefByName(p);
      return { name, seats: kanjiNumber(seats.replace(/人$/, "")), prefNames };
    });
}

/** 別表第一の区域の記述（入れ子。子は親の一部を表す） */
export interface AreaNode {
  text: string;
  children: AreaNode[];
}

export interface SingleMemberRow {
  prefName: string;
  number: number;
  areas: AreaNode[];
}

const LEVELS: Record<string, number> = {
  Item: 0,
  Subitem1: 1,
  Subitem2: 2,
  Subitem3: 3,
  Subitem4: 4,
  Subitem5: 5,
};

function flatten(node: LawNode, out: { level: number; text: string }[]): void {
  const level = LEVELS[node.tag];
  if (level !== undefined) {
    const text = node.children
      .filter((c): c is LawNode => typeof c !== "string" && c.tag.endsWith("Sentence"))
      .map(textOf)
      .join("")
      .trim();
    out.push({ level, text });
  }
  for (const c of node.children) {
    if (typeof c === "string") continue;
    if (c.tag.endsWith("Sentence") || c.tag.endsWith("Title")) continue;
    flatten(c, out);
  }
}

/**
 * 別表第一：「都道府県名」「第N区」「区域…」の順に項目が並ぶ。
 * 都道府県名は XML 上の階層が一定でない（前の項目の子になっていることがある）ため、名前で見分ける。
 */
export function parseSingleMemberDistricts(table: LawNode): SingleMemberRow[] {
  const lines: { level: number; text: string }[] = [];
  for (const c of table.children) if (typeof c !== "string") flatten(c, lines);

  const rows: SingleMemberRow[] = [];
  let pref: string | null = null;
  let stack: AreaNode[] = [];
  for (const { level, text } of lines) {
    if (text === "" || text.startsWith("この表中")) continue;
    if (PREF_BY_NAME.has(text)) {
      pref = text;
      stack = [];
      continue;
    }
    const m = level === 0 ? /^第([一二三四五六七八九十]+)区$/.exec(text) : null;
    if (m?.[1]) {
      if (!pref) throw new Error(`都道府県の前に選挙区があります: ${text}`);
      rows.push({ prefName: pref, number: kanjiNumber(m[1]), areas: [] });
      stack = [];
      continue;
    }
    const row = rows.at(-1);
    if (!row) throw new Error(`選挙区の前に区域があります: ${text}`);
    const node: AreaNode = { text, children: [] };
    if (level === 0) row.areas.push(node);
    else {
      const parent = stack[level - 1];
      if (!parent)
        throw new Error(`区域の階層が飛んでいます: ${row.prefName}第${row.number}区 ${text}`);
      parent.children.push(node);
    }
    stack = [...stack.slice(0, level), node];
  }
  return rows;
}

export interface ChamberSeats {
  shugiin: { total: number; singleMember: number; pr: number };
  sangiin: { total: number; pr: number; prefectural: number };
}

const N = "([〇一二三四五六七八九十百千]+)";

/** 第四条（議員の定数）の第一項（衆議院）・第二項（参議院）を読む */
export function parseSeatsArticle(article: LawNode): ChamberSeats {
  const paragraphs = [...findAll(article, "Paragraph")].map((p) =>
    textOf(p).replace(/[\s　]/g, ""),
  );
  const shu = new RegExp(
    `衆議院議員の定数は、${N}人とし、そのうち、${N}人を小選挙区選出議員、${N}人を比例代表選出議員とする`,
  );
  const san = new RegExp(
    `参議院議員の定数は${N}人とし、そのうち、${N}人を比例代表選出議員、${N}人を選挙区選出議員とする`,
  );
  const m1 = paragraphs.map((p) => shu.exec(p)).find((m) => m);
  const m2 = paragraphs.map((p) => san.exec(p)).find((m) => m);
  if (!m1 || !m2) throw new Error("第四条（議員の定数）を読めません");
  const k = (m: RegExpExecArray, i: number) => kanjiNumber(m[i] ?? "");
  return {
    shugiin: { total: k(m1, 1), singleMember: k(m1, 2), pr: k(m1, 3) },
    sangiin: { total: k(m2, 1), pr: k(m2, 2), prefectural: k(m2, 3) },
  };
}
