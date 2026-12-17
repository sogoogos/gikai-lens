/**
 * 総務省の政治資金収支報告書の定期公表のうち、「総務大臣届出の国会議員関係政治団体の収支報告書」の一覧（#78・決定事項31）。
 * 利用条件は PDL1.0。一覧は議員ごとに団体を並べ、団体ごとに報告書の PDF（紙をスキャンした画像）へリンクしている。
 *
 *   https://www.soumu.go.jp/senkyo/seiji_s/seijishikin/reports/SS20261127/SG/index.html
 *   表の列：氏名・公職の種類・国会議員関係政治団体名（PDF へのリンク）・国会議員関係政治団体の区分
 *   氏名と公職の種類は rowspan で、同じ議員の2つ目からの団体の行にはない
 *
 * 公表の回は、政治資金のページ（listUrl）に新しい順に並ぶ。定期公表は reports/SS{公表日}/ へのリンクで、
 * 「令和8年11月27日公表（令和7年分 定期公表）」のように書かれている（追加分 SA・解散分 SD・政党交付金 SK は使わない）
 */

export const SOUMU_FUNDS = {
  publisher: "総務省",
  licenseId: "pdl-1.0",
  /** 公表の回の一覧（定期公表・追加分・解散分などが新しい順に並ぶ） */
  listUrl: "https://www.soumu.go.jp/senkyo/seiji_s/seijishikin/",
  indexUrl: (publication: string) =>
    `https://www.soumu.go.jp/senkyo/seiji_s/seijishikin/reports/${publication}/SG/index.html`,
  /** 同じホストへの間隔（ミリ秒） */
  minIntervalMs: 3000,
} as const;

/** 定期公表の報告書・一覧の URL に入っている回（SS20261127）。なければ null */
export function publicationInUrl(url: string): string | null {
  return /\/(SS\d{8})\//.exec(url)?.[1] ?? null;
}

export interface FundsIndexRow {
  /** 氏名（一覧の書き方のまま。姓と名のあいだに空白） */
  name: string;
  /** 公職の種類（「衆議院議員」など） */
  office: string;
  orgName: string;
  pdfUrl: string;
  /** 国会議員関係政治団体の区分（「１」「２」「１・２」） */
  category: string;
}

export interface FundsIndex {
  /** 題名（「令和８年１１月２７日公表（令和７年分 定期公表）」） */
  title: string;
  /** 年分（西暦） */
  year: number;
  /** 公表日 */
  publishedOn: string;
  rows: FundsIndexRow[];
}

const text = (html: string) =>
  html
    .replace(/<br\s*\/?>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[\s　]+/g, " ")
    .trim();

/** 令和の年を西暦に */
const reiwa = (n: number) => 2018 + n;

export interface FundsPublication {
  /** 定期公表の回（SS と公表日。例 SS20261127） */
  publication: string;
  /** 「令和8年11月27日公表（令和7年分 定期公表）」 */
  title: string;
  /** 年分（西暦） */
  year: number;
  publishedOn: string;
}

/**
 * 政治資金のページから、定期公表の回を新しい順に読む。
 * 1つもないとき、読めない題名があるとき、読めなかった定期公表（SS）のリンクがあるときは止める（ページの作りが変わったとき。
 * 新しい回のリンクの形だけが違って、黙って古い回をいちばん新しいとみなさないように）
 */
