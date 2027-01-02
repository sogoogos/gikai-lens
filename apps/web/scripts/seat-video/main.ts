/**
 * 議席の移り変わりの動画を作る（決定事項92）。X などに載せる縦長の動画で、サイトには載せない。
 *
 * 使い方：pnpm video:seats <出力先.mp4>
 *
 * - いまは衆議院だけ（参議院は図が2つの輪なので、まだ作れない）
 * - 運営者の Mac で動かす：絵は手元の Google Chrome で1コマずつ描き、動画には macOS の機能（encode.swift）でする。
 *   外部のサイトにはつながない（Chrome が自分で行う更新の確かめなども、つながらない指定で止める）
 * - 数・並び・色は、選挙の結果のページの図と同じ計算から取る。サンプルデータでは作らない
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { Round } from "./motion.ts";
import { FPS } from "./motion.ts";
import type { VideoData } from "./page.ts";

const CHROME =
  process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SIZE = { width: 1080, height: 1920 };
/** 同時に描く数 */
const PARTS = 3;
/** 党派の名前の欄は、2列×6段 */
const MAX_PARTIES = 12;
const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, "../..");
process.env.GIKAI_DATA_DIR_ABS = resolve(web, "../..", process.env.DATA_DIR || "data/normalized");

const out = process.argv[2];
if (!out?.endsWith(".mp4")) throw new Error("使い方：pnpm video:seats <出力先.mp4>");
const folder = await stat(dirname(resolve(out))).catch(() => null);
if (!folder?.isDirectory()) throw new Error(`出力先のフォルダがない：${dirname(resolve(out))}`);
if (process.platform !== "darwin") throw new Error("macOS の機能で動画にするので、Mac で動かす");

const { isSample, resolveSource, shugiin } = await import("../../src/lib/data.ts");
const { MADE } = await import("../../src/lib/card-image.ts");
const { ringSeats } = await import("../../src/lib/election-seats.ts");
const { ringsOf, timelineRounds } = await import("../../src/lib/elections.ts");
const { PALETTE } = await import("../../src/lib/palette.ts");
const { isPreliminary } = await import("../../src/lib/preliminary.ts");
const { siteConfig } = await import("../../../../gikai-lens.config.ts");
if (isSample) throw new Error("サンプルデータでは作らない");

const timeline = timelineRounds(shugiin);
const rounds: Round[] = timeline.map((r) => {
  const [group] = r.groups;
  const parties = group.parties.map((p) => ({ name: p.party, n: p.n, color: p.color }));
  return {
    date: r.date,
    kai: /第\d+回/.exec(r.name)?.[0] ?? r.name,
    total: r.total,
    parties,
    seats: ringSeats(ringsOf(r)).map((s) => ({
      x: Number(s.x),
      y: Number(s.y),
      r: Number(s.r),
      color: s.color,
      party: parties[s.block]?.name ?? "",
    })),
  };
});
const yearOf = (r: { date: string } | undefined) => r?.date.slice(0, 4);
for (const r of rounds) {
  if (r.parties.length > MAX_PARTIES)
    throw new Error(
      `${r.kai}：党派が${r.parties.length}ある。名前の欄に収まらないので、並べ方を見直す`,
    );
  for (const p of r.parties)
    if (r.seats.filter((s) => s.party === p.name).length !== p.n)
      throw new Error(`${r.kai} ${p.name}：席の数が人数と違う`);
}

// 速報結果の回は、ある回から後ろに続いているときだけ「〇年からの人数は」と書ける
const sources = timeline.map((r) => {
  const id = r.groups[0].sourceId;
  if (!id) throw new Error(`${r.name}：出典がない`);
  return resolveSource(id);
});
const firstPreliminary = sources.findIndex(isPreliminary);
if (firstPreliminary >= 0 && !sources.slice(firstPreliminary).every(isPreliminary))
  throw new Error("速報結果の回が続いていない。注の文を見直す");
const publishers = [...new Set(sources.map((s) => s.publisher))].join("・");
const note = [
  "選挙の時点の当選者を、1人1席で表した模式図です。席の左右の位置や色に、政治的な意味はありません。",
  firstPreliminary >= 0
    ? `${yearOf(rounds[firstPreliminary])}年からの人数は、${sources[firstPreliminary]?.publisher}の速報結果によります。`
    : "",
].join("");

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const fonts = [
  "@fontsource/noto-sans-jp/400.css",
  "@fontsource/noto-sans-jp/700.css",
  "@fontsource-variable/inter/index.css",
  "@fontsource/zen-maru-gothic/700.css",
].map((f) => `<link rel="stylesheet" href="${pathToFileURL(join(web, "node_modules", f))}" />`);
const data: VideoData = { rounds, palette: PALETTE };
const fields: Record<string, string> = {
  fonts: fonts.join(""),
  mark: (await readFile(join(web, "public/favicon.svg"), "utf8")).replace(
    /<title>.*?<\/title>/,
    "",
  ),
  logo: escapeHtml(siteConfig.logoText),
  title: escapeHtml(`${shugiin.name}選挙の当選者`),
  span: `${yearOf(rounds[0])}年から${yearOf(rounds.at(-1))}年まで、${rounds.length}回の総選挙`,
  note: escapeHtml(note),
  source: escapeHtml(`出典：${publishers}の資料${new Set(sources).size}件。${MADE}`),
  url: escapeHtml(new URL(siteConfig.siteUrl).host),
  data: JSON.stringify(data).replaceAll("<", "\\u003c"),
};

