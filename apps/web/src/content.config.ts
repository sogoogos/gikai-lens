import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { CorrectionFrontmatter } from "./lib/corrections.ts";
import { GlossaryFrontmatter } from "./lib/glossary.ts";

/** 用語解説の文章（docs/glossary/*.md。ファイル名が URL の slug） */
const glossary = defineCollection({
  loader: glob({ pattern: "*.md", base: "../../docs/glossary" }),
  schema: GlossaryFrontmatter,
});

/** 議会レンズ側の訂正の文章（docs/corrections/*.md。決定事項36） */
const corrections = defineCollection({
  loader: glob({ pattern: "*.md", base: "../../docs/corrections" }),
  schema: CorrectionFrontmatter,
});

export const collections = { glossary, corrections };
