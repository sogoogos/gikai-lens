/**
 * 政党の所属国会議員の一覧（docs/plan.md の決定事項44）：プログラムからの取得ができない党について、運営者がブラウザで
 * 見て登録したもの（data/curated/party-lists/{政党のID}.json）を読む。議員との突き合わせは、取得した一覧と同じ
 * （normalize/party-memberships.ts）
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { CuratedPartyList } from "@gikai-lens/schema";

export async function readCuratedPartyLists(dir: string): Promise<CuratedPartyList[]> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const out: CuratedPartyList[] = [];
  for (const f of files) {
    const where = `data/curated/party-lists/${f}`;
    const parsed = CuratedPartyList.safeParse(JSON.parse(await readFile(join(dir, f), "utf8")));
    if (!parsed.success)
      throw new Error(
        `${where}：形式が違う（${parsed.error.issues.map((i) => `${i.path.join(".")}：${i.message}`).join("、")}）`,
      );
    if (`${parsed.data.partyId}.json` !== f)
      throw new Error(`${where}：ファイル名が政党の ID（${parsed.data.partyId}）と違う`);
    out.push(parsed.data);
  }
  return out;
}
