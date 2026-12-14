import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { GlossaryFrontmatter } from "./lib/glossary.ts";

/** 用語解説の文章（docs/glossary/*.md。ファイル名が URL の slug） */
const glossary = defineCollection({
  loader: glob({ pattern: "*.md", base: "../../docs/glossary" }),
  schema: GlossaryFrontmatter,
});

export const collections = { glossary };
