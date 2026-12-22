/**
 * テストで使う一時フォルダ。テストが終わったら（確かめが落ちても）消す（OS の一時フォルダに残さない）。
 * テストの中（it の中、またはそこから呼ぶ関数）で使う
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";

export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
