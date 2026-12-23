/**
 * 総務省の政治団体名簿「現職国会議員の資金管理団体一覧」（docs/plan.md の決定事項31）。利用条件は PDL1.0。
 * 名簿のページ（なるほど！政治資金 政治団体名簿）からリンクの名前で PDF を見つけて読む。
 *
 * PDF は横長の表を回転して置いたもので、文字は縦に並ぶ：表の1行（議員1人）が x の位置1つ、
 * 行の中の欄は y の方向（小さい y から読む）。列は罫線で区切られていて、列を区切る文字はないので、
 * 列の境目は決まった位置で持ち、見出しの位置が変わっていたら読まずに止める（翌年の名簿で形が変わったときに読み違えないように）。
 */
import type { PdfGlyph, PdfPage } from "../util/pdf.ts";
import { UNREADABLE } from "../util/pdf.ts";

export const FUND_ORG_LIST = {
  /** 名簿のページ */
  pageUrl: "https://www.soumu.go.jp/senkyo/seiji_s/naruhodo04.html",
  /** 資金管理団体の一覧へのリンクの名前（「令和8年3月31日時点における現職国会議員に係る資金管理団体」） */
  linkLabel: /現職国会議員に係る資金管理団体$/,
  publisher: "総務省",
} as const;

/**
 * 名簿のページから、一覧の PDF へのリンクを見つける（同じ名前のリンクが1つだけのとき）。
 * 既定は資金管理団体の一覧。国会議員関係政治団体の一覧（soumu-related-orgs.ts）は、リンクの名前を渡す
 */
export function findFundOrgListLink(
  html: string,
  baseUrl: string,
  linkLabel: RegExp = FUND_ORG_LIST.linkLabel,
  what = "資金管理団体の一覧",
): { url: string; label: string } {
  const hits: { url: string; label: string }[] = [];
  for (const m of html.matchAll(/<a\s[^>]*href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = (m[2] ?? "")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, "")
      .trim();
    if (linkLabel.test(label)) hits.push({ url: new URL(m[1] ?? "", baseUrl).href, label });
  }
  const urls = new Set(hits.map((h) => h.url));
  if (urls.size !== 1)
    throw new Error(`名簿のページに、${what}へのリンクが ${urls.size} 個ある（1つのはず）`);
  const [hit] = hits;
  if (!hit) throw new Error(`${what}へのリンクがない`);
  return hit;
}

/** 名簿の1行 */
export interface FundOrgRow {
  /** 氏名（衆議院・参議院のサイトの議員一覧の表記。外字は UNREADABLE か ●） */
  name: string;
  chamber: "衆" | "参";
  /** 選挙区（衆議院の小選挙区は「岡山１」、比例代表はブロック名「近畿」「東京都」など） */
  district: string;
  /** 総務大臣届出の団体名 */
  ministerOrg: string | null;
  /** 都道府県選挙管理委員会届出の、届出先（「岡山県」）と団体名 */
  prefectureOrg: { prefecture: string; name: string } | null;
  /** PDF のページ（1から） */
  page: number;
}

/**
 * 列の境目（行の中の位置 y。小さい y から読む）。令和8年3月31日時点の名簿で確かめた位置。
 * 見出しが EXPECTED_HEADERS の位置（±HEADER_TOLERANCE）になければ止める
 */
const COLUMNS = [
  { key: "name", to: 175 },
  { key: "chamber", to: 215 },
  { key: "district", to: 293 },
  { key: "ministerOrg", to: 508 },
  { key: "prefecture", to: 565 },
  { key: "prefectureOrg", to: Number.POSITIVE_INFINITY },
] as const;
type ColumnKey = (typeof COLUMNS)[number]["key"];

const EXPECTED_HEADERS: [string, number][] = [
  ["氏名", 98],
  ["衆・参", 183],
  ["選挙区", 244],
  ["届出先選管", 512],
];
const HEADER_TOLERANCE = 15;

