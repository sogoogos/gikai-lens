/**
 * 歴代の内閣での役職の突き合わせを補う登録（data/curated/cabinet-posts/{人のID}.json。決定事項90）を読む。
 * ファイル名は人の ID と同じ
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { CuratedCabinetPosts, CuratedCabinetTurnover } from "@gikai-lens/schema";

/** 名簿が入れ替えのあとの顔ぶれしか載せていない内閣の、入れ替えの日の出典（data/curated/cabinet-turnover.json） */
export async function readCuratedCabinetTurnover(path: string): Promise<CuratedCabinetTurnover> {
  return CuratedCabinetTurnover.parse(JSON.parse(await readFile(path, "utf8")));
}

export async function readCuratedCabinetPosts(dir: string): Promise<CuratedCabinetPosts[]> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const out: CuratedCabinetPosts[] = [];
  for (const f of files) {
    const parsed = CuratedCabinetPosts.safeParse(JSON.parse(await readFile(join(dir, f), "utf8")));
    if (!parsed.success)
      throw new Error(`data/curated/cabinet-posts/${f}：形式が違う（${parsed.error.message}）`);
    if (`${parsed.data.personId}.json` !== f)
      throw new Error(
        `data/curated/cabinet-posts/${f}：ファイル名が人の ID（${parsed.data.personId}）と違う`,
      );
    out.push(parsed.data);
  }
  return out;
}
