/**
 * 首相官邸の「歴代内閣」の名簿を取り、data/reference/cabinets.json に書く（決定事項90）。
 *   pnpm data:fetch:cabinets
 *
 * 内閣が替わったときや改造のあとに、運営者が行う（夜間の取り込みでは取得しない）。1ページごとに3秒以上あける。
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { obtain } from "../fetch/cached.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import { KANTEI } from "../sources/kantei.ts";
import {
  CABINETS_FILE,
  CabinetsFile,
  cabinetUrl,
  FIRST_CABINET_NO,
  findCabinetNumbers,
  parseCabinetPage,
  REKIDAI_INDEX_URL,
  withHandovers,
} from "../sources/kantei-rekidai.ts";
import { jstDate } from "../util/date.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const fetcher = new PoliteFetcher({
  hostIntervalsMs: { [KANTEI.host]: KANTEI.minIntervalMs },
  allowedHosts: [KANTEI.host],
});
const today = jstDate();
const text = (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b);
const index = await obtain(fetcher, repoRoot, REKIDAI_INDEX_URL, today);
const numbers = findCabinetNumbers(text(index.body)).filter((n) => n >= FIRST_CABINET_NO);
const file: CabinetsFile = {
  publisher: KANTEI.publisher,
  licenseId: KANTEI.licenseId,
  pages: [],
  cabinets: [],
  rows: [],
};
for (const no of numbers) {
  const url = cabinetUrl(no);
  const o = await obtain(fetcher, repoRoot, url, today);
  const page = parseCabinetPage(text(o.body), no);
  file.pages.push({
    no,
    url,
    title: page.title,
    retrievedAt: today,
    sha256: o.snapshot.sha256,
  });
  file.cabinets.push(...page.cabinets);
  file.rows.push(...withHandovers(page.rows));
}
for (const [i, c] of file.cabinets.entries())
  if (i > 0 && (file.cabinets[i - 1]?.startedOn ?? "") > c.startedOn)
    throw new Error(`内閣の始まりの日が前後している：${c.name}`);
CabinetsFile.parse(file);
await mkdir(dirname(join(repoRoot, CABINETS_FILE)), { recursive: true });
await writeFile(join(repoRoot, CABINETS_FILE), linesJson(file));
console.log(
  `書き出しました：${CABINETS_FILE}（第${numbers[0]}代〜第${numbers.at(-1)}代、改造を含めて${file.cabinets.length}の内閣、${file.rows.length}行）`,
);

/** 1件を1行に（差分を見やすくするため） */
function linesJson(f: CabinetsFile): string {
  const list = (k: string, xs: object[]) =>
    `  ${JSON.stringify(k)}: [\n${xs.map((x) => `    ${JSON.stringify(x)}`).join(",\n")}\n  ]`;
  return `{\n  "publisher": ${JSON.stringify(f.publisher)},\n  "licenseId": ${JSON.stringify(f.licenseId)},\n${[list("pages", f.pages), list("cabinets", f.cabinets), list("rows", f.rows)].join(",\n")}\n}\n`;
}
