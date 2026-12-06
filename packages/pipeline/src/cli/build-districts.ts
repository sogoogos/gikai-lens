/**
 * 公職選挙法の別表・郵便番号データ・北海道の振興局の所管区域の表から、選挙区と「郵便番号 → 選挙区」を組み立てて確かめる。
 *   pnpm data:build:districts
 * 結果は data/work/（Git の対象外）に書き出す。実データとして data/normalized/ に入れるのは、運営者の確認後。
 */
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { obtain } from "../fetch/cached.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import { appendixTable, type LawData, lawDataUrl } from "../sources/egov-law.ts";
import {
  HOKKAIDO_BUREAU,
  pageUpdatedOn,
  parseBureauTable,
  REVIEWED_TABLE_SHA256,
  tableDigest,
} from "../sources/hokkaido-bureau.ts";
import { JAPANPOST, parseUtfKenAll } from "../sources/japanpost.ts";
import {
  type BureauAreas,
  buildCoverage,
  bureauShortName,
  muniKey,
  resolvePostal,
} from "../sources/koshoku/resolve.ts";
import {
  KOSHOKU_LAW_ID,
  PREFECTURES,
  parseCouncillorDistricts,
  parsePrBlocks,
  parseSingleMemberDistricts,
} from "../sources/koshoku/tables.ts";
import { readZip } from "../util/zip.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const fetcher = new PoliteFetcher();
const problems: string[] = [];
const check = (ok: boolean, message: string) => {
  if (!ok) problems.push(message);
};

// 1. 取得（同じ日に取得済みなら再利用）
const jp = await obtain(fetcher, repoRoot, JAPANPOST.zipUrl);
const law = await obtain(fetcher, repoRoot, lawDataUrl(KOSHOKU_LAW_ID));
const hkd = await obtain(fetcher, repoRoot, HOKKAIDO_BUREAU.url);
for (const [label, o] of [
  ["郵便番号データ", jp],
  ["公職選挙法", law],
  ["北海道の振興局の所管区域", hkd],
] as const) {
  console.log(
    `${label}：${o.reused ? "保存済みの原本" : "取得"} ${o.snapshot.path}（sha256 ${o.snapshot.sha256.slice(0, 12)}…）`,
  );
}

// 2. 読み込み
const csv = readZip(jp.body).find((e) => e.name.toLowerCase().endsWith(".csv"));
if (!csv) throw new Error("ZIP の中に CSV がありません");
const towns = parseUtfKenAll(new TextDecoder("utf-8", { fatal: true }).decode(csv.data));
const lawData = JSON.parse(new TextDecoder().decode(law.body)) as LawData;
console.log(
  `公職選挙法：${lawData.revision_info.law_revision_id}（施行 ${lawData.revision_info.amendment_enforcement_date ?? "不明"}）`,
);

const root = lawData.law_full_text;
const singles = parseSingleMemberDistricts(appendixTable(root, "別表第一"));
const blocks = parsePrBlocks(appendixTable(root, "別表第二"));
const councillor = parseCouncillorDistricts(appendixTable(root, "別表第三"));

// 3. 法律の数字との突き合わせ（公職選挙法第4条：小選挙区 289・比例 176、参議院 選挙区 148）
check(singles.length === 289, `小選挙区の数が ${singles.length}（289 のはず）`);
const prSeats = blocks.reduce((s, b) => s + b.seats, 0);
check(
  blocks.length === 11 && prSeats === 176,
  `比例ブロック ${blocks.length}・議員数 ${prSeats}（11・176 のはず）`,
);
const cSeats = councillor.reduce((s, d) => s + d.seats, 0);
check(cSeats === 148, `参議院選挙区の議員数が ${cSeats}（148 のはず）`);
for (const p of PREFECTURES) {
  const inBlocks = blocks.filter((b) => b.prefNames.includes(p.name)).length;
  const inCouncillor = councillor.filter((d) => d.prefNames.includes(p.name)).length;
  const nSingles = singles.filter((s) => s.prefName === p.name).length;
  check(inBlocks === 1, `${p.name} が比例ブロックに ${inBlocks} 回`);
  check(inCouncillor === 1, `${p.name} が参議院選挙区に ${inCouncillor} 回`);
  check(nSingles > 0, `${p.name} の小選挙区がない`);
  const numbers = singles.filter((s) => s.prefName === p.name).map((s) => s.number);
  check(
    numbers.every((n, i) => n === i + 1),
    `${p.name} の区の番号が連番でない（${numbers.join(",")}）`,
  );
  // 都道府県コードと名前の対応を、郵便番号データで確かめる
  const jpName = towns.find((t) => t.prefCode === p.code)?.prefName;
  check(jpName === p.name, `都道府県コード ${p.code}：${p.name} ≠ 郵便番号データの ${jpName}`);
}

