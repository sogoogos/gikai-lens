/**
 * 首相官邸のウェブサイト（閣僚等名簿・副大臣名簿・大臣政務官名簿・内閣総理大臣補佐官名簿）。
 * 利用条件は公共データ利用規約（第1.0版）（PDL1.0）。出典を示し、加工したことを書く（docs/data-sources.md）。
 * 作りが想定と違うときは例外にして止める（黙って読み飛ばさない）。
 */
import { cellText } from "../util/html.ts";

const ORIGIN = "https://www.kantei.go.jp";

export const KANTEI = {
  origin: ORIGIN,
  host: "www.kantei.go.jp",
  publisher: "首相官邸",
  licenseId: "pdl-1.0",
  /** 同じホストへの間隔（衆議院と同じく控えめに） */
  minIntervalMs: 3000,
  topUrl: `${ORIGIN}/`,
} as const;

/** 名簿の種類（閣僚等・副大臣・大臣政務官・内閣総理大臣補佐官） */
export type RosterKind = "daijin" | "fukudaijin" | "seimukan" | "hosakan";

export const ROSTER_LINK_TEXT: Record<Exclude<RosterKind, "daijin">, string> = {
  fukudaijin: "副大臣名簿",
  seimukan: "大臣政務官名簿",
  hosakan: "内閣総理大臣補佐官名簿",
};

const linksOf = (html: string, base: string) =>
  [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
    url: new URL(m[1] ?? "", base).toString(),
    text: cellText(m[2] ?? ""),
  }));

/** トップページから、いまの内閣の閣僚等名簿の URL を探す */
export function findRosterIndexUrl(topHtml: string): string {
  const found = [
    ...new Set(
      linksOf(topHtml, KANTEI.topUrl)
        .filter((l) => l.text === "閣僚等名簿")
        .map((l) => l.url),
    ),
  ];
  if (found.length !== 1)
    throw new Error(`首相官邸のトップページに「閣僚等名簿」のリンクが ${found.length} 個あります`);
  return found[0] ?? "";
}

/** 閣僚等名簿のページから、ほかの名簿（副大臣・大臣政務官・補佐官）の URL を探す */
export function findOtherRosterUrls(
  indexHtml: string,
  indexUrl: string,
): Record<Exclude<RosterKind, "daijin">, string> {
  const links = linksOf(indexHtml, indexUrl);
  const out: Partial<Record<Exclude<RosterKind, "daijin">, string>> = {};
  for (const [kind, text] of Object.entries(ROSTER_LINK_TEXT) as [
    Exclude<RosterKind, "daijin">,
    string,
  ][]) {
    const urls = [...new Set(links.filter((l) => l.text.endsWith(text)).map((l) => l.url))];
    if (urls.length !== 1)
      throw new Error(`閣僚等名簿のページに「${text}」のリンクが ${urls.length} 個あります`);
    out[kind] = urls[0];
  }
  return out as Record<Exclude<RosterKind, "daijin">, string>;
}

/** 名簿の1人 */
export interface RosterEntry {
  /** 役職（名簿の行ごと。「総務大臣」「内閣府特命担当大臣（地方創生）」など） */
  titles: string[];
  /** 氏名。外字を画像で表している人は null（ふりがなで見分ける） */
  name: string | null;
  nameKana: string;
  /** 国会議員なら院。議員でなければ null */
  house: "衆議院" | "参議院" | null;
  /** 退任した人（名簿に在任期間とともに残っている） */
  retired: boolean;
}

export interface CabinetRoster {
  /** 見出し（「第２次高市改造内閣 副大臣名簿」など） */
  title: string;
  entries: RosterEntry[];
}

const squeeze = (s: string) => s.replace(/[\s　]+/g, " ").trim();

/** 名簿のページ（閣僚等・副大臣・大臣政務官・補佐官で同じ作り）を読む */
export function parseCabinetRoster(html: string, url: string): CabinetRoster {
  const title = squeeze(
    cellText(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(
      /\s*\|\s*首相官邸\s*$/,
      "",
    ),
  );
  if (!/名簿$/.test(title)) throw new Error(`名簿のページの見出しを読めません「${title}」: ${url}`);
  const entries: RosterEntry[] = [];
  for (const m of html.matchAll(/<li class="(list-profile__item[^"]*)">([\s\S]*?)<\/li>/g)) {
    const cls = m[1] ?? "";
    const body = m[2] ?? "";
    const titleHtml = /<div class="list-profile__title">([\s\S]*?)<\/div>/.exec(body)?.[1];
    const nameHtml = /<p class="list-profile__name">([\s\S]*?)<\/p>/.exec(body)?.[1];
    if (titleHtml === undefined || nameHtml === undefined)
      throw new Error(`名簿の項目を読めません: ${url}`);
    const ruby = /<span class="list-profile__name--ruby">([\s\S]*?)<\/span>/.exec(nameHtml)?.[1];
    const kana = /^（(.+)）$/.exec(squeeze(cellText(ruby ?? "")))?.[1];
    if (!kana) throw new Error(`名簿のふりがなを読めません: ${url}`);
    const name = squeeze(
      cellText(nameHtml.replace(/<span class="list-profile__name--ruby">[\s\S]*?<\/span>/, "")),
    );
    const label = squeeze(cellText(/<p class="label[^"]*">([\s\S]*?)<\/p>/.exec(body)?.[1] ?? ""));
    if (label !== "" && label !== "衆議院" && label !== "参議院")
      throw new Error(`名簿の院の欄を読めません「${label}」: ${url}`);
    const retired = cls.includes("--retired");
    const titles = titleHtml
      .split(/<br\s*\/?>/i)
      .map((t) => squeeze(cellText(t)))
      .filter((t) => t !== "")
      // 退任した人の在任期間の行（「令和８年９月１７日～令和８年１０月１５日」）は役職ではない
      .filter((t) => !/^(明治|大正|昭和|平成|令和).+～/.test(t));
    if (titles.length === 0) throw new Error(`名簿の役職がありません（${kana}）: ${url}`);
    entries.push({
      titles,
      name: name === "" ? null : name,
      nameKana: squeeze(kana),
      house: label === "" ? null : (label as "衆議院" | "参議院"),
      retired,
    });
  }
  if (entries.length === 0) throw new Error(`名簿に1人もいません: ${url}`);
  return { title, entries };
}
