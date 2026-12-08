import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { siteConfig } from "../../../gikai-lens.config.ts";

/**
 * src/styles/logo-font.css は、Fontsource の 700.css から、ロゴの字（かな）を含む分割ファイル1つの定義だけを写している。
 * パッケージの更新で分け方が変わると、ビルドは通ったままロゴが本文の書体になるので、ここで止める
 */
const webRoot = resolve(import.meta.dirname, "..");
const ours = readFileSync(join(webRoot, "src/styles/logo-font.css"), "utf8");
const pkg = readFileSync(join(webRoot, "node_modules/@fontsource/zen-maru-gothic/700.css"), "utf8");

const normalizeRange = (s: string) =>
  s
    .split(",")
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean);

function parseRange(range: string[]): [number, number][] {
  return range.map((r) => {
    const [a, b] = r.replace(/^u\+/, "").split("-");
    const lo = Number.parseInt(a ?? "", 16);
    return [lo, b ? Number.parseInt(b, 16) : lo];
  });
}

const file = /zen-maru-gothic\/files\/([\w-]+\.woff2)/.exec(ours)?.[1];
const ourRange = normalizeRange(/unicode-range:\s*([^;]+);/.exec(ours)?.[1] ?? "");

describe("ロゴの書体（logo-font.css）", () => {
  it("書体ファイルと字の範囲を1つだけ指定している", () => {
    expect(file).toBeDefined();
    expect(ours.match(/@font-face\s*{/g)).toHaveLength(1);
    expect(ourRange.length).toBeGreaterThan(0);
  });

  it("字の範囲が、パッケージの同じ書体ファイルの定義と一致する", () => {
    const block = pkg
      .split("@font-face")
      .slice(1)
      .find((b) => b.includes(`./files/${file}`));
    expect(block, `パッケージの 700.css に ${file} がない`).toBeDefined();
    const pkgRange = normalizeRange(/unicode-range:\s*([^;]+);/.exec(block ?? "")?.[1] ?? "");
    expect(ourRange).toEqual(pkgRange);
  });

  it("ロゴの字がすべて範囲に入っている", () => {
    const ranges = parseRange(ourRange);
    const missing = [...siteConfig.logoText].filter((ch) => {
      const c = ch.codePointAt(0) ?? 0;
      return !ranges.some(([lo, hi]) => c >= lo && c <= hi);
    });
    expect(missing).toEqual([]);
  });
});
