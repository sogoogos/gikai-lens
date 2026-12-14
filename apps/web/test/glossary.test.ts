import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkGlossaryEntries,
  GLOSSARY,
  GlossaryFrontmatter,
  shownGlossary,
} from "../src/lib/glossary.ts";

/**
 * 用語解説（#121）。docs/glossary/*.md の項目（frontmatter）は、ビルドのときに GlossaryFrontmatter で検査する。
 * ここでは、検査そのものと、ファイルと語の一覧の対応を確かめる
 */
const dir = resolve(import.meta.dirname, "../../../docs/glossary");
const files = readdirSync(dir).filter((f) => f.endsWith(".md"));

const valid = {
  term: "架空の用語",
  reading: "かくうのようご",
  summary: "テスト用の架空の用語です。",
  draft: true,
  updatedAt: "2026-12-14",
  sources: [
    {
      title: "架空の法 第1条",
      url: "https://example.com/law",
      publisher: "架空の発行者",
      retrievedAt: "2026-12-14",
    },
  ],
};

describe("GlossaryFrontmatter", () => {
  it("出典が1つあれば通る（データの出典だけでもよい）", () => {
    expect(GlossaryFrontmatter.safeParse(valid).success).toBe(true);
    expect(
      GlossaryFrontmatter.safeParse({ ...valid, sources: [], dataSourceIds: ["src-x"] }).success,
    ).toBe(true);
  });

  it("出典が1つもないと通らない", () => {
    expect(GlossaryFrontmatter.safeParse({ ...valid, sources: [] }).success).toBe(false);
  });

  it("読みがひらがなでない・日付が引用符なし（Date）・http の URL・知らない関連語は通らない", () => {
    expect(GlossaryFrontmatter.safeParse({ ...valid, reading: "カクウ" }).success).toBe(false);
    expect(
      GlossaryFrontmatter.safeParse({ ...valid, updatedAt: new Date("2026-12-14") }).success,
    ).toBe(false);
    const httpSource = { ...valid.sources[0], url: "http://example.com/law" };
    expect(GlossaryFrontmatter.safeParse({ ...valid, sources: [httpSource] }).success).toBe(false);
    expect(GlossaryFrontmatter.safeParse({ ...valid, related: ["no-such-term"] }).success).toBe(
      false,
    );
  });

  it("下書きかどうかを必ず書く", () => {
    const { draft: _, ...noDraft } = valid;
    expect(GlossaryFrontmatter.safeParse(noDraft).success).toBe(false);
  });
});

describe("checkGlossaryEntries", () => {
  const all = GLOSSARY.map((g) => ({ id: g.slug, data: { term: g.term } }));

  it("語の一覧とちょうど対応していれば通る", () => {
    expect(() => checkGlossaryEntries(all)).not.toThrow();
  });

  it("文章がない・一覧にない文章・語の食い違いは止める", () => {
    expect(() => checkGlossaryEntries(all.slice(1))).toThrow(/文章がない/);
    expect(() => checkGlossaryEntries([...all, { id: "extra", data: { term: "余分" } }])).toThrow(
      /GLOSSARY にない/,
    );
    const renamed = all.map((e, i) => (i === 0 ? { ...e, data: { term: "別の名前" } } : e));
    expect(() => checkGlossaryEntries(renamed)).toThrow(/語が違う/);
  });
});

describe("shownGlossary", () => {
  // 1つ目だけ確かめた語、ほかは下書き。並びは GLOSSARY と逆にしておく
  const entries = GLOSSARY.map((g, i) => ({ id: g.slug, data: { draft: i !== 0 } })).reverse();

  it("公開のサイト（実データのビルド）には、確かめた語だけを出す", () => {
    expect(shownGlossary(entries, false).map((e) => e.id)).toEqual([GLOSSARY[0].slug]);
  });

  it("サンプルのビルドには下書きも出し、GLOSSARY の順に並べる", () => {
    expect(shownGlossary(entries, true).map((e) => e.id)).toEqual(GLOSSARY.map((g) => g.slug));
  });

  it("まだ1語も確かめていなければ、公開のサイトには何も出さない", () => {
    const drafts = GLOSSARY.map((g) => ({ id: g.slug, data: { draft: true } }));
    expect(shownGlossary(drafts, false)).toEqual([]);
  });
});

describe("docs/glossary", () => {
  it("ファイルが語の一覧と1対1で対応し、語の名前が同じ", () => {
    expect(files.map((f) => f.replace(/\.md$/, "")).sort()).toEqual(
      GLOSSARY.map((g) => g.slug).sort(),
    );
    for (const g of GLOSSARY) {
      const text = readFileSync(join(dir, `${g.slug}.md`), "utf8");
      expect(text, g.slug).toMatch(new RegExp(`^---\\nterm: ${g.term}\\n`));
    }
  });
});
