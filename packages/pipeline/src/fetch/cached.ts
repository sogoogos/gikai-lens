import type { PoliteFetcher } from "./http.ts";
import { type RawSnapshot, readRawIfExists, saveRaw } from "./raw-store.ts";

export interface Obtained {
  body: Uint8Array;
  snapshot: RawSnapshot;
  /** 取得日（YYYY-MM-DD） */
  retrievedOn: string;
  reused: boolean;
}

/** その日に取得済みの原本があれば使い、なければ取得して保存する */
export async function obtain(
  fetcher: PoliteFetcher,
  repoRoot: string,
  url: string,
  today = new Date().toISOString().slice(0, 10),
): Promise<Obtained> {
  const cached = await readRawIfExists(repoRoot, url, today);
  if (cached) return { ...cached, retrievedOn: today, reused: true };
  const res = await fetcher.get(url);
  // 保存先は要求した URL で決める（同じ日の2回目に見つけられるように）
  const snapshot = await saveRaw(repoRoot, { ...res, url });
  return { body: res.body, snapshot, retrievedOn: res.retrievedAt.slice(0, 10), reused: false };
}
