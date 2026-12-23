// @ts-check
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import preact from "@astrojs/preact";
import { defineConfig } from "astro/config";
import { siteConfig } from "../../gikai-lens.config.ts";

const repoRoot = resolve(import.meta.dirname, "../..");
const dataDir = resolve(repoRoot, process.env.DATA_DIR || "data/sample");
// ビルド中のモジュールから参照する（lib/data.ts）
process.env.GIKAI_DATA_DIR_ABS = dataDir;

const manifest = JSON.parse(readFileSync(resolve(dataDir, "manifest.json"), "utf8"));
const isSample = manifest.mode === "sample";

// 外部へ送信してよいのは Cloudflare Web Analytics だけ（本番のみ）
const analytics = !isSample && siteConfig.cfWebAnalyticsToken;

/**
 * 本文のフォント（Inter。Noto Sans JP は、ビルドのあとに scripts/body-font.ts が同じ設定で足す）は読み込みを待たない（font-display: optional）。
 * 初回は端末のフォントで表示し、2回目以降はキャッシュ済みのフォントで表示する。表示途中の文字のずれも起きない。
 * ロゴのフォントは小さいので swap のまま（初回からロゴの書体で出す）。
 */
const OPTIONAL_FONTS = new Set(["Inter Variable"]);
const fontDisplayOptional = {
  postcssPlugin: "gikai-lens-font-display-optional",
  AtRule: {
    "font-face": (/** @type {any} */ rule) => {
      let family = "";
      rule.walkDecls("font-family", (/** @type {{ value: string }} */ d) => {
        family = d.value.replace(/["']/g, "").trim();
      });
      if (!OPTIONAL_FONTS.has(family)) return;
      rule.walkDecls("font-display", (/** @type {{ value: string }} */ d) => {
        d.value = "optional";
      });
    },
  },
};

export default defineConfig({
  site: siteConfig.siteUrl,
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  integrations: [preact()],
  prefetch: false,
  vite: {
    css: { postcss: { plugins: [fontDisplayOptional] } },
  },
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self' data:",
        "font-src 'self' data:",
        `connect-src 'self'${analytics ? " https://cloudflareinsights.com" : ""}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ],
      scriptDirective: {
        resources: [
          "'self'",
          // Pagefind（サイト内検索）の WebAssembly
          "'wasm-unsafe-eval'",
          ...(analytics ? ["https://static.cloudflareinsights.com"] : []),
        ],
      },
    },
  },
});
