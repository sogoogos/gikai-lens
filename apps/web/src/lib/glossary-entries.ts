/**
 * サイトに出す用語解説の文章（docs/glossary/*.md）。どのページからも同じものを使う（ページ・リンク・フッター）。
 * 公開のサイトには運営者が確かめた語だけを出す（shownGlossary）
 */
import { type CollectionEntry, getCollection } from "astro:content";
import { isSample } from "./data.ts";
import { checkGlossaryEntries, shownGlossary } from "./glossary.ts";

let cached: Promise<CollectionEntry<"glossary">[]> | undefined;

export function glossaryEntries(): Promise<CollectionEntry<"glossary">[]> {
  cached ??= getCollection("glossary").then((entries) => {
    checkGlossaryEntries(entries);
    return shownGlossary(entries, isSample);
  });
  return cached;
}
