/**
 * 用語解説（#121。仕様 10-2）。文章は docs/glossary/{slug}.md に置き、運営者が確かめるまでは draft: true にする（決定事項6）。
 * URL は /glossary/{slug}/ で、変えない。
 */
import { z } from "astro/zod";

/** 用語（並びは一覧の順） */
export const GLOSSARY = [
  { slug: "kaiha", term: "会派" },
  { slug: "shosenkyoku", term: "小選挙区" },
  { slug: "hirei-daihyo", term: "比例代表" },
  { slug: "hirei-fukkatsu", term: "比例復活" },
  { slug: "tosen-kaisu", term: "当選回数" },
  { slug: "iinkai", term: "委員会" },
  { slug: "teisu", term: "定数" },
  { slug: "shikin-kanri-dantai", term: "資金管理団体" },
  { slug: "kokkai-giin-kankei-seiji-dantai", term: "国会議員関係政治団体" },
  { slug: "shushi-hokokusho", term: "収支報告書" },
  { slug: "seito-kofukin", term: "政党交付金" },
] as const;

export type GlossarySlug = (typeof GLOSSARY)[number]["slug"];

const SLUGS = GLOSSARY.map((g) => g.slug) as [GlossarySlug, ...GlossarySlug[]];

export function glossaryTerm(slug: GlossarySlug): string {
  const g = GLOSSARY.find((x) => x.slug === slug);
  if (!g) throw new Error(`用語がありません: ${slug}`);
  return g.term;
}

export const glossaryUrl = (slug?: GlossarySlug) => (slug ? `/glossary/${slug}/` : "/glossary/");

/**
 * docs/glossary/ の文章が、GLOSSARY の語とちょうど対応しているかを確かめる（ファイル名＝slug、term が同じ）。
 * 対応しないとリンク切れや名前の食い違いになるので、ビルドを止める
 */
export function checkGlossaryEntries(entries: { id: string; data: { term: string } }[]): void {
  const problems: string[] = [];
  const ids = new Set(entries.map((e) => e.id));
  for (const g of GLOSSARY) {
    if (!ids.has(g.slug)) problems.push(`文章がない：docs/glossary/${g.slug}.md`);
  }
  for (const e of entries) {
    const g = GLOSSARY.find((x) => x.slug === e.id);
    if (!g) problems.push(`GLOSSARY にない文章：docs/glossary/${e.id}.md`);
    else if (g.term !== e.data.term)
      problems.push(`語が違う：${e.id}（${g.term}・${e.data.term}）`);
  }
  if (problems.length > 0) throw new Error(`用語解説：\n${problems.join("\n")}`);
}

/**
 * サイトに出す語（GLOSSARY の順）。公開のサイト（実データのビルド）には、運営者が確かめた語（draft: false）だけを出す。
 * サンプルのビルドでは、確かめるために下書きも「下書き」の表示つきで出す（決定事項6。#121）
 */
export function shownGlossary<T extends { id: string; data: { draft: boolean } }>(
  entries: T[],
  sample: boolean,
): T[] {
  return GLOSSARY.flatMap((g) => entries.filter((e) => e.id === g.slug)).filter(
    (e) => sample || !e.data.draft,
  );
}

/**
 * 関連するページ（院ごとのページは、データのある院の分を出す）。
 * chamber：院の議席図、lens-first-term：院のレンズ「当選1回」、elections-shugiin：衆議院だけの仕組みの語に使う選挙の結果、
 * funds：政治資金のまとめ（出している院だけ）
 */
export const GLOSSARY_PAGES = [
  "chamber",
  "lens-first-term",
  "factions",
  "committees",
  "districts",
  "elections",
  "elections-shugiin",
  "funds",
  "map",
  "data-sources",
] as const;
export type GlossaryPage = (typeof GLOSSARY_PAGES)[number];

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD で書く（引用符で囲む）");

/**
 * 根拠の出典（法令・公式の説明）。取得日は、出典を開いて説明と突き合わせた日。
 * 説明を直したときや、出典を確かめ直したとき（法令の改正のあとなど）に変える。運営者が下書きを確定するだけなら変えない
 */
export const GlossarySource = z.strictObject({
  title: z.string().min(1),
  url: z.string().regex(/^https:\/\/[^\s]+$/, "https の URL"),
  publisher: z.string().min(1),
  retrievedAt: IsoDate,
});
export type GlossarySource = z.infer<typeof GlossarySource>;

export const GlossaryFrontmatter = z
  .strictObject({
    term: z.string().min(1),
    /** 読み（ひらがな） */
    reading: z.string().regex(/^[ぁ-ゖー]+$/, "ひらがなで書く"),
    /** 1〜2文の定義。一覧と meta description に使う */
    summary: z.string().min(1).max(120),
    /** 運営者が確かめる前の下書き（決定事項6）。下書きのあいだは検索エンジンに載せない */
    draft: z.boolean(),
    /** 文章を最後に変えた日 */
    updatedAt: IsoDate,
    sources: z.array(GlossarySource).default([]),
    /** データセットの出典（sources.json の id）。URL が変わる出典（参議院の議員一覧など）に使う */
    dataSourceIds: z.array(z.string().min(1)).default([]),
    related: z.array(z.enum(SLUGS)).default([]),
    pages: z.array(z.enum(GLOSSARY_PAGES)).default([]),
    /** 文章の下に出すデータ（seat-counts：院ごとのいまの定数） */
    show: z.enum(["seat-counts"]).optional(),
  })
  .refine((f) => f.sources.length + f.dataSourceIds.length > 0, {
    message: "どの用語にも、根拠の出典を1つ以上書く",
  });
export type GlossaryFrontmatter = z.infer<typeof GlossaryFrontmatter>;