/** 開いた Chrome。1つでも失敗したら、残りも閉じる */
const browsers: ChildProcess[] = [];
const work = await mkdtemp(join(tmpdir(), "seat-video-"));
try {
  const template = await readFile(join(here, "page.html"), "utf8");
  await writeFile(
    join(work, "page.html"),
    template.replace(/"\{\{(data)\}\}"|\{\{(\w+)\}\}/g, (_, json?: string, text?: string) => {
      const key = json ?? text ?? "";
      const value = fields[key];
      if (value === undefined) throw new Error(`{{${key}}} に入れるものがない`);
      return value;
    }),
  );
  for (const name of ["motion", "page"]) {
    const source = await readFile(join(here, `${name}.ts`), "utf8");
    const js = stripTypeScriptTypes(source).replace('"./motion.ts"', '"./motion.js"');
    await writeFile(join(work, `${name}.js`), js);
  }
  const frames = join(work, "frames");
  await mkdir(frames);
  let cause: unknown;
  const parts = await Promise.all(
    Array.from({ length: PARTS }, (_, part) =>
      drawFrames(join(work, `chrome-${part}`), frames, part).catch((e: unknown) => {
        cause ??= e;
        for (const b of browsers) b.kill();
        return [];
      }),
    ),
  );
  if (cause) throw cause;
  const keys = parts[0] ?? [];
  await writeFile(join(frames, "order.txt"), keys.join("\n"));
  const run = promisify(execFile);
  await run("swiftc", [
    "-O",
    "-suppress-warnings",
    join(here, "encode.swift"),
    "-o",
    join(work, "encode"),
  ]);
  // 一時フォルダに作ってから写す（失敗したときに、前に作った動画を壊さない）
  const made = join(work, "video.mp4");
  const { stdout } = await run(join(work, "encode"), [frames, made, String(FPS)]);
  await copyFile(made, resolve(out));
  console.log(`できた：${resolve(out)}（${(keys.length / FPS).toFixed(1)}秒・${stdout.trim()}）`);
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

/** PARTS に分けた1つ分のコマを描く。全部のコマの絵の名前を返す */
async function drawFrames(profile: string, frames: string, part: number): Promise<string[]> {
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--hide-scrollbars",
      "--allow-file-access-from-files",
      "--no-first-run",
      // Chrome が自分で外へつながないようにする。画面が使うのは手元のファイルだけ
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--proxy-server=http://127.0.0.1:1",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  browsers.push(chrome);
  // 開けないとき（error）と、途中で終わったとき（exit）。どちらも、待ったままにしないで失敗にする
  const ended = new Promise<Error>((done) => {
    chrome.once("error", (e) => done(new Error(`Chrome を開けない：${e.message}`)));
    chrome.once("exit", () => done(new Error("Chrome が途中で終わった")));
  });
  try {
    return await Promise.race([
      drawPart(profile, frames, part),
      ended.then((e) => Promise.reject(e)),
    ]);
  } finally {
    chrome.kill();
    await ended;
  }
}

async function drawPart(profile: string, frames: string, part: number): Promise<string[]> {
  const page = await connect(profile);
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...SIZE,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page.send("Page.navigate", { url: pathToFileURL(join(work, "page.html")).href });
  for (let i = 0; !(await page.evaluate("typeof seatVideo === 'object'")); i++) {
    if (i > 40) throw new Error("画面を読み込めない");
    await sleep(250);
  }
  if (!(await page.evaluate("seatVideo.ready()"))) throw new Error("字を読み込めない");
  const keys = (await page.evaluate("seatVideo.keys()")) as string[];
  const mine = [...new Set(keys)].filter((_, i) => i % PARTS === part);
  for (const key of mine) {
    await page.evaluate(`seatVideo.draw(${keys.indexOf(key)})`);
    const shot = await page.send("Page.captureScreenshot", {
      format: "png",
      optimizeForSpeed: true,
    });
    await writeFile(join(frames, `${key}.png`), Buffer.from(String(shot.data), "base64"));
  }
  return keys;
}

function sleep(ms: number) {
  return new Promise((done) => setTimeout(done, ms));
}

/** 手元で開いた Chrome の画面につなぐ */
async function connect(profile: string) {
  let port = "";
  for (let i = 0; port === ""; i++) {
    if (i > 60) throw new Error("Chrome を開けない");
    await sleep(250);
    const file = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
    port = file.split("\n")[0] ?? "";
  }
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as {
    type: string;
    webSocketDebuggerUrl: string;
  }[];
  const target = targets.find((t) => t.type === "page");
  if (!target) throw new Error("Chrome の画面がない");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = fail;
  });
  type Reply = { result?: Record<string, unknown>; error?: { message: string } };
  const waiting = new Map<number, (reply: Reply) => void>();
  socket.onmessage = (m) => {
    const reply = JSON.parse(String(m.data)) as Reply & { id: number };
    waiting.get(reply.id)?.(reply);
    waiting.delete(reply.id);
  };
  let id = 0;
  const send = async (method: string, params: Record<string, unknown>) => {
    const reply = await new Promise<Reply>((done) => {
      waiting.set(++id, done);
      socket.send(JSON.stringify({ id, method, params }));
    });
    if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
    return reply.result ?? {};
  };
  const evaluate = async (expression: string): Promise<unknown> => {
    const { result, exceptionDetails } = (await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as { result?: { value?: unknown }; exceptionDetails?: unknown };
    if (exceptionDetails) throw new Error(`画面の中で失敗：${JSON.stringify(exceptionDetails)}`);
    return result?.value;
  };
  return { send, evaluate };
}
