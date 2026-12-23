/**
 * ビルドのあとに、本文の書体を、書き出したページに出てくる字だけに絞って dist/_astro に作る（考え方は src/lib/body-font.ts）。
 * @font-face は、全ページで読む CSS（Base）の先頭に足し、名前のハッシュを付け直す（/_astro/ は長くキャッシュされるため）
 */
import { createHash } from "node:crypto";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { create } from "fontkitten";
import subsetFont from "subset-font";
import {
  BODY_FONT_WEIGHTS,
  charsOfCode,
  charsOfHtml,
  charsOfInlineCode,
  fontFaces,
  inUnicodeRange,
  splitChars,
} from "../src/lib/body-font.ts";

const dist = join(import.meta.dirname, "../dist");
const require = createRequire(import.meta.url);
const hash = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("base64url").slice(0, 8);

const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name))
  .sort();
const read = (ext: string) =>
  Promise.all(
    files.filter((f) => f.endsWith(ext)).map(async (f) => [f, await readFile(f, "utf8")] as const),
  );

const html = await read(".html");
// 配布用のデータ（/data/）は画面に出さないので、画面があとから読むデータ（/lookup/）だけを見る。検索の結果の題名は、
// このあとの postbuild が HTML から作るので、HTML の字に入っている
const code = [
  ...(await read(".json")).filter(([f]) => f.startsWith(join(dist, "lookup/"))),
  ...(await read(".js")),
];
const top = html.find(([f]) => f === join(dist, "index.html"));
if (!top) throw new Error("トップページがない");
const groups = splitChars(
  html.map(([, s]) => charsOfHtml(s)),
  [...code.map(([, s]) => charsOfCode(s)), ...html.map(([, s]) => charsOfInlineCode(s))],
  // CSS に書いた字（content の記号など）は、どのページで出るか分からないので、はじめから読むファイルに入れる
  new Set([
    ...charsOfHtml(top[1]),
    ...(await read(".css")).flatMap(([, s]) => [...charsOfCode(s)]),
  ]),
);

const packageFile = (name: string) => require.resolve(`@fontsource/noto-sans-jp/${name}`);
const cp = (c: string) => c.codePointAt(0) ?? 0;
const charsIn = (font: Buffer) => {
  const f = create(font);
  if (!("characterSet" in f)) throw new Error("書体のファイルを読めない");
  return new Set(f.characterSet);
};
const made: { weight: number; url: string; chars: string[]; size: number; name: string }[] = [];
/** どのファイルにもない字（端末のフォントで出る） */
const missing = new Set<string>();
const make = async (source: Buffer, chars: string[], weight: number, name: string) => {
  if (chars.length === 0) return;
  // 著作権表示とライセンス（SIL OFL 1.1）の記載は、書体の中に残す
  const data = await subsetFont(source, chars.join(""), {
    targetFormat: "woff2",
    preserveNameIds: [0, 13, 14],
  });
  const file = `noto-sans-jp-${name}-${weight}.${hash(data)}.woff2`;
  await writeFile(join(dist, "_astro", file), data);
  made.push({ weight, url: `/_astro/${file}`, chars, size: data.length, name });
};
for (const weight of BODY_FONT_WEIGHTS) {
  const source = await readFile(packageFile(`files/noto-sans-jp-japanese-${weight}-normal.woff2`));
  const has = charsIn(source);
  const lacking: string[] = [];
  for (const [name, chars] of Object.entries(groups)) {
    lacking.push(...chars.filter((c) => !has.has(cp(c))));
    const found = chars.filter((c) => has.has(cp(c)));
    await make(source, found, weight, name);
  }
  // 上のファイルには、人名の異体字や記号の一部がない。その字だけ、全部の字を細かく分けたファイルから取る
  // （1つ1KB ほど。その字があるページだけが読む）
  const blocks = (await readFile(packageFile(`${weight}.css`), "utf8"))
    .split("@font-face")
    .slice(1);
  const left = new Set(lacking);
  for (const block of blocks) {
    const file = /url\(\.\/(files\/noto-sans-jp-(\d+)-[^)]+\.woff2)\)/.exec(block);
    const range = /unicode-range:\s*([^;]+);/.exec(block)?.[1];
    if (!file?.[1] || !range) continue;
    const listed = [...left].filter((c) => inUnicodeRange(range, cp(c)));
    if (listed.length === 0) continue;
    const part = await readFile(packageFile(file[1]));
    const partHas = charsIn(part);
    const found = listed.filter((c) => partHas.has(cp(c)));
    await make(part, found, weight, `extra${file[2]}`);
    for (const c of found) left.delete(c);
  }
  for (const c of left) missing.add(c);
}

// 全ページで読む CSS（書体の並びを決めている --font-sans がある、ただ1つのファイル）に足す
const css = (await read(".css")).filter(([, s]) => s.includes("--font-sans:"));
const [base] = css;
if (!base || css.length !== 1)
  throw new Error(`本文の書体を足す CSS が ${css.length} 個ある（1個のはず）`);
const [oldPath, oldCss] = base;
const newCss = fontFaces(made) + oldCss;
const oldUrl = `/${relative(dist, oldPath)}`;
const newUrl = oldUrl.replace(/\.[^./]+\.css$/, `.${hash(newCss)}.css`);
if (newUrl === oldUrl) throw new Error(`CSS の名前にハッシュがない：${oldUrl}`);
await writeFile(join(dist, newUrl), newCss);
await rm(oldPath);
let replaced = 0;
for (const [f, s] of html)
  if (s.includes(oldUrl)) {
    await writeFile(f, s.replaceAll(oldUrl, newUrl));
    replaced++;
  }
// スクリプトが CSS を名前で読み込んでいたら、消した名前を指したままになる
if (code.some(([, s]) => s.includes(oldUrl.slice(1))))
  throw new Error(`スクリプトが ${oldUrl} を指している`);
const kb = (ms: typeof made) => `${Math.round(ms.reduce((n, m) => n + m.size, 0) / 1024)}KB`;
const extra = made.filter((m) => m.name.startsWith("extra"));
console.log(
  `本文の書体（大きさは太さ2種の合計）：${Object.entries(groups)
    .map(([name, chars]) => `${name} ${chars.length}字 ${kb(made.filter((m) => m.name === name))}`)
    .join(
      "、",
    )}、足した字 ${new Set(extra.flatMap((m) => m.chars)).size}字 ${kb(extra)}。CSS を ${replaced}/${html.length} ページで差し替えた`,
);
if (missing.size > 0)
  console.log(
    `  書体にないので端末のフォントで出る字：${[...missing].map((c) => `U+${cp(c).toString(16).toUpperCase()}`).join(" ")}`,
  );
