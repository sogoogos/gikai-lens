/**
 * 在職の終わりの日（docs/plan.md の決定事項35）：運営者が公式の資料で確かめて登録したもの
 * （data/curated/departures/{在職のID}.json）を読む。在職・人との突き合わせは normalize/former-members.ts
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { CuratedDeparture } from "@gikai-lens/schema";

export async function readCuratedDepartures(dir: string): Promise<CuratedDeparture[]> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const out: CuratedDeparture[] = [];
  for (const f of files) {
    const where = `data/curated/departures/${f}`;
    const parsed = CuratedDeparture.safeParse(JSON.parse(await readFile(join(dir, f), "utf8")));
    if (!parsed.success) throw new Error(`${where}：形式が違う（${parsed.error.message}）`);
    if (`${parsed.data.membershipId}.json` !== f)
      throw new Error(`${where}：ファイル名が在職の ID（${parsed.data.membershipId}）と違う`);
    out.push(parsed.data);
  }
  return out;
}
