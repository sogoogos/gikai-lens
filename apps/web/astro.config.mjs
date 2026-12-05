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

export default defineConfig({
  site: siteConfig.siteUrl,
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  integrations: [preact()],
  prefetch: false,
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
