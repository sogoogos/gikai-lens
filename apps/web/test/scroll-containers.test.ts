import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 横に動かす枠（overflow-x: auto / scroll）には position: relative を付ける。
 * 付けないと、中の position: absolute の要素（画面読み上げ用の .visually-hidden など）が枠で切られない。
 * 枠の外に置かれて、スマホの幅でページ全体が横に広がる（#80：選挙の結果のページの表）
 */
const src = resolve(import.meta.dirname, "../src");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(astro|css)$/.test(e.name) ? [p] : [];
  });
}

/** CSS の規則（セレクタと { } の中身）を取り出す。入れ子のない、このリポジトリの書き方を前提にする */
function rules(css: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(re)) {
    out.push({ selector: (m[1] ?? "").trim(), body: m[2] ?? "" });
  }
  return out;
}

const scrollers = files(src).flatMap((file) => {
  const text = readFileSync(file, "utf8");
  const css = file.endsWith(".astro")
    ? [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1] ?? "").join("\n")
    : text;
  return rules(css)
    .filter((r) => /overflow(-x)?\s*:\s*(auto|scroll)/.test(r.body))
    .map((r) => ({
      where: `${relative(src, file)} ${r.selector.split("\n").pop()?.trim()}`,
      body: r.body,
    }));
});

describe("横に動かす枠（#80）", () => {
  it("枠が見つかる（取り出し方が壊れていない）", () => {
    expect(scrollers.map((s) => s.where)).toContain("styles/global.css .table-wrap");
  });

  it.each(scrollers.map((s) => [s.where, s.body] as const))(
    "%s に position: relative がある",
    (_, body) => {
      expect(body).toMatch(/position\s*:\s*relative/);
    },
  );
});
