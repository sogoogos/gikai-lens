/**
 * 日本郵便の郵便番号データを取得し、読み込めるかを確かめる（原本は data/raw/ に保存、Git には入れない）。
 *   pnpm data:fetch:japanpost
 * 同じ日に取得済みなら、取りにいかずに保存済みの原本を使う。
 */
import { resolve } from "node:path";
import { PoliteFetcher } from "../fetch/http.ts";
import { readRawIfExists, saveRaw } from "../fetch/raw-store.ts";
import { JAPANPOST, parseUtfKenAll } from "../sources/japanpost.ts";
import { jstDate } from "../util/date.ts";
import { readZip } from "../util/zip.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const today = jstDate();

let body: Uint8Array;
let snapshot: { path: string; sha256: string };
const cached = await readRawIfExists(repoRoot, JAPANPOST.zipUrl, today);
if (cached) {
  ({ body, snapshot } = cached);
  console.log(`保存済みの原本を使います：${snapshot.path}`);
} else {
  const res = await new PoliteFetcher().get(JAPANPOST.zipUrl);
  body = res.body;
  snapshot = await saveRaw(repoRoot, res);
  console.log(
    `取得しました：${res.url}（${(body.length / 1024).toFixed(0)} KB）→ ${snapshot.path}`,
  );
}
console.log(`sha256: ${snapshot.sha256}`);

const csv = readZip(body).find((e) => e.name.toLowerCase().endsWith(".csv"));
if (!csv) throw new Error("ZIP の中に CSV がありません");
const towns = parseUtfKenAll(new TextDecoder("utf-8", { fatal: true }).decode(csv.data));

const count = <T>(xs: T[], f: (x: T) => boolean) => xs.filter(f).length;
const postals = new Set(towns.map((t) => t.postalCode));
const munis = new Set(towns.map((t) => t.municipalityCode));
console.log(`${csv.name}：${towns.length} 行、郵便番号 ${postals.size} 件、市区町村 ${munis.size}`);
console.log(
  [
    `町域名あり ${count(towns, (t) => t.kind === "named")}`,
    `以下に掲載がない場合 ${count(towns, (t) => t.kind === "other")}`,
    `次に番地がくる場合 ${count(towns, (t) => t.kind === "banchi")}`,
    `一円 ${count(towns, (t) => t.kind === "whole")}`,
    `括弧の注記あり ${count(towns, (t) => t.townNote !== null)}`,
    `一つの郵便番号で複数の町域 ${count(towns, (t) => t.multiTown)}`,
  ].join("、"),
);
