/**
 * テストで使う一時フォルダ。テストが終わったら（確かめが落ちても）消す（OS の一時フォルダに残さない）。
 * テストの中（it の中、またはそこから呼ぶ関数）で使う
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";

export function tempDir(prefix: string): string {
  // 消す処理を先に登録する（テストの外で呼ぶと、ここで止まり、フォルダを作らない）
  let dir: string | undefined;
  onTestFinished(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  dir = mkdtempSync(join(tmpdir(), prefix));
  return dir;
}