export function parseFundsPublications(html: string): FundsPublication[] {
  const found = new Map<string, FundsPublication>();
  for (const a of html.matchAll(
    /<a\s[^>]*href="(?:[^"]*\/)?reports\/(SS\d{8})(?:\/(?:index\.html?)?|\.html?)?"[^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const publication = a[1] ?? "";
    const title = text(a[2] ?? "").normalize("NFKC");
    const t = /令和(\d+|元)年(\d+)月(\d+)日公表\(令和(\d+|元)年分定期公表\)/.exec(
      title.replace(/\s/g, ""),
    );
    if (!t) throw new Error(`定期公表の回の題名が読めません：${publication} ${title}`);
    const era = (v: string | undefined) => reiwa(v === "元" ? 1 : Number(v));
    const publishedOn = `${era(t[1])}-${String(t[2]).padStart(2, "0")}-${String(t[3]).padStart(2, "0")}`;
    if (publication !== `SS${publishedOn.replace(/-/g, "")}`)
      throw new Error(`定期公表の回と題名の公表日が違います：${publication} ${title}`);
    found.set(publication, { publication, title, year: era(t[4]), publishedOn });
  }
  if (found.size === 0) throw new Error("政治資金のページに定期公表の回がありません");
  const unread = [...html.matchAll(/href="[^"]*\b(SS\d{8})\b[^"]*"/gi)]
    .map((m) => m[1] ?? "")
    .filter((p) => !found.has(p));
  if (unread.length > 0)
    throw new Error(
      `政治資金のページに読めない定期公表のリンクがあります：${[...new Set(unread)].join("、")}`,
    );
  return [...found.values()].sort((a, b) => (a.publication < b.publication ? 1 : -1));
}

/** 一覧のページを読む。作りが違えば止める */
export function parseFundsIndex(html: string, baseUrl: string): FundsIndex {
  const titleCell = /<td id="title"[^>]*>([\s\S]*?)<\/td>/.exec(html)?.[1];
  if (!titleCell) throw new Error("定期公表の一覧に題名がありません");
  const title = text(titleCell.split(/<hr/i)[0] ?? "").normalize("NFKC");
  const t = /令和(\d+)年(\d+)月(\d+)日公表[（(]令和(\d+)年分/.exec(title.replace(/\s/g, ""));
  if (!t) throw new Error(`定期公表の一覧の題名が読めません：${title}`);
  const publishedOn = `${reiwa(Number(t[1]))}-${String(t[2]).padStart(2, "0")}-${String(t[3]).padStart(2, "0")}`;
  const year = reiwa(Number(t[4]));
  if (!/総務大臣届出の国会議員関係政治団体の収支報告書/.test(text(titleCell)))
    throw new Error("総務大臣届出の国会議員関係政治団体の一覧ではありません");

  const table = /<table[^>]*id="list"[^>]*>([\s\S]*?)<\/table>/.exec(html)?.[1];
  if (!table) throw new Error("定期公表の一覧に表がありません");
  const header = text(/<tr>([\s\S]*?)<\/tr>/.exec(table)?.[1] ?? "");
  if (!/氏名.*公職の種類.*国会議員関係政治団体名.*区分/.test(header))
    throw new Error(`定期公表の一覧の見出しが違います：${header}`);

  const rows: FundsIndexRow[] = [];
  let name = "";
  let office = "";
  for (const tr of table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const cells = [...(tr[1] ?? "").matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)];
    const link = /<a\s[^>]*href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/i;
    // 氏名・公職の種類のある行（4列）と、同じ議員の2つ目からの団体の行（2列）
    let orgCell: string | undefined;
    let category: string | undefined;
    if (cells.length === 4 && link.test(cells[2]?.[2] ?? "")) {
      name = text(cells[0]?.[2] ?? "");
      office = text(cells[1]?.[2] ?? "");
      orgCell = cells[2]?.[2];
      category = text(cells[3]?.[2] ?? "");
    } else if (cells.length === 2 && link.test(cells[0]?.[2] ?? "")) {
      orgCell = cells[0]?.[2];
      category = text(cells[1]?.[2] ?? "");
    } else continue; // 見出しの行・五十音の行
    const a = link.exec(orgCell ?? "");
    if (!a || name === "" || office === "") throw new Error("定期公表の一覧の行が読めません");
    rows.push({
      name,
      office,
      orgName: text(a[2] ?? ""),
      pdfUrl: new URL(a[1] ?? "", baseUrl).href,
      category: category ?? "",
    });
  }
  if (rows.length === 0) throw new Error("定期公表の一覧に団体がありません");
  return { title, year, publishedOn, rows };
}
