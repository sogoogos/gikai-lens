/**
 * 世襲（docs/plan.md の決定事項22）：運営者が出典を調べて登録したデータ（data/curated/hereditary/{人のID}.json）を読み、
 * 確かめたうえで人（Person）の hereditary に反映する。
 *
 * - 親族関係は本人が公表している記述など、公職は公式の記録で確かめたものだけ（ファイルに出典を書く）
 * - 登録のない議員は「データなし」のまま（「世襲ではない」とは載せない）
 * - 人の ID と氏名が合わない、続柄が表にない・親等と食い違う、国会議員・首長・閣僚でない公職がある、などは止める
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

/**
 * 続柄の親等。登録できる続柄は、この表にあるものだけ（表にない続柄は止める。親等を確かめて表に足してから登録する）。
 * 親等が合わなければ止める
 */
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
  曽祖父: 3,
  曽祖母: 3,
  曽孫: 3,
  伯父: 3,
  叔父: 3,
  伯母: 3,
  叔母: 3,
  // 出典に「おじ」「おば」とだけあり、伯父・叔父（伯母・叔母）のどちらか分からないとき
  おじ: 3,
  おば: 3,
  おい: 3,
  めい: 3,
  甥: 3,
  姪: 3,
};

/**
 * 東京都の特別区（区長が首長になる区）。中央区・港区・北区は政令指定都市にも同じ名前の区があるので、
 * 「東京都中央区長」のように都の名前を付けたものだけを通す（SPECIAL_WARDS_WITH_TOKYO）
 */
export const SPECIAL_WARDS = [
  "千代田",
  "新宿",
  "文京",
  "台東",
  "墨田",
  "江東",
  "品川",
  "目黒",
  "大田",
  "世田谷",
  "渋谷",
  "中野",
  "杉並",
  "豊島",
  "荒川",
  "板橋",
  "練馬",
  "足立",
  "葛飾",
  "江戸川",
];
export const SPECIAL_WARDS_WITH_TOKYO = ["中央", "港", "北"];

/**
 * 世襲の定義に入る公職：国会議員（貴族院を含む）・首長・閣僚。
 * 閣僚は「〇〇大臣」「内閣官房長官」、または「国務大臣（〇〇庁長官）」と書く。副大臣は閣僚ではない。
 * 市町村長は、副市長・副町長・副村長を除く。
 * 区長は東京都の特別区の区長だけ（政令指定都市の区長は首長ではないので登録しない。data/curated/README.md）
 */
const OFFICE = new RegExp(
  `^(衆議院議員|参議院議員|貴族院議員|内閣総理大臣|国務大臣(（.+）)?|内閣官房長官|.+大臣|.+(都|道|府|県)知事|.+(?<!副)(市|町|村)長|(東京都)?(${SPECIAL_WARDS.join("|")})区長|東京都(${SPECIAL_WARDS_WITH_TOKYO.join("|")})区長)$`,
);
/**
 * 「大臣」「市長」などで終わっても公職でないもの（#46）：
 * 副大臣、宮中・太政官の職（内大臣・宮内大臣・太政大臣・左大臣・右大臣。内閣に属さない）、政党の役職、
 * 影の内閣の役職（ネクスト〇〇大臣、影の内閣、次の内閣・NC、明日の内閣、シャドウ・キャビネット）
 */
const NOT_OFFICE_WORDS = [
  "党",
  "ネクスト",
  "影の",
  "次の内閣",
  "明日の内閣",
  "NC",
  "ＮＣ",
  "シャドウ",
  "シャドー",
];
const NOT_OFFICE = new RegExp(`副大臣$|(内|太政|左|右)大臣$|${NOT_OFFICE_WORDS.join("|")}`);
/** 1つの欄に公職を2つ以上書いたもの（かっこの中の「・」などは数えない。「国務大臣（沖縄・北方対策担当）」） */
const SEVERAL_OFFICES = /[・･、､，,;；/／\s　]/;
const withoutParens = (o: string): string => {
  const t = o.replace(/（[^（）]*）/g, "");
  return t === o ? t : withoutParens(t);
};
const isOffice = (o: string) =>
  OFFICE.test(o) && !NOT_OFFICE.test(o) && !SEVERAL_OFFICES.test(withoutParens(o));

/** 世襲の登録を反映する前の値（登録のない議員は、このまま「データなし」） */
export const unregisteredHereditary = (sourceId: string): Person["hereditary"] => ({
  value: null,
  sourceId,
  note: "出典で確かめたものだけを載せる（まだ登録していない）",
});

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
      if (expected === undefined)
        problems.push(
          `${file}：${rel.name} の続柄「${rel.relation}」が表（RELATION_DEGREES）にない（親等を確かめて表に足してから登録する）`,
        );
      else if (expected !== rel.degree)
        problems.push(
          `${file}：${rel.name} の続柄「${rel.relation}」は${expected}親等だが、${rel.degree}と書かれている`,
        );
      for (const o of rel.offices)
        if (!isOffice(o))
          problems.push(
            `${file}：${rel.name} の公職「${o}」は国会議員・首長・閣僚ではない（1つの欄には1つの公職を書く）`,
          );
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
