/**
 * data/ を外部から使う人向けに JSON Schema を書き出す（data/schema/）。
 *   pnpm data:json-schema
 */
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  CuratedCabinetPosts,
  CuratedCabinetTurnover,
  CuratedDeparture,
  CuratedHereditary,
  CuratedPartyList,
  CuratedPdfText,
  CuratedSpeechSpeaker,
  CuratedWomen,
  FILE_SCHEMAS,
} from "@gikai-lens/schema";
import { z } from "zod";

const outDir = resolve(import.meta.dirname, "../../../../data/schema");
await mkdir(outDir, { recursive: true });

// 運営者が登録するデータ（data/curated/）。登録するときにエディタで形式を確かめられるように
const schemas: Record<string, z.ZodType> = {
  ...FILE_SCHEMAS,
  "curated/cabinet-posts/{id}.json": CuratedCabinetPosts,
  "curated/cabinet-turnover.json": CuratedCabinetTurnover,
  "curated/departures/{id}.json": CuratedDeparture,
  "curated/hereditary/{id}.json": CuratedHereditary,
  "curated/party-lists/{id}.json": CuratedPartyList,
  "curated/pdf-text/{file}.json": CuratedPdfText,
  "curated/speech-speaker/{id}.json": CuratedSpeechSpeaker,
  "curated/women/{name}.json": CuratedWomen,
};

const written = new Set<string>();
for (const [file, schema] of Object.entries(schemas)) {
  const name = `${file
    .replace(/[{}]/g, "")
    .replace(/\//g, "__")
    .replace(/\.json$/, "")}.schema.json`;
  const json = z.toJSONSchema(schema, { unrepresentable: "any" });
  await writeFile(join(outDir, name), `${JSON.stringify({ title: file, ...json }, null, 2)}\n`);
  written.add(name);
}
// 書き出さなくなったスキーマ（名前を変えた・なくしたもの）は消す。CI の「JSON Schema が最新か」で消えたことに気づける（#53）
for (const name of await readdir(outDir))
  if (name.endsWith(".schema.json") && !written.has(name)) await rm(join(outDir, name));
console.log(`data/schema/ に ${Object.keys(schemas).length} 件の JSON Schema を書き出しました`);
