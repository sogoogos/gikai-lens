/**
 * 首相官邸の「歴代内閣」（内閣ごとの閣僚・副大臣・大臣政務官・内閣総理大臣補佐官の名簿）。決定事項90。
 * 利用条件は公共データ利用規約（第1.0版）（PDL1.0）。出典を示し、加工したことを書く。
 *
 * - 副大臣・大臣政務官・補佐官の名簿があるのは、第2次安倍内閣（2012年12月）から。それより前は閣僚だけ
 * - 途中で退いた人は、在任期間つきで載っていることが多い。あとを継いだ人の就任日は、書かれていないことがある
 * - 作りが想定と違うときは例外にして止める（黙って読み飛ばさない）
 */
import { type CabinetPostKind, HttpUrl, IsoDate } from "@gikai-lens/schema";
import { z } from "zod";
import { cellText } from "../util/html.ts";
import { KANTEI } from "./kantei.ts";
import { warekiDate } from "./shugiin.ts";

export const CABINETS_FILE = "data/reference/cabinets.json";

/** 読み始める内閣（第69代・1979年11月）。いまの議員でいちばん古い当選が、第35回総選挙（1979年10月）のため */
export const FIRST_CABINET_NO = 69;

const ROOT = `${KANTEI.origin}/jp/rekidainaikaku/`;
export const REKIDAI_INDEX_URL = `${ROOT}index.html`;
export const cabinetUrl = (no: number) => `${ROOT}${String(no).padStart(3, "0")}.html`;

/** 一覧のページから、内閣の代の番号を探す */
export function findCabinetNumbers(indexHtml: string): number[] {
  const nos = [...indexHtml.matchAll(/href="\/jp\/rekidainaikaku\/(\d{3})\.html(?:#[^"]*)?"/g)].map(
    (m) => Number(m[1]),
  );
  const out = [...new Set(nos)].sort((a, b) => a - b);
  const last = out.at(-1) ?? 0;
  if (out.length === 0 || out.length !== last - (out[0] ?? 0) + 1)
    throw new Error(`歴代内閣の一覧の番号が続いていない（${out[0]}〜${last}、${out.length}個）`);
  return out;
}

const Row = z.strictObject({
  /** cabinets の id */
  cabinet: z.string().min(1),
  kind: z.enum(["minister", "vice-minister", "secretary", "aide"]),
  titles: z.array(z.string().min(1)).min(1),
  name: z.string().min(1),
  kana: z.string().min(1).nullable(),
  from: IsoDate.nullable(),
  to: IsoDate.nullable(),
});
export type CabinetRow = z.infer<typeof Row>;

export const CabinetsFile = z.strictObject({
  publisher: z.literal(KANTEI.publisher),
  licenseId: z.literal(KANTEI.licenseId),
  pages: z.array(
    z.strictObject({
      no: z.int().positive(),
      url: HttpUrl,
      title: z.string().min(1),
      retrievedAt: IsoDate,
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  ),
  cabinets: z.array(
    z.strictObject({
      id: z.string().min(1),
      no: z.int().positive(),
      name: z.string().min(1),
      startedOn: IsoDate,
    }),
  ),
  rows: z.array(Row),
});
export type CabinetsFile = z.infer<typeof CabinetsFile>;

/** 「第3次安倍内閣 第3次改造内閣」→「第3次安倍第3次改造内閣」（首相官邸の、いまの内閣の名簿の書き方にそろえる） */
export function cabinetName(heading: string): string {
  const m = /^(.+?)内閣\s+((?:第[\d０-９]+次)?改造内閣.*)$/.exec(heading);
  return m ? `${m[1]}${m[2]}` : heading;
}

const KINDS: [RegExp, CabinetPostKind][] = [
  [/内閣総理大臣補佐官名簿$/, "aide"],
  [/副大臣名簿$/, "vice-minister"],
  [/大臣政務官名簿$/, "secretary"],
  [/閣僚名簿$/, "minister"],
];

/** 臨時代理・事務代理・事務取扱は、本人の役職としては数えない */
const ACTING = /臨時代理|事務代理|事務取扱/;

const DATE = "(?:昭和|平成|令和)(?:元|\\d+)年\\d+月\\d+日";
const half = (s: string) =>
  s
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[〜~]/g, "～")
    .replace(/[\s　]/g, "");
/** 外字は画像で書かれ、代わりの文字（alt）に名前が入っている */
const withImageText = (html: string) =>
  html.replace(/<img\b[^>]*\balt="([^"]*)"[^>]*>/gi, (_, alt: string) => alt);

