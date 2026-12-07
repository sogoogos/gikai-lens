/**
 * 公式サイトから取得するための HTTP クライアント。
 *
 * - 同じホストへのリクエストは直列にし（多重リクエストをしない）、前の取得が終わってから
 *   決まった時間（既定 1 秒）以上あけて次を送る
 * - User-Agent に連絡先（リポジトリの URL）を入れる
 * - 429・5xx・通信エラーは間隔を広げて数回だけ再試行する
 */
import { setTimeout as sleep } from "node:timers/promises";
import { siteConfig } from "../../../../gikai-lens.config.ts";

export const DEFAULT_USER_AGENT = `gikai-lens-pipeline/0.1 (+${siteConfig.repository.url})`;

export interface FetchedResource {
  /** リダイレクト後の URL */
  url: string;
  status: number;
  contentType: string | null;
  body: Uint8Array;
  /** 取得し終えた日時（ISO 8601） */
  retrievedAt: string;
}

export interface PoliteFetcherOptions {
  userAgent?: string;
  /** 同じホストへの、前の取得が終わってから次を送るまでの最小間隔（ミリ秒） */
  minIntervalMs?: number;
  /** ホストごとの間隔の上書き（例：国会会議録 API は数秒） */
  hostIntervalsMs?: Record<string, number>;
  /**
   * 取得してよいホスト。指定すると、ほかのホストへの取得と、ほかのホストへの転送（リダイレクト）を失敗にする。
   * 取得先をページの中のリンクから決めるときに、出典のサイトの外のものを出典として取り込まないため
   */
  allowedHosts?: readonly string[];
  retries?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleepImpl?: (ms: number) => Promise<unknown>;
}

export class FetchError extends Error {
  readonly url: string;
  readonly status: number | null;
  constructor(message: string, url: string, status: number | null) {
    super(message);
    this.name = "FetchError";
    this.url = url;
    this.status = status;
  }
}

export class PoliteFetcher {
  readonly #userAgent: string;
  readonly #minIntervalMs: number;
  readonly #hostIntervalsMs: Record<string, number>;
  readonly #allowedHosts: ReadonlySet<string> | null;
  readonly #retries: number;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<unknown>;
  /** ホストごとの、最後の取得が終わった時刻 */
  readonly #lastDone = new Map<string, number>();
  /** ホストごとの待ち行列（直列化のため） */
  readonly #tail = new Map<string, Promise<unknown>>();

  constructor(opts: PoliteFetcherOptions = {}) {
    this.#userAgent = opts.userAgent ?? DEFAULT_USER_AGENT;
    this.#minIntervalMs = opts.minIntervalMs ?? 1000;
    this.#hostIntervalsMs = opts.hostIntervalsMs ?? {};
    this.#allowedHosts = opts.allowedHosts ? new Set(opts.allowedHosts) : null;
    this.#retries = opts.retries ?? 3;
    this.#timeoutMs = opts.timeoutMs ?? 60_000;
    this.#fetch = opts.fetchImpl ?? fetch;
    this.#now = opts.now ?? Date.now;
    this.#sleep = opts.sleepImpl ?? sleep;
  }

  intervalFor(host: string): number {
    return this.#hostIntervalsMs[host] ?? this.#minIntervalMs;
  }

  #allows(host: string): boolean {
    return this.#allowedHosts === null || this.#allowedHosts.has(host);
  }

  get(url: string): Promise<FetchedResource> {
    const host = new URL(url).host;
    if (!this.#allows(host))
      return Promise.reject(
        new FetchError(`取得してよいホストではありません（${host}）: ${url}`, url, null),
      );
    const prev = this.#tail.get(host) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(() => this.#getSerial(url, host));
    this.#tail.set(host, run);
    return run;
  }

  async #waitTurn(host: string): Promise<void> {
    const last = this.#lastDone.get(host);
    if (last === undefined) return;
    const wait = this.intervalFor(host) - (this.#now() - last);
    if (wait > 0) await this.#sleep(wait);
  }

  async #getSerial(url: string, host: string): Promise<FetchedResource> {
    for (let attempt = 0; ; attempt++) {
      await this.#waitTurn(host);
      let res: Response;
      try {
        res = await this.#fetch(url, {
          headers: { "User-Agent": this.#userAgent, Accept: "*/*" },
          redirect: "follow",
          signal: AbortSignal.timeout(this.#timeoutMs),
        });
      } catch (e) {
        this.#lastDone.set(host, this.#now());
        if (attempt < this.#retries) {
          await this.#sleep(backoffMs(attempt));
          continue;
        }
        throw new FetchError(`取得できませんでした: ${url}（${String(e)}）`, url, null);
      }

      // 転送（リダイレクト）で、取得してよいホストの外へ出ていたら使わない
      const finalHost = new URL(res.url || url).host;
      if (finalHost !== host && !this.#allows(finalHost)) {
        await res.body?.cancel();
        this.#lastDone.set(host, this.#now());
        throw new FetchError(
          `取得してよいホストではないところへ転送されました（${finalHost}）: ${url}`,
          url,
          res.status,
        );
      }

      if (res.status === 429 || res.status >= 500) {
        await res.body?.cancel();
        this.#lastDone.set(host, this.#now());
        if (attempt < this.#retries) {
          const retryAfter = retryAfterMs(res.headers.get("retry-after"), this.#now());
          await this.#sleep(
            Math.max(Math.min(retryAfter ?? 0, MAX_RETRY_AFTER_MS), backoffMs(attempt)),
          );
          continue;
        }
        throw new FetchError(`HTTP ${res.status}: ${url}`, url, res.status);
      }
      if (!res.ok) {
        await res.body?.cancel();
        this.#lastDone.set(host, this.#now());
        throw new FetchError(`HTTP ${res.status}: ${url}`, url, res.status);
      }

      const body = new Uint8Array(await res.arrayBuffer());
      const done = this.#now();
      this.#lastDone.set(host, done);
      return {
        url: res.url || url,
        status: res.status,
        contentType: res.headers.get("content-type"),
        body,
        retrievedAt: new Date(done).toISOString(),
      };
    }
  }
}

/**
 * Retry-After で待つ時間の上限。これより長く待つよう言われても、ここまで待ったら再試行する
 * （極端に長い値で、取り込みが時間切れまで止まったままにならないようにする）
 */
export const MAX_RETRY_AFTER_MS = 10 * 60_000;

/** 再試行の待ち時間：5秒、15秒、45秒… */
export function backoffMs(attempt: number): number {
  return 5000 * 3 ** attempt;
}

/** Retry-After ヘッダー（秒数または日時）をミリ秒に */
export function retryAfterMs(value: string | null, now: number): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}
