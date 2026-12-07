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
   * 取得してよいホスト。指定すると、ほかのホストへは取りにいかない（転送の行き先がほかのホストのときも、たどらずに止める）。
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

  /**
   * 転送（リダイレクト）を自分でたどる。fetch に任せると、取得してよいホストの外へもそのまま取りにいってしまうので、
   * 転送のたびに行き先を確かめ、取りにいってはいけないところなら、取りにいかずに止める（FetchError。再試行しない）。
   *
   * 別のホストへ転送されたときは、そのホストへの間隔（前の取得が終わってからの時間）は守るが、そのホストの待ち行列には並ばない。
   * そのホストへの別の get() が同時に進んでいると、直列にならない（取り込みは1件ずつ順に取得しているので、いまは起きない）
   */
  async #fetchFollowing(url: string): Promise<{ res: Response; finalUrl: string }> {
    let current = url;
    for (let hop = 0; ; hop++) {
      const from = new URL(current);
      let res: Response;
      try {
        res = await this.#fetch(current, {
          headers: { "User-Agent": this.#userAgent, Accept: "*/*" },
          redirect: "manual",
          signal: AbortSignal.timeout(this.#timeoutMs),
        });
      } catch (e) {
        this.#lastDone.set(from.host, this.#now());
        throw e;
      }
      const location = REDIRECT_STATUSES.has(res.status) ? res.headers.get("location") : null;
      if (location === null) return { res, finalUrl: current };

      await res.body?.cancel();
      this.#lastDone.set(from.host, this.#now());
      const refuse = (why: string) => new FetchError(`${why}: ${url}`, url, res.status);
      if (hop >= MAX_REDIRECTS) throw refuse("転送が多すぎます");
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw refuse(`転送の行き先を読めません（${location}）`);
      }
      if (next.protocol !== "https:" && next.protocol !== "http:")
        throw refuse("http・https でないところへの転送です");
      // 暗号化されない経路で受け取ったものを、https の URL から取得したものとして記録しない
      if (from.protocol === "https:" && next.protocol === "http:")
        throw refuse("https から http への転送です");
      if (next.username !== "" || next.password !== "")
        throw refuse("ユーザー名・パスワードつきの行き先への転送です");
      if (!this.#allows(next.host))
        throw refuse(`取得してよいホストではないところへの転送です（${next.host}）`);
      await this.#waitTurn(next.host);
      current = next.toString();
    }
  }

  async #getSerial(url: string, host: string): Promise<FetchedResource> {
    for (let attempt = 0; ; attempt++) {
      await this.#waitTurn(host);
      let res: Response;
      let finalUrl: string | null = null;
      let body: Uint8Array | null = null;
      /** 取得が終わった時刻を、頼んだホストと、転送の末に応答したホストの両方に記録する */
      const markDone = () => {
        const t = this.#now();
        this.#lastDone.set(host, t);
        if (finalUrl !== null) this.#lastDone.set(new URL(finalUrl).host, t);
        return t;
      };
      try {
        ({ res, finalUrl } = await this.#fetchFollowing(url));
        // 本文の読み込みの途中での失敗（時間切れ・切断）も、通信の失敗として同じように再試行する
        if (res.ok) body = new Uint8Array(await res.arrayBuffer());
      } catch (e) {
        markDone();
        // 転送の行き先が取得してよいホストの外、転送が多すぎる、などは再試行しても同じなので止める
        if (e instanceof FetchError) throw e;
        if (attempt < this.#retries) {
          await this.#sleep(backoffMs(attempt));
          continue;
        }
        throw new FetchError(`取得できませんでした: ${url}（${String(e)}）`, url, null);
      }

      if (body === null) {
        await res.body?.cancel();
        markDone();
        if (res.status === 429 || res.status >= 500) {
          const retryAfter = retryAfterMs(res.headers.get("retry-after"), this.#now());
          // 長く待つよう言われたら、それより早くは取りにいかない。待ちきれないので、今回は失敗として終える
          if (retryAfter !== null && retryAfter > MAX_RETRY_AFTER_MS) {
            throw new FetchError(
              `HTTP ${res.status}（Retry-After が ${Math.round(retryAfter / 1000)} 秒と長いので、再試行しません）: ${url}`,
              url,
              res.status,
            );
          }
          if (attempt < this.#retries) {
            await this.#sleep(Math.max(retryAfter ?? 0, backoffMs(attempt)));
            continue;
          }
        }
        throw new FetchError(`HTTP ${res.status}: ${url}`, url, res.status);
      }

      const done = markDone();
      return {
        url: finalUrl,
        status: res.status,
        contentType: res.headers.get("content-type"),
        body,
        retrievedAt: new Date(done).toISOString(),
      };
    }
  }
}

/**
 * Retry-After で待つ時間の上限。これより長く待つよう言われたら、再試行せずに失敗として終える
 * （言われた時間より早く取りにいかない。取り込みを時間切れまで止めたままにもしない）
 */
export const MAX_RETRY_AFTER_MS = 10 * 60_000;

/** たどる転送（リダイレクト）の回数の上限 */
export const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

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
