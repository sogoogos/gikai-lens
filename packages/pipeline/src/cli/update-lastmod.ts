/**
 * page-lastmod.json（ページごとの更新日）を、いまのデータに合わせて更新する。
 * データを手で直したとき（夜間の取り込みの Pull Request で、新しい議員の URL を直したときなど）に使う。
 * 内容が変わったページだけ、更新日を今日（日本時間）にする。
 *   pnpm data:lastmod data/normalized
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { checkIntegrity } from "@gikai-lens/core";
import { DatasetError, loadDataset, updatePageLastmod } from "@gikai-lens/core/node";

const dir = process.argv[2];
if (!dir) {
  console.error("使い方: pnpm data:lastmod <データディレクトリ>");
  process.exit(2);
}

// 日本時間の今日（YYYY-MM-DD）。取り込み（build.ts）の「今日」はまだ UTC で、0時〜9時は1日ずれる（#52 で日本時間にそろえる）
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());

try {
  const ds = await loadDataset(resolve(dir));
  const refDate = ds.manifest.generatedAt;
  const problems = checkIntegrity(ds, refDate);
  if (problems.length > 0) {
    console.error(`データの整合性に問題があるので、更新しません（${problems.length}件）`);
    for (const p of problems.slice(0, 100)) console.error(`  - ${p}`);
    process.exit(1);
  }
  const prev = ds.pageLastmod;
  const next = updatePageLastmod(prev, ds, refDate, today);
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const changed = [...keys].filter(
    (k) => JSON.stringify(prev[k] ?? null) !== JSON.stringify(next[k] ?? null),
  );
  await writeFile(join(resolve(dir), "page-lastmod.json"), `${JSON.stringify(next, null, 2)}\n`);
  console.log(
    changed.length === 0
      ? "page-lastmod: 変わったページはありません"
      : `page-lastmod: ${changed.length}ページを更新（${changed.join("、")}）`,
  );
} catch (e) {
  if (e instanceof DatasetError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}
