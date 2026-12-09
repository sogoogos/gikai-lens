/**
 * 前回と今回のデータセットの差分を Markdown で出す（夜間の取り込みの Pull Request 本文）。
 *   pnpm data:diff <前回のディレクトリ> <今回のディレクトリ>
 * 前回のディレクトリがない・読めないときは、すべて新しいものとして出す。
 */
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { loadDataset } from "@gikai-lens/core/node";
import { diffReport } from "../report/diff.ts";
import { jstDate } from "../util/date.ts";

const [prevDir, nextDir] = process.argv.slice(2);
if (!prevDir || !nextDir) {
  console.error("使い方: pnpm data:diff <前回のディレクトリ> <今回のディレクトリ>");
  process.exit(2);
}
const exists = await stat(resolve(prevDir, "manifest.json")).then(
  () => true,
  () => false,
);
const prev = exists ? await loadDataset(resolve(prevDir)).catch(() => null) : null;
const next = await loadDataset(resolve(nextDir));
const note = exists
  ? "（前回のデータを読めませんでした。データの形式が変わった直後など）"
  : "（前回のデータなし）";
// 実行した日（取り込みと同じく日本時間の日付）。発言件数を最後に数え直してからの日数の起点にする
process.stdout.write(diffReport(prev, next, note, jstDate()));
