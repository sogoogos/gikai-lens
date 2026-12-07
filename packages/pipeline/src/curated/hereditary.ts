/**
 * 世襲（docs/plan.md の決定事項22）：運営者が出典を調べて登録したデータ（data/curated/hereditary/{人のID}.json）を読み、
 * 確かめたうえで人（Person）の hereditary に反映する。
 *
 * - 親族関係は本人が公表している記述など、公職は公式の記録で確かめたものだけ（ファイルに出典を書く）
 * - 登録のない議員は「データなし」のまま（「世襲ではない」とは載せない）
 * - 人の ID と氏名が合わない、続柄と親等が食い違う、国会議員・首長・閣僚でない公職がある、などは止める
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CuratedHereditary,
  type CuratedSource,
  type Person,
  type Source,
} from "@gikai-lens/schema";

/** よく使う続柄の親等（ここにある続柄は、親等が合わなければ止める） */
export const RELATION_DEGREES: Record<string, number> = {
  父: 1,
  母: 1,
  子: 1,
  義父: 1,
  義母: 1,
  祖父: 2,
  祖母: 2,
  孫: 2,
  兄: 2,
  弟: 2,
  姉: 2,
  妹: 2,
  義祖父: 2,
  義祖母: 2,
  義兄: 2,
  義弟: 2,
  義姉: 2,
  義妹: 2,
  曾祖父: 3,
  曾祖母: 3,
  曾孫: 3,
  伯父: 3,
  叔父: 3,
  伯母: 3,
  叔母: 3,
  おい: 3,
  めい: 3,
};

/**
 * 世襲の定義に入る公職：国会議員（貴族院を含む）・首長・閣僚。
 * 閣僚は「〇〇大臣」「内閣官房長官」、または「国務大臣（〇〇庁長官）」と書く。副大臣は閣僚ではない。
 * 区長は東京都の特別区の区長だけ（政令指定都市の区長は首長ではないので登録しない。data/curated/README.md）
 */
const OFFICE =
  /^(衆議院議員|参議院議員|貴族院議員|内閣総理大臣|国務大臣(（.+）)?|内閣官房長官|.+大臣|.+(都|道|府|県)知事|.+(市|町|村|区)長)$/;
const NOT_OFFICE = /副大臣$/;

export interface CuratedFile {
  file: string;
  json: unknown;
}

export async function readCuratedHereditary(dir: string): Promise<CuratedFile[]> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort();
  } catch {
    return [];
  }
  return Promise.all(
    names.map(async (file) => ({
      file,
      json: JSON.parse(await readFile(join(dir, file), "utf8")),
    })),
  );
}

const sourceId = (s: CuratedSource) =>
  `src-curated-${createHash("sha256").update(s.url).digest("hex").slice(0, 12)}`;
const noSpace = (s: string) => s.replace(/[\s　]/g, "");

export function applyCuratedHereditary(
  people: Person[],
  files: CuratedFile[],
): { people: Person[]; sources: Source[]; problems: string[]; applied: number } {
  const problems: string[] = [];
  const byId = new Map(people.map((p) => [p.id, p]));
  const sources = new Map<string, Source>();
  const updated = new Map<string, Person>();

  for (const { file, json } of files) {
    const parsed = CuratedHereditary.safeParse(json);
    if (!parsed.success) {
      problems.push(
        `${file}：形式が合わない（${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("、")}）`,
      );
      continue;
    }
    const r = parsed.data;
    if (file !== `${r.personId}.json`)
      problems.push(`${file}：ファイル名が人の ID（${r.personId}）と違う`);
    const person = byId.get(r.personId);
    if (!person) {
      problems.push(`${file}：人 ${r.personId} がデータにいない`);
      continue;
    }
    if (noSpace(person.name.value ?? "") !== noSpace(r.name))
      problems.push(
        `${file}：氏名「${r.name}」がデータの「${person.name.value}」と違う（取り違えのおそれ）`,
      );

    const relatives = r.relatives.map((rel) => {
      const expected = RELATION_DEGREES[rel.relation];
      if (expected !== undefined && expected !== rel.degree)
        problems.push(
          `${file}：${rel.name} の続柄「${rel.relation}」は${expected}親等だが、${rel.degree}と書かれている`,
        );
      for (const o of rel.offices)
        if (!OFFICE.test(o) || NOT_OFFICE.test(o))
          problems.push(`${file}：${rel.name} の公職「${o}」は国会議員・首長・閣僚ではない`);
      const ids = [...rel.relationshipSources, ...rel.officeSources].map((s) => {
        const id = sourceId(s);
        const prev = sources.get(id);
        // 同じ URL を何度も使うときは、いちばん新しく確かめた日にする
        if (!prev || prev.retrievedAt < s.retrievedAt)
          sources.set(id, {
            id,
            url: s.url,
            title: s.title,
            publisher: s.publisher,
            retrievedAt: s.retrievedAt,
            licenseId: s.licenseId,
          });
        return id;
      });
      return {
        relation: rel.relation,
        degree: rel.degree,
        name: rel.name,
        offices: rel.offices,
        sourceIds: [...new Set(ids)],
      };
    });
    const first = relatives[0]?.sourceIds?.[0];
    if (!first) continue;
    updated.set(person.id, {
      ...person,
      hereditary: {
        value: { hasRelative: true, relatives },
        sourceId: first,
        note: `運営者が出典で確かめて登録（${r.checkedAt}）`,
      },
    });
  }
  return {
    people: people.map((p) => updated.get(p.id) ?? p),
    sources: [...sources.values()],
    problems,
    applied: updated.size,
  };
}
