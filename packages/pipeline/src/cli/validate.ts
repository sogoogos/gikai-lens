/**
 * データセットを検証する（スキーマ・参照整合性・サンプル/実データの混在・ページ更新日）。
 *   pnpm data:validate data/sample
 */
import { resolve } from "node:path";
import { checkIntegrity } from "@gikai-lens/core";
import { checkPageLastmod, DatasetError, loadDataset } from "@gikai-lens/core/node";

const dir = process.argv[2];
if (!dir) {
  console.error("使い方: pnpm data:validate <データディレクトリ>");
  process.exit(2);
}

try {
  const ds = await loadDataset(resolve(dir));
  const refDate = ds.manifest.generatedAt;
  const problems = [...checkIntegrity(ds, refDate), ...checkPageLastmod(ds, refDate)];
  if (problems.length > 0) {
    console.error(`検証に失敗（${problems.length}件）`);
    for (const p of problems.slice(0, 100)) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(
    `OK: ${dir}（mode=${ds.manifest.mode}、議員 ${ds.people.length}人、出典 ${ds.sources.length}件）`,
  );
} catch (e) {
  if (e instanceof DatasetError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}
