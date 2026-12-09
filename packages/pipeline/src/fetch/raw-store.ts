/**
 * 取得した原本の保存。原本は data/raw/ に置くが、Git には入れない（公開しない）。
 * 出典レジストリには保存先とハッシュだけを記録する（docs/plan.md の決定事項13）。
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { jstDate } from "../util/date.ts";
import type { FetchedResource } from "./http.ts";

export function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** パスの1区切りを読める文字に戻す。UTF-8 でない符号化（Shift_JIS など）や壊れた % で戻せないときは null */
function decodeSegment(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

const shortHash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);

/**
 * URL と取得日（日本時間の YYYY-MM-DD）から保存先を決める（リポジトリ直下からの相対パス、区切りは /）。
 * 例：data/raw/www.post.japanpost.jp/2026-12-06/service/search/zipcode/download/utf/zip/utf_ken_all.zip
 * 日時（2026-12-09T18:17:00Z など）を渡すと止める（先頭を切り出すと UTC の日付になるため。日時は jstDate で日付にする）
 */
export function rawPathFor(url: string, date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new Error(`原本の保存先の日付は YYYY-MM-DD で渡す（日本時間。jstDate を使う）：${date}`);
  const u = new URL(url);
  const segments = u.pathname
    .split("/")
    .filter((s) => s !== "" && s !== "." && s !== "..")
    .map((s) => {
      const decoded = decodeSegment(s);
      const safe = (decoded ?? s).replace(/[^\w.\-ぁ-んァ-ヶ一-龠]/g, "_");
      // 戻せなかった区切りは「%82%A0」が「_82_A0」になる。もとから「_82_A0」と書いてある別の URL と
      // 同じ保存先にならないよう、元の文字の短いハッシュを付ける
      return decoded === null ? `${safe}__p${shortHash(s)}` : safe;
    });
  if (u.pathname.endsWith("/") || segments.length === 0) segments.push("index.html");
  if (u.search) {
    const last = segments.pop() ?? "index";
    segments.push(`${last}__q${shortHash(u.search)}`);
  }
  return posix.join("data/raw", u.host, date, ...segments);
}

export interface RawSnapshot {
  path: string;
  sha256: string;
}

export async function saveRaw(repoRoot: string, res: FetchedResource): Promise<RawSnapshot> {
  // 保存先の日付は日本時間（同じ日の2回目に readRawIfExists で見つけられるよう、取り込みの「今日」とそろえる）
  const path = rawPathFor(res.url, jstDate(res.retrievedAt));
  const abs = join(repoRoot, path);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, res.body);
  return { path, sha256: sha256Hex(res.body) };
}

/** 同じ日に取得済みの原本があればそれを使う（開発中に同じファイルを何度も取りにいかないため） */
export async function readRawIfExists(
  repoRoot: string,
  url: string,
  date: string,
): Promise<{ body: Uint8Array; snapshot: RawSnapshot } | null> {
  const path = rawPathFor(url, date);
  const abs = join(repoRoot, path);
  try {
    await stat(abs);
  } catch {
    return null;
  }
  const body = new Uint8Array(await readFile(abs));
  return { body, snapshot: { path, sha256: sha256Hex(body) } };
}
