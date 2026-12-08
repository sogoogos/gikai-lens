/**
 * data/ を外部から使う人向けに JSON Schema を書き出す（data/schema/）。
 *   pnpm data:json-schema
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  CuratedHereditary,
  CuratedPdfText,
  CuratedSpeechSpeaker,
  FILE_SCHEMAS,
} from "@gikai-lens/schema";
import { z } from "zod";

const outDir = resolve(import.meta.dirname, "../../../../data/schema");
await mkdir(outDir, { recursive: true });

// 運営者が登録するデータ（data/curated/）。登録するときにエディタで形式を確かめられるように
const schemas: Record<string, z.ZodType> = {
  ...FILE_SCHEMAS,
  "curated/hereditary/{id}.json": CuratedHereditary,
  "curated/pdf-text/{file}.json": CuratedPdfText,
  "curated/speech-speaker/{id}.json": CuratedSpeechSpeaker,
};

for (const [file, schema] of Object.entries(schemas)) {
  const name = file
    .replace(/[{}]/g, "")
    .replace(/\//g, "__")
    .replace(/\.json$/, "");
  const json = z.toJSONSchema(schema, { unrepresentable: "any" });
  await writeFile(
    join(outDir, `${name}.schema.json`),
    `${JSON.stringify({ title: file, ...json }, null, 2)}\n`,
  );
}
console.log(`data/schema/ に ${Object.keys(schemas).length} 件の JSON Schema を書き出しました`);
