import type { APIRoute } from "astro";
import { siteConfig } from "../../../../gikai-lens.config.ts";
import { isSample } from "../lib/data.ts";

// サンプルデータのビルドは検索エンジンに載せない
export const GET: APIRoute = () => {
  const body = isSample
    ? "# サンプルデータ（架空）のビルドのため、すべてのクロールを拒否しています\nUser-agent: *\nDisallow: /\n"
    : `User-agent: *\nAllow: /\n\nSitemap: ${new URL("/sitemap.xml", siteConfig.siteUrl).href}\n`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
