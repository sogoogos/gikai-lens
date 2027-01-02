/**
 * 2013年9月29日までの副大臣・大臣政務官・政務次官などを、国会会議録の発言者の肩書きで調べ、
 * data/reference/cabinet-speech-posts.json に書く（決定事項90）。
 *   pnpm data:fetch:cabinet-speech-posts          まだ調べていない人だけを調べる
 *   pnpm data:fetch:cabinet-speech-posts --local  取得せず、手元の記録からだけ書き直す
 *
 * 運営者が行う（夜間の取り込みでは取得しない）。1人ずつ、取得し終えてから5秒あける（全員だと1時間あまり）。
 * 手元の記録（data/raw/cabinet-speech-posts/。Git には入れない）に残すのは、肩書き・日付・URL だけで、発言の本文は残さない
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { loadDataset } from "@gikai-lens/core/node";
import { readCuratedCabinetPosts } from "../curated/cabinet-posts.ts";
import { PoliteFetcher } from "../fetch/http.ts";
import { writtenNames } from "../normalize/cabinet-history.ts";
import { CABINETS_FILE, CabinetsFile } from "../sources/kantei-rekidai.ts";
import {
  CABINET_SPEECH_POSTS_FILE,
  CabinetSpeechPostsFile,
  SPEECH_POSITIONS,
  SPEECH_POSTS_RANGE,
  speechPosts,
  type TitledSpeech,
} from "../sources/ndl-cabinet-posts.ts";
import { NDL, parseSpeechPage, speechQueryUrl } from "../sources/ndl-speech.ts";
import { jstDate } from "../util/date.ts";
import { comparableName, comparableReading } from "../util/japanese-name.ts";

/** 1人分の検索の結果。読みか氏名が同じ発言者の、肩書きつきの発言（読みが同じ別の人を含む） */
interface Searched {
  searchedOn: string;
  speeches: (TitledSpeech & { speaker: string })[];
}

const repoRoot = resolve(import.meta.dirname, "../../../..");
const local = process.argv.includes("--local");
const readJson = async (path: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
};
const cacheDir = join(repoRoot, "data/raw/cabinet-speech-posts");
await mkdir(cacheDir, { recursive: true });
const { cabinets } = CabinetsFile.parse(await readJson(join(repoRoot, CABINETS_FILE)));
const outPath = join(repoRoot, CABINET_SPEECH_POSTS_FILE);
const before = CabinetSpeechPostsFile.nullable().parse(await readJson(outPath));
const { people } = await loadDataset(join(repoRoot, "data/normalized"));
const curated = new Map(
  (await readCuratedCabinetPosts(join(repoRoot, "data/curated/cabinet-posts"))).map((c) => [
    c.personId,
    c,
  ]),
);
const fetcher = new PoliteFetcher({
  hostIntervalsMs: { [NDL.host]: NDL.minIntervalMs },
  allowedHosts: [NDL.host],
});

const out: CabinetSpeechPostsFile = {
  publisher: NDL.publisher,
  licenseId: NDL.licenseId,
  ...SPEECH_POSTS_RANGE,
  searched: {},
  posts: [],
};
const sorted = [...people].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
for (const p of sorted) {
  const name = p.name.value;
  const kana = (p.nameKana.value ?? "").replace(/[\s　]/g, "");
  if (!name) continue;
  const names = writtenNames(p);
  for (const n of curated.get(p.id)?.recordNames ?? []) names.add(comparableName(n));
  const path = join(cacheDir, `${p.id}.json`);
  let found = (await readJson(path)) as Searched | null;
  if (!found && before?.searched[p.id]) {
    out.searched[p.id] = before.searched[p.id] as string;
    out.posts.push(...before.posts.filter((x) => x.personId === p.id));
    continue;
  }
  if (!found && local) continue;
  if (!found) {
    found = { searchedOn: jstDate(), speeches: [] };
    for (let startRecord: number | null = 1; startRecord !== null; ) {
      const url = speechQueryUrl({
        speaker: kana || name,
        position: SPEECH_POSITIONS,
        ...SPEECH_POSTS_RANGE,
        startRecord,
      });
      const res = await fetcher.get(url);
      const page = parseSpeechPage(JSON.parse(new TextDecoder().decode(res.body)), url);
      for (const r of page.records)
        if (
          names.has(comparableName(r.speaker)) ||
          (kana && comparableReading(r.speakerYomi ?? "") === comparableReading(kana))
        )
          found.speeches.push({
            title: r.speakerPosition ?? "",
            date: r.date,
            url: r.speechURL,
            speaker: r.speaker,
          });
      startRecord = page.nextRecordPosition;
    }
    await writeFile(path, `${JSON.stringify(found)}\n`);
  }
  const own = found.speeches.filter((x) => names.has(comparableName(x.speaker)));
  const others = new Set(found.speeches.filter((x) => !own.includes(x)).map((x) => x.speaker));
  if (others.size > 0)
    console.log(
      `  ！ ${p.id}：読みが同じで、氏名の書き方が違う発言者がいる（${[...others].join("、")}）。同じ人なら data/curated/cabinet-posts/ に登録する`,
    );
  out.searched[p.id] = found.searchedOn;
  out.posts.push(...speechPosts(own, cabinets).map((x) => ({ personId: p.id, name, ...x })));
}
CabinetSpeechPostsFile.parse(out);
const { searched, posts, ...head } = out;
await writeFile(
  outPath,
  `{\n${Object.entries(head)
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},\n`)
    .join("")}  "searched": {\n${Object.entries(searched)
    .map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
    .join(",\n")}\n  },\n  "posts": [\n${posts
    .map((x) => `    ${JSON.stringify(x)}`)
    .join(",\n")}\n  ]\n}\n`,
);
console.log(
  `書き出しました：${CABINET_SPEECH_POSTS_FILE}（調べた人 ${Object.keys(searched).length}人、役職 ${posts.length}件）`,
);