/** 「平成21年7月2日～」「平成26年9月3日～平成26年10月21日」。期間でなければ null */
function period(s: string): { from: string; to: string | null } | null {
  const m = new RegExp(`^[（(〔［[]?(${DATE})～(${DATE})?[）)〕］\\]]?$`).exec(half(s));
  return m ? { from: warekiDate(m[1] as string), to: m[2] ? warekiDate(m[2]) : null } : null;
}

/** 役職の行（ul の項目ごと。ul がなければ1つ）。かっこの前後の空白は詰める */
const titleLines = (th: string) =>
  (/<li\b/i.test(th)
    ? [...th.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => m[1] ?? "")
    : [th]
  )
    .map((x) =>
      cellText(x)
        .replace(/\s*([（〔(［])\s*/g, "$1")
        .replace(/^[兼▲](?=.)/, ""),
    )
    .filter((x) => x !== "");

/** 氏名の欄：「林 芳正＊」「安倍 晋三（あべ しんぞう）」「伊東 正義（臨代）」「大平 正芳（昭和55年6月12日死去）」 */
function parseName(td: string): { name: string; kana: string | null; acting: boolean } {
  const text = cellText(withImageText(td));
  const kana = /（([ぁ-ゖー\s]+)）/.exec(text)?.[1]?.trim() ?? null;
  const name = text
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[＊*※]/g, "")
    .trim();
  return { name, kana, acting: /[（(](臨代|事取|事扱|事代)[）)]/.test(text) };
}

export interface ParsedCabinetPage {
  title: string;
  cabinets: CabinetsFile["cabinets"];
  rows: CabinetRow[];
}

