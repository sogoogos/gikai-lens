/**
 * e-Gov 法令 API（v2）。法令の条文は著作権の対象外（著作権法第13条）。
 * サイトの利用条件は公共データ利用規約（第1.0版）。
 */

export const EGOV_LAW = {
  apiBase: "https://laws.e-gov.go.jp/api/2/law_data/",
  pageBase: "https://laws.e-gov.go.jp/law/",
  publisher: "デジタル庁（e-Gov 法令検索）",
} as const;

export interface LawNode {
  tag: string;
  attr?: Record<string, string> | null;
  children: (LawNode | string)[];
}

export interface LawData {
  law_info: { law_id: string; law_num: string };
  revision_info: {
    law_revision_id: string;
    law_title: string;
    amendment_enforcement_date: string | null;
    updated: string;
  };
  law_full_text: LawNode;
}

/** 法令本文を JSON で取得する URL（その日に施行されている版） */
export function lawDataUrl(lawId: string): string {
  return `${EGOV_LAW.apiBase}${lawId}?law_full_text_format=json`;
}

/** 人が読むための法令ページの URL（出典として表示する） */
export function lawPageUrl(lawId: string): string {
  return `${EGOV_LAW.pageBase}${lawId}`;
}

export function* findAll(node: LawNode | string, tag: string): Generator<LawNode> {
  if (typeof node === "string") return;
  if (node.tag === tag) yield node;
  for (const c of node.children) yield* findAll(c, tag);
}

export function textOf(node: LawNode | string): string {
  if (typeof node === "string") return node;
  return node.children.map(textOf).join("");
}

/** 別表（AppdxTable）を題名で探す */
export function appendixTable(root: LawNode, title: string): LawNode {
  for (const t of findAll(root, "AppdxTable")) {
    const head = t.children.find(
      (c): c is LawNode => typeof c !== "string" && c.tag === "AppdxTableTitle",
    );
    if (head && textOf(head).trim() === title) return t;
  }
  throw new Error(`${title} が見つかりません`);
}
