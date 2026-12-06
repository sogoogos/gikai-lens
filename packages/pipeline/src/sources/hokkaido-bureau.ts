/**
 * 北海道の総合振興局・振興局ごとの所管区域（町村）。
 * 公職選挙法 別表第一は北海道の町村を「北海道〇〇振興局管内」とまとめて書くので、その中身を道のページの表で補う。
 *
 * 出典：北海道「支庁とは？」の表「位置と所管区域」（北海道のサイトポリシーにより CC BY 4.0）。
 * 表は町村だけを挙げる（市は別表第一が名前で挙げている）。
 * 公職選挙法第13条第3項により、所管区域が後で変わっても小選挙区は従前の区域のまま。
 * そのため、表が確認済みのものから変わったら止めて、人が確かめる（REVIEWED_TABLE_SHA256）。
 */
import { createHash } from "node:crypto";
import { tableRowsByCaption } from "../util/html.ts";

export const HOKKAIDO_BUREAU = {
  url: "https://www.pref.hokkaido.lg.jp/ss/scs/shichou/sichoutowa.html",
  title: "支庁とは？（表「位置と所管区域」）",
  publisher: "北海道",
  licenseId: "cc-by-4.0",
  policyUrl: "https://www.pref.hokkaido.lg.jp/site-info/sitepolicy.html",
} as const;

/** 確認済みの表（局の名前と町村の並び）のハッシュ。tableDigest の値（2026-12-06 確認。ページの更新日 2021-03-10） */
export const REVIEWED_TABLE_SHA256 =
  "dbff1de093c53908fe5cf2952c2367c65ddde806b5766044bcd395302e14fe9e";

export interface BureauRow {
  /** 局の名前（例「石狩振興局」） */
  name: string;
  /** 位置（例「札幌市」） */
  seat: string;
  /** 地域名（例「石狩地域」） */
  region: string;
  /** 所管区域の町村（郡名付きのものもある。例「古宇郡泊村」） */
  municipalities: string[];
}

export function parseBureauTable(html: string): BureauRow[] {
  return tableRowsByCaption(html, "位置と所管区域").map((cells) => {
    const [name = "", seat = "", region = "", list = ""] = cells;
    if (cells.length !== 4 || !/(総合)?振興局$/.test(name))
      throw new Error(`「位置と所管区域」の行を読めません: ${cells.join(" | ")}`);
    const municipalities = list
      .split("、")
      .map((s) => s.trim())
      .filter((s) => s !== "");
    for (const m of municipalities)
      if (!/^[^\s、]+[町村]$/.test(m)) throw new Error(`町村名ではありません: ${name}「${m}」`);
    return { name, seat, region, municipalities };
  });
}

/** ページの更新日（<time datetime="YYYY-MM-DD">）。見つからなければ null */
export function pageUpdatedOn(html: string): string | null {
  const m =
    /class="[^"]*(?:update|uppate)-date[^"]*"[^>]*>[\s\S]*?<time[^>]*datetime="(\d{4}-\d{2}-\d{2})"/i.exec(
      html,
    );
  return m?.[1] ?? null;
}

/** 表の中身（局の名前と町村の並び）のハッシュ。ページの他の部分の変更には左右されない */
export function tableDigest(rows: BureauRow[]): string {
  const canonical = JSON.stringify(rows.map((r) => [r.name, r.municipalities]));
  return createHash("sha256").update(canonical).digest("hex");
}