export function parseCabinetPage(html: string, no: number): ParsedCabinetPage {
  const where = `歴代内閣の第${no}代のページ`;
  const main = /<main\b[\s\S]*?<\/main>/i.exec(html)?.[0];
  if (!main) throw new Error(`${where}に本文がない`);
  const title = cellText(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "")
    .split("|")[0]
    ?.trim();
  if (!title) throw new Error(`${where}の題名を読めない`);
  const cabinets: ParsedCabinetPage["cabinets"] = [];
  const rows: CabinetRow[] = [];
  const sections = [
    ...main.matchAll(/<h2 id="link(\d+)">([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2 id="link\d+">|$)/g),
  ];
  if (sections.length === 0) throw new Error(`${where}に内閣の見出しがない`);
  for (const [, link, headingHtml, body] of sections) {
    const heading = cellText(headingHtml ?? "");
    const started = new RegExp(`^(${DATE})(?:発足|成立)?`).exec(
      half(
        cellText(/<p class="module-detail-text[^"]*">([\s\S]*?)<\/p>/.exec(body ?? "")?.[1] ?? ""),
      ),
    )?.[1];
    if (!started) throw new Error(`${where}の「${heading}」の始まりの日を読めない`);
    const id = `cabinet-${no}-${Number(link)}`;
    cabinets.push({ id, no, name: cabinetName(heading), startedOn: warekiDate(started) });
    const lists = [...(body ?? "").matchAll(/<h3>([\s\S]*?)<\/h3>([\s\S]*?)(?=<h3>|$)/g)];
    if (lists.length === 0) throw new Error(`${where}の「${heading}」に名簿がない`);
    for (const [, h3, panel] of lists) {
      const label = cellText((h3 ?? "").replace(/<span\b[\s\S]*$/i, ""));
      const kind = KINDS.find(([re]) => re.test(label))?.[1];
      if (!kind) throw new Error(`${where}に知らない名簿がある「${label}」`);
      const tbody = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i.exec(panel ?? "")?.[1] ?? "";
      let n = 0;
      for (const [, tr] of tbody.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const th = /<th\b[^>]*>([\s\S]*?)<\/th>/i.exec(tr ?? "")?.[1];
        const td = /<td\b[^>]*>([\s\S]*?)<\/td>/i.exec(tr ?? "")?.[1];
        // 「備考」の行（見出しのセルがない）
        if (th === undefined || td === undefined) continue;
        n++;
        const lines = titleLines(th);
        const term = lines.map(period).find((x) => x !== null) ?? { from: null, to: null };
        const titles = ownTitles(
          kind,
          // 「［昭和59年7月1日 廃止］」「［昭和59年7月1日 総務庁設置］」は、役職の名前ではなく、役所がなくなった日・できた日
          lines.filter((x) => period(x) === null && !/^[［[].*(廃止|設置)[］\]]$/.test(x)),
        );
        const { name, kana, acting } = parseName(td);
        if (titles.length === 0 || name === "")
          throw new Error(`${where}の「${label}」に読めない行がある`);
        // 臨時代理などは、役職の欄に書かれていることもある（「外務大臣臨時代理」、項目の1つとして「臨時代理」）
        if (!acting && !lines.some((x) => ACTING.test(x)))
          rows.push({ cabinet: id, kind, titles, name, kana, ...term });
      }
      if (n === 0) throw new Error(`${where}の「${label}」に1人もいない`);
    }
  }
  return { title, cabinets, rows };
}

/**
 * 内閣官房副長官と総理大臣補佐官を兼ねる人は、閣僚の名簿と補佐官の名簿の両方に、両方の役職を並べて載っていることがある。
 * それぞれの名簿の役職だけを残す（就いた時期が違うことがあるため）
 */
function ownTitles(kind: CabinetRow["kind"], titles: string[]): string[] {
  const isAide = (t: string) => /^内閣総理大臣補佐官/.test(t);
  const isDeputy = (t: string) => t === "内閣官房副長官";
  if (!titles.some(isAide) || !titles.some(isDeputy)) return titles;
  return titles.filter((t) => (kind === "aide" ? !isDeputy(t) : !isAide(t)));
}

/**
 * 途中で退いた人（期間つき）のあとを継いだ人の、就いた日を補う。名簿には、あとを継いだ人の就任日が書かれていないため、
 * 前の人が退いた日とする（逆に、あとの人の就任日だけが書かれていれば、前の人の退いた日を補う）。1行に兼ねている役職のうち、途中から継いだものは別の行に分ける
 */
export function withHandovers(rows: CabinetRow[]): CabinetRow[] {
  const same = (a: CabinetRow, b: CabinetRow) => a.cabinet === b.cabinet && a.kind === b.kind;
  // 「〇〇担当」や特命担当は、同じ名前が並ぶことや受け持ちが入れかわることがあるので、主な役職だけで見る
  const isOffice = (t: string) => !/担当|補佐官|指定大臣/.test(t);
  // 「経済再生担当」だけの担当大臣は、どちらの行でも先頭に書かれているときに、継いだとみる
  const takesOver = (q: CabinetRow, r: CabinetRow, t: string) =>
    isOffice(t) || (r.kind === "minister" && q.titles[0] === t && r.titles[0] === t);
  return rows.flatMap((r): CabinetRow[] => {
    if (r.from || r.to) return [r];
    // 逆に、あとの人の就任日だけが書かれている閣僚の、前の人。1人ずつの役職なので、その日に退いたとみる
    // （2人いる官房副長官などは、だれの後任か分からない）
    const next = rows.filter(
      (q) =>
        same(q, r) &&
        q.from !== null &&
        q.to === null &&
        r.titles.every((t) => q.titles.includes(t)),
    );
    const single = r.kind === "minister" && !r.titles.some((t) => /副長官/.test(t));
    if (single && next.length === 1) return [{ ...r, to: next[0]?.from ?? null }];
    const later = new Map<string, string[]>();
    for (const t of r.titles) {
      const ended = rows
        .filter((q) => same(q, r) && q.to !== null && q.titles.includes(t) && takesOver(q, r, t))
        .map((q) => q.to as string)
        .sort()
        .at(-1);
      const holders = rows.filter((q) => same(q, r) && q.to === null && q.titles.includes(t));
      if (ended && holders.length === 1) later.set(ended, [...(later.get(ended) ?? []), t]);
    }
    if (later.size === 0) return [r];
    const moved = new Set([...later.values()].flat());
    const rest = r.titles.filter((t) => !moved.has(t));
    // 閣僚は、もとの役職に加えて兼ねることがあるので、継いだ役職だけを分ける。副大臣・大臣政務官の兼任（「防衛副大臣」と
    // 「内閣府副大臣」など）と、残りが担当だけの閣僚は、全部の役職に一緒に就いたとみる
    if (r.kind !== "minister" || (!rest.some(isOffice) && later.size === 1))
      return [{ ...r, from: [...later.keys()].sort()[0] as string }];
    return [
      ...(rest.length > 0 ? [{ ...r, titles: rest }] : []),
      ...[...later].map(([from, titles]) => ({ ...r, titles, from })),
    ];
  });
}