// 北海道の振興局の所管区域：表が確認済みのものと同じで、別表第一の管内と1対1に対応すること
const hkdHtml = new TextDecoder("utf-8", { fatal: true }).decode(hkd.body);
const bureauRows = parseBureauTable(hkdHtml);
const digest = tableDigest(bureauRows);
console.log(
  `北海道の振興局の所管区域：${bureauRows.length}局・町村 ${bureauRows.reduce((n, r) => n + r.municipalities.length, 0)}（ページの更新日 ${pageUpdatedOn(hkdHtml) ?? "不明"}）`,
);
check(
  digest === REVIEWED_TABLE_SHA256,
  `北海道の振興局の所管区域の表が、確認済みのものから変わっています（${digest}）。公職選挙法第13条第3項により小選挙区は従前の区域のままなので、変更点を確かめてから REVIEWED_TABLE_SHA256 を更新してください`,
);
const hokkaido = PREFECTURES.find((p) => p.name === "北海道");
const lawBureaus = new Set(
  singles
    .filter((s) => s.prefName === "北海道")
    .flatMap((s) => s.areas.map((a) => a.text))
    .filter((t) => /振興局管内$/.test(t))
    .map((t) => bureauShortName(t, "北海道")),
);
const tableBureaus = new Set(bureauRows.map((r) => r.name));
check(
  lawBureaus.size === tableBureaus.size && [...lawBureaus].every((b) => tableBureaus.has(b)),
  `別表第一の振興局（${[...lawBureaus].join("、")}）と所管区域の表の局（${[...tableBureaus].join("、")}）が合わない`,
);
const bureauAreas: BureauAreas = new Map(
  bureauRows.map((r) => [muniKey(hokkaido?.code ?? "01", r.name), r.municipalities]),
);

// 4. 郵便番号との突き合わせ
const munisByPref = new Map<string, Set<string>>();
for (const t of towns) {
  const s = munisByPref.get(t.prefCode) ?? new Set<string>();
  s.add(t.municipalityName);
  munisByPref.set(t.prefCode, s);
}
const index = buildCoverage(singles, munisByPref, bureauAreas);
const covered = new Set([...index.byMuni.values()].flatMap((es) => es.map((e) => e.district)));
for (const s of singles) {
  const p = PREFECTURES.find((x) => x.name === s.prefName);
  check(
    covered.has(`${p?.code}-${s.number}`),
    `${s.prefName}第${s.number}区に当たる市区町村がない`,
  );
}
const postal = resolvePostal(towns, index);

const unresolvedBureau = postal.filter((p) => p.reasons.includes("bureau-unresolved")).length;
check(
  unresolvedBureau === 0,
  `振興局・支庁の管内で区が決まらない郵便番号が ${unresolvedBureau} 件（所管区域の表と郵便番号データが合わない）`,
);
const single = postal.filter((p) => p.candidates.length === 1).length;
const multi = postal.filter((p) => p.candidates.length > 1);
const none = postal.filter((p) => p.candidates.length === 0);
const pct = (n: number) => `${((n / postal.length) * 100).toFixed(1)}%`;
console.log(
  `\n郵便番号 ${postal.length} 件のうち、小選挙区が1つに決まる ${single}（${pct(single)}）、候補が複数 ${multi.length}（${pct(multi.length)}）、見つからない ${none.length}`,
);

const reasonCount = new Map<string, number>();
for (const p of multi) for (const r of p.reasons) reasonCount.set(r, (reasonCount.get(r) ?? 0) + 1);
console.log(`候補が複数になる理由：${[...reasonCount].map(([r, n]) => `${r} ${n}`).join("、")}`);
const byPref = new Map<string, number>();
for (const p of multi) {
  const pc = p.candidates[0]?.split("-")[0] ?? "";
  byPref.set(pc, (byPref.get(pc) ?? 0) + 1);
}
console.log(
  `候補が複数の多い都道府県：${[...byPref]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([c, n]) => `${PREFECTURES.find((p) => p.code === c)?.name} ${n}`)
    .join("、")}`,
);

if (index.warnings.length > 0) {
  console.log(`\n郵便番号データと名前が合わない区域（${index.warnings.length}件）：`);
  for (const w of index.warnings.slice(0, 30)) console.log(`  - ${w}`);
}
if (index.renamed.length > 0) {
  console.log(
    `\n別表の名前が今の市区町村名にない区域（従前の区域のまま。新しい区からは決められない）：`,
  );
  for (const r of index.renamed) console.log(`  - ${r.lawName}（${r.district}）`);
}
if (index.bureaus.length > 0) {
  const prefs = [...new Set(index.bureaus.map((b) => b.prefCode))];
  console.log(
    `振興局・支庁の管内：${prefs.map((c) => `${PREFECTURES.find((p) => p.code === c)?.name} ${index.bureaus.filter((b) => b.prefCode === c).length}件`).join("、")}`,
  );
}

const outDir = resolve(repoRoot, "data/work");
await mkdir(outDir, { recursive: true });
await writeFile(
  resolve(outDir, "postal-districts.json"),
  `${JSON.stringify({ law: lawData.revision_info.law_revision_id, japanpost: jp.snapshot.sha256, hokkaidoBureau: hkd.snapshot.sha256, postal }, null, 0)}\n`,
);
await writeFile(
  resolve(outDir, "single-member-districts.json"),
  `${JSON.stringify(singles, null, 2)}\n`,
);
console.log(`\n書き出し：data/work/postal-districts.json、data/work/single-member-districts.json`);

if (problems.length > 0) {
  console.error(`\n確認に失敗（${problems.length}件）：`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log("法律の数字との突き合わせ：OK");
