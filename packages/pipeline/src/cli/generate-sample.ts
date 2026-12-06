/**
 * 架空のサンプルデータを data/sample/ に生成する。
 *   pnpm data:sample
 */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { updatePageLastmod, writeDataset } from "@gikai-lens/core/node";
import { PageLastmod } from "@gikai-lens/schema";
import { generateSampleDataset, SAMPLE_DATE } from "../sample/generate.ts";

const root = resolve(import.meta.dirname, "../../../..");
const outDir = join(root, "data/sample");

async function readPrevLastmod(): Promise<PageLastmod> {
  try {
    return PageLastmod.parse(JSON.parse(await readFile(join(outDir, "page-lastmod.json"), "utf8")));
  } catch {
    return {};
  }
}

const ds = generateSampleDataset();
ds.pageLastmod = updatePageLastmod(
  await readPrevLastmod(),
  ds,
  ds.manifest.generatedAt,
  SAMPLE_DATE,
);
await writeDataset(outDir, ds);
console.log(
  `data/sample/ に書き出しました：議員 ${ds.people.length}人、選挙区 ${ds.districts.length}、郵便番号 ${ds.postal.reduce((n, t) => n + t.areas.length, 0)}件`,
);
