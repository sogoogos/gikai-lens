/**
 * e-Gov 法令 API（v2）。法令の条文は著作権の対象外（著作権法第13条）。
 * サイトの利用条件は公共データ利用規約（第1.0版）。
 */

export const EGOV_LAW = {
  apiBase: "https://laws.e-gov.go.jp/api/2/law_data/",
  revisionsBase: "https://laws.e-gov.go.jp/api/2/law_revisions/",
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

/** 法令の一部（別表・条）だけを、指定した版で取得する URL。elm の例：AppdxTable[1]（1番目の別表）、MainProvision-Article_4（本則第4条） */
export function lawElementUrl(revisionId: string, elm: string): string {
  return `${EGOV_LAW.apiBase}${revisionId}?law_full_text_format=json&elm=${encodeURIComponent(elm)}`;
}

/** 改正の履歴（版の一覧）の URL */
export function lawRevisionsUrl(lawId: string): string {
  return `${EGOV_LAW.revisionsBase}${lawId}`;
}

export interface LawRevision {
  law_revision_id: string;
  amendment_enforcement_date: string | null;
  amendment_law_title: string | null;
  /** 例「令和四年法律第八十九号」 */
  amendment_law_num: string | null;
  /** CurrentEnforced（施行中）・PreviousEnforced（過去）・UnEnforced（施行前） */
  current_revision_status: string;
}

export interface ContentSince {
  /** 今の内容になった版（その版の改正法で今の内容になった） */
  since: LawRevision;
  /** 取得できるいちばん古い版まで同じだった（それより前は分からない） */
  reachedOldest: boolean;
  /** 施行前の版のうち、内容が変わるもの（改定が決まっている） */
  upcoming: LawRevision[];
  /** 読めなかった版（違う内容として扱った）。あれば、since は本当の改正より新しいかもしれない */
  unreadable: LawRevision[];
}

/**
 * 法令の一部（別表など）が、いつの改正で今の内容になったかを調べる。
 * 施行中の版から古い版へさかのぼり、内容が同じ間は続ける。最後に同じだった版が「今の内容の始まり」。
 * @param revisions 改正の履歴（新しい順。e-Gov の law_revisions の順）
 * @param load 版ごとの内容（比べられる形の文字列）。読めない版は違う内容として扱う
 */
export async function contentSince(
  revisions: LawRevision[],
  load: (revisionId: string) => Promise<string>,
): Promise<ContentSince> {
  const currentIdx = revisions.findIndex((r) => r.current_revision_status === "CurrentEnforced");
  const current = revisions[currentIdx];
  if (!current) throw new Error("施行中の版がありません");
  // 施行済みの版は施行日の新しい順に並んでいること（施行前の版は施行日が未定のことがある）
  const enforced = revisions.slice(currentIdx);
  for (let i = 1; i < enforced.length; i++) {
    const [prev, cur] = [enforced[i - 1], enforced[i]];
    if ((cur?.amendment_enforcement_date ?? "") > (prev?.amendment_enforcement_date ?? ""))
      throw new Error(`改正の履歴が新しい順になっていません: ${cur?.law_revision_id}`);
  }
  const unreadable: LawRevision[] = [];
  const safeLoad = (r: LawRevision) =>
    load(r.law_revision_id).catch((e: unknown) => {
      unreadable.push(r);
      return `読めない版: ${String(e)}`;
    });
  const now = await load(current.law_revision_id);

  let since = current;
  let reachedOldest = true;
  for (const r of revisions.slice(currentIdx + 1)) {
    if ((await safeLoad(r)) !== now) {
      reachedOldest = false;
      break;
    }
    since = r;
  }
  const upcoming: LawRevision[] = [];
  for (const r of revisions.slice(0, currentIdx)) {
    if (r.current_revision_status !== "UnEnforced") continue;
    if ((await safeLoad(r)) !== now) upcoming.push(r);
  }
  return { since, reachedOldest, upcoming, unreadable };
}

export interface ContentInUse extends ContentSince {
  /** 使う版の内容（load の結果） */
  content: string;
  /** 施行されたが、まだ使われていない改正の版（新しい順）。なければ空で、施行中の版をそのまま使う */
  waiting: LawRevision[];
}

/**
 * 法令の一部（別表など）の、いま使われている内容（#158）。施行中の版の内容にした改正が、まだ使われていない
 * （初めて使われる選挙を待っている）と登録してあれば、その改正の1つ前の版を使う。since は、使う内容になった改正
 * @param isWaiting その改正法の番号が、まだ使われていないと登録してあるか
 */
export async function contentInUse(
  revisions: LawRevision[],
  load: (revisionId: string) => Promise<string>,
  isWaiting: (lawNum: string | null) => boolean,
): Promise<ContentInUse> {
  const first = await contentSince(revisions, load);
  const waiting: LawRevision[] = [];
  let now = first;
  let list = revisions;
  while (isWaiting(now.since.amendment_law_num)) {
    waiting.push(now.since);
    const [before, ...older] = list.slice(list.indexOf(now.since) + 1);
    if (!before) throw new Error(`${now.since.law_revision_id} の1つ前の版がありません`);
    list = [{ ...before, current_revision_status: "CurrentEnforced" }, ...older];
    now = await contentSince(list, load);
  }
  // 待ちの改正のあとに、同じ部分を変える別の改正が施行されると、さかのぼりがそこで止まり、待ちの改正の内容が入った版を
  // 使ってしまう。選挙の前に新しい区割りを載せないよう、戻れていない待ちの改正があれば止める
  const reverted = new Set(waiting.map((w) => w.amendment_law_num));
  const buried = revisions.find(
    (r) =>
      r.current_revision_status !== "UnEnforced" &&
      isWaiting(r.amendment_law_num) &&
      !reverted.has(r.amendment_law_num),
  );
  if (buried)
    throw new Error(
      `「待ち」で登録した ${buried.amendment_law_title}（${buried.amendment_law_num}）の前の版に戻れない。あとから施行された ${now.since.amendment_law_title}（${now.since.amendment_law_num}）も同じ部分を変えているなら、その改正も「待ち」で登録する。この部分を変えていない改正なら、登録を外す`,
    );
  const current = list.find((r) => r.current_revision_status === "CurrentEnforced");
  return {
    since: now.since,
    reachedOldest: now.reachedOldest,
    unreadable: [...new Set([...first.unreadable, ...now.unreadable])],
    // 施行前の改正で変わるかは、施行中の版と比べる
    upcoming: first.upcoming,
    content: await load(current?.law_revision_id ?? ""),
    waiting,
  };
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

/** 本則の条（附則の同じ番号の条と区別する） */
export function mainProvisionArticle(root: LawNode, num: string): LawNode {
  const main = root.tag === "MainProvision" ? root : [...findAll(root, "MainProvision")][0];
  const article = main && [...findAll(main, "Article")].find((a) => a.attr?.Num === num);
  if (!article) throw new Error(`本則の第${num}条が見つかりません`);
  return article;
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