function columnOf(y: number): ColumnKey {
  for (const c of COLUMNS) if (y < c.to) return c.key;
  return "prefectureOrg";
}

/** 行（x の位置）ごとに、欄（y で区切ったひとつながりの文字）に分ける */
interface Line {
  x: number;
  segments: { y: number; text: string }[];
}

function linesOf(glyphs: PdfGlyph[]): Line[] {
  const byX = new Map<number, PdfGlyph[]>();
  for (const g of glyphs) {
    const x = Math.round(g.x);
    byX.set(x, [...(byX.get(x) ?? []), g]);
  }
  return [...byX.entries()]
    .sort(([a], [b]) => a - b)
    .map(([x, gs]) => {
      const segments: { y: number; text: string; end: number }[] = [];
      for (const g of [...gs].sort((a, b) => a.y - b.y)) {
        const last = segments.at(-1);
        if (last && g.y - last.end < g.size * 1.6) {
          last.text += g.text;
          last.end = g.y;
        } else segments.push({ y: g.y, text: g.text, end: g.y });
      }
      return { x, segments: segments.map(({ y, text }) => ({ y, text })) };
    });
}

/** 名簿の PDF の各ページを読み、議員ごとの行にする */
export function parseFundOrgList(pages: PdfPage[]): { rows: FundOrgRow[]; problems: string[] } {
  const rows: FundOrgRow[] = [];
  const problems: string[] = [];
  let stated: { minister: number; prefecture: number } | null = null;
  pages.forEach((page, i) => {
    const lines = linesOf(page.glyphs);
    const headerSegs = lines.flatMap((l) => l.segments);
    // 表の題の下の団体数（「総務大臣届出：２９０団体、都道府県選挙管理委員会届出：３０７団体」）
    for (const l of lines) {
      const m =
        /総務大臣届出：([0-9０-９]+)団体、?都道府県選挙管理委員会届出：([0-9０-９]+)団体/.exec(
          l.segments.map((s) => s.text).join(""),
        );
      if (m) stated = { minister: toNumber(m[1] ?? ""), prefecture: toNumber(m[2] ?? "") };
    }
    // 衆・参の欄に「衆」「参」がある行が、議員1人の行。ほかの行（届出上の氏名・折り返し）は近い行に付ける
    const anchors = lines.filter((l) =>
      l.segments.some((s) => columnOf(s.y) === "chamber" && (s.text === "衆" || s.text === "参")),
    );
    if (anchors.length === 0) return; // 注意事項だけのページ
    // 見出しの位置を確かめる（表のあるページには同じ見出しがある）
    for (const [label, y] of EXPECTED_HEADERS) {
      const seg = headerSegs.find((s) => s.text === label);
      if (!seg || Math.abs(seg.y - y) > HEADER_TOLERANCE)
        problems.push(
          `${i + 1}ページ：見出し「${label}」が ${seg ? Math.round(seg.y) : "ない"}（${y} のはず）。名簿の表の形が変わったので、列の位置（COLUMNS）を確かめる`,
        );
    }
    const groups = new Map<Line, Line[]>(anchors.map((a) => [a, []]));
    for (const l of lines) {
      if (anchors.includes(l)) continue;
      const nearest = anchors.reduce<Line | null>(
        (best, a) => (!best || Math.abs(a.x - l.x) < Math.abs(best.x - l.x) ? a : best),
        null,
      );
      // 見出し・五十音の見出し（【あ】）・注記は、どの議員の行にも近くない
      if (nearest && Math.abs(nearest.x - l.x) <= 12) groups.get(nearest)?.push(l);
    }
    for (const [anchor, extra] of groups) {
      const all = [anchor, ...extra].sort((a, b) => a.x - b.x);
      const cell = (key: ColumnKey) =>
        all
          .flatMap((l) => l.segments.filter((s) => columnOf(s.y) === key).map((s) => s.text))
          .filter((t) => t !== "");
      // 氏名の欄：かっこ書き（届出上の氏名）は除く
      const name = cell("name").filter((t) => !/^（.*）$/.test(t));
      const chamber = cell("chamber").join("");
      const district = cell("district").join("・");
      const ministerOrg = cell("ministerOrg").join("");
      const prefecture = cell("prefecture").join("");
      const prefectureOrg = cell("prefectureOrg").join("");
      const where = `${i + 1}ページ（${name.join("")}）`;
      if (name.length !== 1) problems.push(`${where}：氏名が ${name.length} つある`);
      if (chamber !== "衆" && chamber !== "参") problems.push(`${where}：衆・参が「${chamber}」`);
      if (!ministerOrg === !prefectureOrg)
        problems.push(`${where}：総務大臣届出と都道府県届出の団体名が、どちらか1つでない`);
      if (!prefectureOrg !== !prefecture)
        problems.push(`${where}：都道府県届出の届出先と団体名がそろっていない`);
      rows.push({
        name: name[0] ?? "",
        chamber: chamber === "参" ? "参" : "衆",
        district,
        ministerOrg: ministerOrg || null,
        prefectureOrg: prefectureOrg ? { prefecture, name: prefectureOrg } : null,
        page: i + 1,
      });
    }
  });
  // 読んだ行の数が、表の題の下の団体数と合うか
  const counted = {
    minister: rows.filter((r) => r.ministerOrg).length,
    prefecture: rows.filter((r) => r.prefectureOrg).length,
  };
  // forEach の中で書き換えるので、型の絞り込みが効かない。ここで型を戻す
  const s = stated as { minister: number; prefecture: number } | null;
  if (!s) problems.push("表の題の下の団体数（総務大臣届出・都道府県選挙管理委員会届出）がない");
  else if (counted.minister !== s.minister || counted.prefecture !== s.prefecture)
    problems.push(
      `読んだ団体の数（総務大臣届出 ${counted.minister}・都道府県届出 ${counted.prefecture}）が、名簿に書かれた数（${s.minister}・${s.prefecture}）と合わない`,
    );
  return { rows, problems };
}

