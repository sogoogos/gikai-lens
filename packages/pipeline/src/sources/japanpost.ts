/**
 * 日本郵便 郵便番号データ（UTF-8 版、1郵便番号1行）の読み込み。
 * 利用条件：「郵便番号データに限っては日本郵便株式会社は著作権を主張しません。自由に配布していただいて結構です。」
 * 説明：https://www.post.japanpost.jp/service/search/zipcode/download/utf-readme.html
 */
import { parseCsv } from "../util/csv.ts";

export const JAPANPOST = {
  zipUrl: "https://www.post.japanpost.jp/service/search/zipcode/download/utf/zip/utf_ken_all.zip",
  readmeUrl: "https://www.post.japanpost.jp/service/search/zipcode/download/utf-readme.html",
  title: "郵便番号データ（1レコード1行、UTF-8形式）",
  publisher: "日本郵便株式会社",
} as const;

/**
 * 町域の種類。
 * - named：町域名がある
 * - other：「以下に掲載がない場合」（その市区町村で、ほかに載っていない町域すべて）
 * - banchi：「○○町の次に番地がくる場合」（町域名がなく番地が続く住所）
 * - whole：「○○町一円」（町域名がない市区町村の全域）
 */
export type TownKind = "named" | "other" | "banchi" | "whole";

export interface JapanPostTown {
  postalCode: string;
  /** 全国地方公共団体コード（JIS X 0402。検査数字なしの5桁） */
  municipalityCode: string;
  prefCode: string;
  prefName: string;
  municipalityName: string;
  /** 町域名（原文のまま） */
  townRaw: string;
  /** 括弧の注記を除いた町域名。kind が named 以外なら "" */
  town: string;
  /** 括弧内の注記（丁目・番地の範囲、ビル名の階など） */
  townNote: string | null;
  kind: TownKind;
  townKana: string;
  /** 一町域が二以上の郵便番号で表される */
  multiPostal: boolean;
  /** 小字ごとに番地が起番されている */
  koaza: boolean;
  /** 丁目を有する */
  chome: boolean;
  /** 一つの郵便番号で二以上の町域を表す */
  multiTown: boolean;
}

const COLUMNS = 15;

export function classifyTown(
  townRaw: string,
  municipalityName: string,
): { kind: TownKind; town: string; townNote: string | null } {
  if (townRaw === "以下に掲載がない場合") return { kind: "other", town: "", townNote: null };
  if (townRaw.endsWith("の次に番地がくる場合")) return { kind: "banchi", town: "", townNote: null };
  if (townRaw.endsWith("一円")) {
    const head = townRaw.slice(0, -2);
    if (head !== "" && municipalityName.endsWith(head))
      return { kind: "whole", town: "", townNote: null };
  }
  const open = townRaw.indexOf("（");
  if (open < 0) return { kind: "named", town: townRaw, townNote: null };
  const close = townRaw.lastIndexOf("）");
  const note = townRaw.slice(open + 1, close > open ? close : undefined);
  return { kind: "named", town: townRaw.slice(0, open), townNote: note };
}

export function parseUtfKenAll(text: string): JapanPostTown[] {
  const rows = parseCsv(text);
  const out: JapanPostTown[] = [];
  rows.forEach((r, i) => {
    if (r.length === 1 && r[0] === "") return;
    if (r.length !== COLUMNS)
      throw new Error(`${i + 1}行目：列の数が ${r.length}（${COLUMNS} のはず）`);
    const [code, , postal, , , townKana, pref, city, townRaw, f1, f2, f3, f4, update] = r as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    if (!/^\d{5}$/.test(code)) throw new Error(`${i + 1}行目：地方公共団体コードが不正（${code}）`);
    if (!/^\d{7}$/.test(postal)) throw new Error(`${i + 1}行目：郵便番号が不正（${postal}）`);
    // 「2」は廃止データのみで使う。全件データには出ないはずだが、出たら除く
    if (update === "2") return;
    const t = classifyTown(townRaw, city);
    out.push({
      postalCode: postal,
      municipalityCode: code,
      prefCode: code.slice(0, 2),
      prefName: pref,
      municipalityName: city,
      townRaw,
      ...t,
      townKana,
      multiPostal: f1 === "1",
      koaza: f2 === "1",
      chome: f3 === "1",
      multiTown: f4 === "1",
    });
  });
  return out;
}
