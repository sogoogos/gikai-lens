import { jstDate } from "../util/date.ts";
import type { PoliteFetcher } from "./http.ts";
import { type RawSnapshot, readRawIfExists, saveRaw } from "./raw-store.ts";

export interface Obtained {
  body: Uint8Array;
  snapshot: RawSnapshot;
  /** 取得日（日本時間の YYYY-MM-DD） */
  retrievedOn: string;
  reused: boolean;
}

/**
 * その日に取得済みの原本があれば使い、なければ取得して保存する。
 * beforeFetch は、取得する（ネットにつなぐ）直前に呼ぶ（取得してよい時間帯の確かめなど。例外を投げれば取得しない）
 */
export async function obtain(
  fetcher: PoliteFetcher,
  repoRoot: string,
  url: string,
  today = jstDate(),
  beforeFetch?: (url: string) => void,
): Promise<Obtained> {
  const cached = await readRawIfExists(repoRoot, url, today);
  if (cached) return { ...cached, retrievedOn: today, reused: true };
  beforeFetch?.(url);
  const res = await fetcher.get(url);
  // 保存先は要求した URL で決める（同じ日の2回目に見つけられるように）
  const snapshot = await saveRaw(repoRoot, { ...res, url });
  return { body: res.body, snapshot, retrievedOn: jstDate(res.retrievedAt), reused: false };
}