function toNumber(s: string): number {
  return Number(s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
}

/** 字体の違い（名簿と衆議院のサイトで書き方が違うことがある字）。照合のときだけそろえる */
const VARIANTS: Record<string, string> = { 髙: "高", 﨑: "崎", 德: "徳", 濵: "浜", ッ: "ツ" };

/** 氏名の照合用にそろえる：NFKC（互換用の漢字 U+FA1B「福」など）、空白を除く、字体の違い */
export function normalizeName(name: string): string {
  return [...name.normalize("NFKC").replace(/[\s　]/g, "")]
    .map((ch) => VARIANTS[ch] ?? ch)
    .join("");
}

const isUnreadable = (ch: string) => ch === UNREADABLE || ch === "●";

/** 氏名の照合：外字（読めない字・●）はどの1字にも当たる。照合する側も normalizeName でそろえる */
export function nameMatcher(name: string): RegExp {
  const pattern = [...normalizeName(name)]
    .map((ch) => (isUnreadable(ch) ? "." : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${pattern}$`, "u");
}

/**
 * 団体名の外字（読めない字・●）を、結び付いた議員の氏名で補う（「�清人後援会」→「辻清人後援会」）。
 * 名簿の氏名（外字を含む）が団体名に同じ並びで入っているときだけ補い、補えなければ null
 */
export function fillUnreadable(
  orgName: string,
  rowName: string,
  personName: string,
): string | null {
  if (![...orgName].some(isUnreadable)) return orgName;
  const row = [...rowName.replace(/[\s　]/g, "")];
  const person = [...personName.replace(/[\s　]/g, "")];
  if (row.length !== person.length) return null;
  const chars = [...orgName];
  for (let i = 0; i + row.length <= chars.length; i++) {
    const window = chars.slice(i, i + row.length);
    if (window.every((ch, j) => ch === row[j])) {
      const filled = [...chars.slice(0, i), ...person, ...chars.slice(i + row.length)];
      return filled.some(isUnreadable) ? null : filled.join("");
    }
  }
  return null;
}
