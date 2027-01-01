/**
 * 令和2年国勢調査の町丁・字の名前を e-Stat の境界データから取り出し、data/reference/estat-2020-towns.json に書く。
 *   pnpm data:fetch:estat-towns
 *
 * 運営者が1回だけ行う（国勢調査の結果は変わらないので、夜間の取り込みでは取得しない）。別表第一が改正されたときや、
 * 取り込みのログに「一覧がない」市区町村が出たときに、取り直す。
 * 対象は、公職選挙法 別表第一が町名を挙げて区域を決めている市区町村（data/normalized の小選挙区から読む）と、
 * 支所の受け持ちの町名で区を決める市区町村（data/reference/office-areas.json。全域に支所の受け持ちがある所は除く）。
 * すでに一覧にある市区町村は取得しない（--all を付けると取り直す）。
 * 原本（ZIP）は data/raw/ に保存する（Git には入れない）。同じ日に取得済みなら、取りにいかない。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { District } from "@gikai-lens/schema";
import { z } from "zod";
import { obtain } from "../fetch/cached.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import { ESTAT_TOWNS, ESTAT_TOWNS_FILE, EstatTownsFile } from "../sources/estat-towns.ts";
import { OFFICE_AREAS_FILE, OfficeAreasFile } from "../sources/koshoku/office-areas.ts";
import { jstDate } from "../util/date.ts";
import { readDbfColumn } from "../util/dbf.ts";
import { readZip } from "../util/zip.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const districts = z
  .array(District)
  .parse(
    JSON.parse(
      await readFile(join(repoRoot, "data/normalized/kokkai/shugiin/districts.json"), "utf8"),
    ),
  );

// 別表が町名を挙げている市区町村（「第N区に属しない区域」と、本庁・支所の管内で決めているものは除く）
const targets = new Map<string, string>();
for (const d of districts) {
  if (d.kind !== "single-member") continue;
  for (const m of d.municipalities.value ?? []) {
    if (!m.partial || !m.code || !m.note) continue;
    if (m.note.endsWith("に属しない区域") || m.note.includes("管内")) continue;
    targets.set(m.code, m.name);
  }
}
console.log(`別表が町名を挙げている市区町村：${targets.size}`);
const offices = OfficeAreasFile.parse(
  JSON.parse(await readFile(join(repoRoot, OFFICE_AREAS_FILE), "utf8")),
).municipalities.filter((m) => !m.coversAll);
for (const m of offices) targets.set(m.code, m.name);
console.log(`支所の受け持ちの町名で決める市区町村：${offices.length}`);

const before = process.argv.includes("--all")
  ? null
  : EstatTownsFile.parse(JSON.parse(await readFile(join(repoRoot, ESTAT_TOWNS_FILE), "utf8")));

const fetcher = new PoliteFetcher({
  hostIntervalsMs: { [ESTAT_TOWNS.host]: ESTAT_TOWNS.minIntervalMs },
  allowedHosts: [ESTAT_TOWNS.host],
});
const today = jstDate();
const municipalities: EstatTownsFile["municipalities"] = [];
let fetched = 0;
for (const [code, name] of [...targets].sort(([a], [b]) => a.localeCompare(b))) {
  const kept = before?.municipalities.find((m) => m.code === code);
  if (kept) {
    municipalities.push(kept);
    continue;
  }
  const url = ESTAT_TOWNS.downloadUrl(code);
  const o = await obtain(fetcher, repoRoot, url, today);
  const dbf = readZip(o.body).find((e) => e.name.toLowerCase().endsWith(".dbf"));
  if (!dbf) throw new Error(`${code}（${name}）：ZIP の中に dbf がありません`);
  const cities = new Set(readDbfColumn(dbf.data, "CITY_NAME").filter((x) => x !== ""));
  const towns = [...new Set(readDbfColumn(dbf.data, "S_NAME").filter((x) => x !== ""))].sort();
  const [city] = cities;
  if (cities.size !== 1 || !city)
    throw new Error(
      `${code}（${name}）：市区町村名が1つではありません（${[...cities].join("、")}）`,
    );
  if (towns.length === 0) throw new Error(`${code}（${name}）：町丁・字の名前がありません`);
  fetched++;
  municipalities.push({
    code,
    name: city,
    url,
    ...(before ? { retrievedAt: today } : {}),
    sha256: o.snapshot.sha256,
    towns,
  });
  console.log(`  ${code} ${city}：町丁・字 ${towns.length}${o.reused ? "（保存済みの原本）" : ""}`);
}

const file = EstatTownsFile.parse({
  title: ESTAT_TOWNS.title,
  publisher: ESTAT_TOWNS.publisher,
  pageUrl: ESTAT_TOWNS.pageUrl,
  licenseId: ESTAT_TOWNS.licenseId,
  retrievedAt: before?.retrievedAt ?? today,
  municipalities,
});
const out = join(repoRoot, ESTAT_TOWNS_FILE);
await mkdir(dirname(out), { recursive: true });
// 市区町村ごとに1行（差分を見やすくするため）
const body = [
  "{",
  ...Object.entries(file)
    .filter(([k]) => k !== "municipalities")
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`),
  '  "municipalities": [',
  file.municipalities.map((m) => `    ${JSON.stringify(m)}`).join(",\n"),
  "  ]",
  "}",
  "",
].join("\n");
await writeFile(out, body);
console.log(
  `書き出しました：${ESTAT_TOWNS_FILE}（市区町村 ${municipalities.length}、取得 ${fetched}）`,
);
