/**
 * ビルドのあとに、本文の書体を、書き出したページに出てくる字だけに絞って dist/_astro に作る（考え方は src/lib/body-font.ts）。
 * @font-face は、全ページで読む CSS（Base）の先頭に足し、名前のハッシュを付け直す（/_astro/ は長くキャッシュされるため）
 */
import { createHash } from "node:crypto";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import subsetFont from "subset-font";
import {
  BODY_FONT_WEIGHTS,
  charsOfCode,
  charsOfHtml,
  fontFaces,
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
// 配布用のデータ（/data/）は画面に出さないので、画面があとから読むデータ（郵便番号と、検索の結果の題名）だけを見る
const screenData = (f: string) =>
  f.startsWith(join(dist, "lookup/")) || f === join(dist, "search-titles.json");
const code = [...(await read(".json")).filter(([f]) => screenData(f)), ...(await read(".js"))];
const { common, rest } = splitChars(
  html.map(([, s]) => charsOfHtml(s)),
  code.map(([, s]) => charsOfCode(s)),
);

const made = [];
for (const weight of BODY_FONT_WEIGHTS) {
  const source = await readFile(
    require.resolve(`@fontsource/noto-sans-jp/files/noto-sans-jp-japanese-${weight}-normal.woff2`),
  );
  for (const [name, chars] of [
    ["common", common],
    ["rest", rest],
  ] as const) {
    // 著作権表示とライセンス（SIL OFL 1.1）の記載は、書体の中に残す
    const data = await subsetFont(source, chars.join(""), {
      targetFormat: "woff2",
      preserveNameIds: [0, 13, 14],
    });
    const file = `noto-sans-jp-${name}-${weight}.${hash(data)}.woff2`;
    await writeFile(join(dist, "_astro", file), data);
    made.push({
      weight,
      url: `/_astro/${file}`,
      chars: name === "common" ? chars : null,
      size: data.length,
    });
  }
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
console.log(
  `本文の書体：よく出る字 ${common.length}・そのほか ${rest.length}、${made.map((m) => `${m.weight}${m.chars ? "（よく出る字）" : ""} ${Math.round(m.size / 1024)}KB`).join("、")}。CSS を ${replaced}/${html.length} ページで差し替えた`,
);
