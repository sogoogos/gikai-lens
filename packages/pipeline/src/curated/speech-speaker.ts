/**
 * 国会会議録での読み（docs/plan.md の決定事項24）：会議録での読みの書き方が、衆議院のサイトのふりがなと違う議員について、
 * 運営者が会議録で本人の発言と確かめて登録したもの（data/curated/speech-speaker/{人のID}.json）を読む。
 *
 * - ファイル名は人の ID と同じ
 * - 登録の氏名がデータの氏名と（空白を除いて）違う、人がいない、などは止める
 * - 発言件数では、登録した読みでも検索し、読みと氏名が登録と同じ発言を本人の発言として数える
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { CuratedSpeechSpeaker, type Person } from "@gikai-lens/schema";

/** 発言件数で使う、会議録での読みと氏名の表記 */
export interface SpeakerAlias {
  yomi: string;
  name: string;
  /** 運営者が確かめた日 */
  checkedAt: string;
}

export async function readCuratedSpeechSpeakers(dir: string): Promise<CuratedSpeechSpeaker[]> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const out: CuratedSpeechSpeaker[] = [];
  for (const f of files) {
    const parsed = CuratedSpeechSpeaker.safeParse(JSON.parse(await readFile(join(dir, f), "utf8")));
    if (!parsed.success)
      throw new Error(`data/curated/speech-speaker/${f}：形式が違う（${parsed.error.message}）`);
    if (`${parsed.data.personId}.json` !== f)
      throw new Error(
        `data/curated/speech-speaker/${f}：ファイル名が人の ID（${parsed.data.personId}）と違う`,
      );
    out.push(parsed.data);
  }
  return out;
}

const noSpace = (s: string) => s.replace(/[\s　]/g, "");

/** 登録を人と突き合わせ、発言件数で使う形にする。合わない登録は問題として返す */
export function speakerAliases(
  entries: CuratedSpeechSpeaker[],
  people: Person[],
): { aliases: Map<string, SpeakerAlias>; problems: string[] } {
  const personById = new Map(people.map((p) => [p.id, p]));
  const aliases = new Map<string, SpeakerAlias>();
  const problems: string[] = [];
  for (const e of entries) {
    const p = personById.get(e.personId);
    const where = `data/curated/speech-speaker/${e.personId}.json`;
    if (!p) {
      problems.push(`${where}：人 ${e.personId} がいない`);
      continue;
    }
    if (noSpace(p.name.value ?? "") !== noSpace(e.name)) {
      problems.push(`${where}：氏名「${e.name}」がデータの氏名「${p.name.value ?? ""}」と違う`);
      continue;
    }
    if (noSpace(p.nameKana.value ?? "") === e.speakerYomi) {
      problems.push(`${where}：会議録での読みが、衆議院のサイトのふりがなと同じ（登録はいらない）`);
      continue;
    }
    aliases.set(e.personId, {
      yomi: e.speakerYomi,
      name: e.speakerName ?? (p.name.value as string),
      checkedAt: e.checkedAt,
    });
  }
  return { aliases, problems };
}
