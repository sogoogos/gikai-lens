import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  backoffMs,
  FetchError,
  MAX_REDIRECTS,
  MAX_RETRY_AFTER_MS,
  PoliteFetcher,
  retryAfterMs,
} from "../src/fetch/http.ts";
import { rawPathFor, readRawIfExists, saveRaw } from "../src/fetch/raw-store.ts";

/** 時計を進める偽の sleep と、呼ばれた URL・時刻・ヘッダーを記録する偽の fetch */
function harness(
  responder: (url: string, n: number) => Response,
  opts: { allowedHosts?: string[] } = {},
) {
  let t = 1_000_000;
  const calls: { url: string; at: number; ua: string | null }[] = [];
  const sleeps: number[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({ url, at: t, ua: headers.get("user-agent") });
    t += 100; // 応答に 100ms かかる
    return responder(url, calls.length);
  }) as typeof fetch;
  const fetcher = new PoliteFetcher({
    userAgent: "test-agent (+https://example.com/repo)",
    minIntervalMs: 1000,
    hostIntervalsMs: { "slow.example": 3000 },
    ...opts,
    fetchImpl,
    now: () => t,
    sleepImpl: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
  });
  return { fetcher, calls, sleeps };
}

describe("PoliteFetcher", () => {
  it("連絡先入りの User-Agent を送り、同じホストには前の取得が終わってから1秒以上あける", async () => {
    const { fetcher, calls } = harness(() => new Response("ok"));
    await Promise.all([
      fetcher.get("https://a.example/1"),
      fetcher.get("https://a.example/2"),
      fetcher.get("https://a.example/3"),
    ]);
    expect(calls.map((c) => c.url)).toEqual([
      "https://a.example/1",
      "https://a.example/2",
      "https://a.example/3",
    ]);
    expect(calls.every((c) => c.ua === "test-agent (+https://example.com/repo)")).toBe(true);
    // 前の応答が終わった時刻（開始 + 100ms）から 1000ms 以上あいている
    for (let i = 1; i < calls.length; i++) {
      expect((calls[i]?.at ?? 0) - ((calls[i - 1]?.at ?? 0) + 100)).toBeGreaterThanOrEqual(1000);
    }
  });

  it("ホストごとの間隔の上書きを守る", async () => {
    const { fetcher, calls } = harness(() => new Response("ok"));
    await fetcher.get("https://slow.example/a");
    await fetcher.get("https://slow.example/b");
    expect((calls[1]?.at ?? 0) - ((calls[0]?.at ?? 0) + 100)).toBeGreaterThanOrEqual(3000);
  });

  it("5xx は再試行し、Retry-After を尊重する", async () => {
    const { fetcher, calls, sleeps } = harness((_, n) =>
      n === 1
        ? new Response("busy", { status: 503, headers: { "Retry-After": "30" } })
        : new Response("ok"),
    );
    const res = await fetcher.get("https://a.example/x");
    expect(new TextDecoder().decode(res.body)).toBe("ok");
    expect(calls).toHaveLength(2);
    expect(Math.max(...sleeps)).toBeGreaterThanOrEqual(30_000);
  });

  it("4xx（429 以外）は再試行せずに失敗する", async () => {
    const { fetcher, calls } = harness(() => new Response("nope", { status: 404 }));
    await expect(fetcher.get("https://a.example/missing")).rejects.toBeInstanceOf(FetchError);
    expect(calls).toHaveLength(1);
  });

  it("再試行の回数には上限がある", async () => {
    const { fetcher, calls } = harness(() => new Response("down", { status: 500 }));
    await expect(fetcher.get("https://a.example/down")).rejects.toThrow("HTTP 500");
    expect(calls).toHaveLength(4); // 初回 + 再試行3回
  });

  it("Retry-After が上限より長いときは、言われた時間より早く取りにいかず、再試行せずに止める", async () => {
    const { fetcher, calls, sleeps } = harness(
      () => new Response("busy", { status: 503, headers: { "Retry-After": "86400" } }),
    );
    await expect(fetcher.get("https://a.example/x")).rejects.toThrow("再試行しません");
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("Retry-After が上限までなら、その時間を待って再試行する", async () => {
    const { fetcher, calls, sleeps } = harness((_, n) =>
      n === 1
        ? new Response("busy", {
            status: 503,
            headers: { "Retry-After": String(MAX_RETRY_AFTER_MS / 1000) },
          })
        : new Response("ok"),
    );
    await fetcher.get("https://a.example/x");
    expect(calls).toHaveLength(2);
    expect(Math.max(...sleeps)).toBe(MAX_RETRY_AFTER_MS);
  });

  it("取得してよいホストを指定すると、ほかのホストへは取りにいかない", async () => {
    const { fetcher, calls } = harness(() => new Response("ok"), {
      allowedHosts: ["a.example"],
    });
    await expect(fetcher.get("https://evil.example/x")).rejects.toThrow("取得してよいホスト");
    expect(calls).toHaveLength(0);
    await expect(fetcher.get("https://a.example/x")).resolves.toMatchObject({ status: 200 });
  });

  describe("転送（リダイレクト）", () => {
    const redirect = (to: string, status = 302) =>
      new Response(null, { status, headers: { Location: to } });
    /** 行き先の表（URL → 転送先）。表にない URL は 200 を返す */
    const site = (table: Record<string, string>) => (url: string) => {
      const to = table[url];
      return to === undefined ? new Response("ok") : redirect(to);
    };
    const allowedHosts = ["a.example", "b.example"];

    it("同じホストの中・取得してよいホストへの転送はたどり、最後の URL を返す", async () => {
      const { fetcher, calls } = harness(
        site({
          "https://a.example/same": "/moved",
          "https://a.example/other": "https://b.example/x",
        }),
        { allowedHosts },
      );
      await expect(fetcher.get("https://a.example/same")).resolves.toMatchObject({
        status: 200,
        url: "https://a.example/moved",
      });
      await expect(fetcher.get("https://a.example/other")).resolves.toMatchObject({
        url: "https://b.example/x",
      });
      expect(calls.map((c) => c.url)).toEqual([
        "https://a.example/same",
        "https://a.example/moved",
        "https://a.example/other",
        "https://b.example/x",
      ]);
      // 同じホストへ続けて取りにいくときは、転送でも間隔をあける
      expect((calls[1]?.at ?? 0) - (calls[0]?.at ?? 0)).toBeGreaterThanOrEqual(1000);
    });

    it("取得してよいホストの外への転送は、取りにいかずに止める（途中に挟まる場合も）", async () => {
      const { fetcher, calls } = harness(
        site({
          "https://a.example/out": "https://evil.example/x",
          "https://a.example/via": "https://b.example/hop",
          "https://b.example/hop": "https://evil.example/y",
          "https://evil.example/y": "https://a.example/back",
        }),
        { allowedHosts },
      );
      await expect(fetcher.get("https://a.example/out")).rejects.toThrow(
        "取得してよいホストではないところへの転送です（evil.example）",
      );
      await expect(fetcher.get("https://a.example/via")).rejects.toThrow("evil.example");
      // 再試行もしない。外のホストには1度も取りにいっていない
      expect(calls.map((c) => c.url)).toEqual([
        "https://a.example/out",
        "https://a.example/via",
        "https://b.example/hop",
      ]);
    });

    it("http・https でない行き先や、多すぎる転送は止める", async () => {
      const { fetcher, calls } = harness(
        site({
          "https://a.example/file": "file:///etc/passwd",
          "https://a.example/loop": "https://a.example/loop",
        }),
        { allowedHosts },
      );
      await expect(fetcher.get("https://a.example/file")).rejects.toThrow("http・https でない");
      await expect(fetcher.get("https://a.example/loop")).rejects.toThrow("転送が多すぎます");
      expect(calls.filter((c) => c.url === "https://a.example/loop")).toHaveLength(
        MAX_REDIRECTS + 1,
      );
    });

    it("取得してよいホストを指定しないときは、ほかのホストへの転送もたどる（これまでどおり）", async () => {
      const { fetcher } = harness(site({ "https://a.example/x": "https://c.example/y" }));
      await expect(fetcher.get("https://a.example/x")).resolves.toMatchObject({
        url: "https://c.example/y",
      });
    });

    it("https から http への転送、読めない行き先、ユーザー名つきの行き先は、再試行せずにすぐ止める", async () => {
      const { fetcher, calls, sleeps } = harness(
        site({
          "https://a.example/down": "http://a.example/x",
          "https://a.example/bad": "http://[bad",
          "https://a.example/cred": "https://user:pass@a.example/x",
        }),
        { allowedHosts },
      );
      await expect(fetcher.get("https://a.example/down")).rejects.toThrow("https から http");
      await expect(fetcher.get("https://a.example/bad")).rejects.toThrow("行き先を読めません");
      await expect(fetcher.get("https://a.example/cred")).rejects.toThrow("ユーザー名");
      for (const p of [
        fetcher.get("https://a.example/down"),
        fetcher.get("https://a.example/bad"),
        fetcher.get("https://a.example/cred"),
      ]) {
        await expect(p).rejects.toBeInstanceOf(FetchError);
      }
      // どれも1回ずつしか取りにいかず、再試行のための長い待ち（5秒〜）もない
      expect(calls).toHaveLength(6);
      expect(Math.max(0, ...sleeps)).toBeLessThan(5000);
    });

    it("http から https への転送はたどる", async () => {
      const { fetcher } = harness(site({ "http://a.example/x": "https://a.example/x" }), {
        allowedHosts,
      });
      await expect(fetcher.get("http://a.example/x")).resolves.toMatchObject({
        url: "https://a.example/x",
      });
    });

    it("転送の末に別のホストで失敗したときも、そのホストへの次の取得は間隔をあける", async () => {
      const { fetcher, calls } = harness(
        (url) =>
          url === "https://a.example/x"
            ? redirect("https://b.example/y")
            : url === "https://b.example/y"
              ? new Response("nope", { status: 404 })
              : new Response("ok"),
        { allowedHosts },
      );
      await expect(fetcher.get("https://a.example/x")).rejects.toThrow("HTTP 404");
      await fetcher.get("https://b.example/z");
      const [, failed, next] = calls;
      expect(next?.url).toBe("https://b.example/z");
      expect((next?.at ?? 0) - (failed?.at ?? 0)).toBeGreaterThanOrEqual(1000);
    });
  });

  describe("本文の読み込みの途中での失敗", () => {
    /** 本文を読むところで失敗する応答（時間切れ・切断） */
    const broken = () => {
      const res = new Response("partial");
      res.arrayBuffer = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
      return res;
    };

    it("通信の失敗として再試行する", async () => {
      const { fetcher, calls } = harness((_, n) => (n === 1 ? broken() : new Response("ok")));
      const res = await fetcher.get("https://a.example/big.zip");
      expect(new TextDecoder().decode(res.body)).toBe("ok");
      expect(calls).toHaveLength(2);
    });

    it("何度やっても読めなければ、FetchError で終える", async () => {
      const { fetcher, calls } = harness(() => broken());
      const p = fetcher.get("https://a.example/big.zip");
      await expect(p).rejects.toBeInstanceOf(FetchError);
      await expect(p).rejects.toThrow("取得できませんでした");
      expect(calls).toHaveLength(4); // 初回 + 再試行3回
    });
  });
});

describe("再試行の待ち時間", () => {
  it("回数とともに長くなる", () => {
    expect(backoffMs(0)).toBe(5000);
    expect(backoffMs(2)).toBe(45000);
  });
  it("Retry-After は秒数と日時の両方を読む", () => {
    expect(retryAfterMs("12", 0)).toBe(12000);
    expect(retryAfterMs(new Date(60_000).toUTCString(), 0)).toBe(60000);
    expect(retryAfterMs("not a date", 0)).toBeNull();
    expect(retryAfterMs(null, 0)).toBeNull();
  });
});

describe("原本の保存先の日付", () => {
  it("日本時間の日付で保存し、同じ日本時間の日付で見つける（夜間の取り込みは UTC では前日）", async () => {
    const root = await mkdtemp(join(tmpdir(), "gikai-raw-"));
    try {
      const url = "https://www.example.go.jp/a/data.zip";
      const saved = await saveRaw(root, {
        url,
        status: 200,
        contentType: "application/zip",
        body: new Uint8Array([1, 2, 3]),
        retrievedAt: "2026-12-09T18:17:00.000Z",
      });
      expect(saved.path).toBe("data/raw/www.example.go.jp/2026-12-10/a/data.zip");
      expect((await readRawIfExists(root, url, "2026-12-10"))?.snapshot).toEqual(saved);
      expect(await readRawIfExists(root, url, "2026-12-09")).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("rawPathFor", () => {
  it("日付は YYYY-MM-DD で受け取り、日時を渡すと止める（先頭を切り出すと UTC の日付になるため）", () => {
    expect(() => rawPathFor("https://www.example.go.jp/a.zip", "2026-12-09T18:17:00.000Z")).toThrow(
      "YYYY-MM-DD",
    );
  });
  it("ホスト・取得日・パスから保存先を決める", () => {
    expect(rawPathFor("https://www.example.go.jp/a/b/data.zip", "2026-12-06")).toBe(
      "data/raw/www.example.go.jp/2026-12-06/a/b/data.zip",
    );
    expect(rawPathFor("https://www.example.go.jp/dir/", "2026-12-06")).toBe(
      "data/raw/www.example.go.jp/2026-12-06/dir/index.html",
    );
  });
  it("クエリは短いハッシュにし、パスの外へ出る .. は捨てる", () => {
    const p = rawPathFor("https://api.example.jp/../api/x?q=1&r=2", "2026-12-06");
    expect(p).toMatch(/^data\/raw\/api\.example\.jp\/2026-12-06\/api\/x__q[0-9a-f]{12}$/);
  });
  it("UTF-8 でない % の符号（Shift_JIS など）や壊れた % があっても失敗しない。保存先はほかの URL とぶつからない", () => {
    const at = "2026-12-06";
    const sjis = rawPathFor("https://www.example.go.jp/a/%82%A0.html", at);
    expect(sjis).toMatch(
      /^data\/raw\/www\.example\.go\.jp\/2026-12-06\/a\/_82_A0\.html__p[0-9a-f]{12}$/,
    );
    // もとから「_82_A0」と書いてある URL、別の符号の URL とは別の保存先になる
    expect(sjis).not.toBe(rawPathFor("https://www.example.go.jp/a/_82_A0.html", at));
    expect(sjis).not.toBe(rawPathFor("https://www.example.go.jp/a/%82_A0.html", at));
    expect(rawPathFor("https://www.example.go.jp/100%.html", at)).toMatch(
      /\/100_\.html__p[0-9a-f]{12}$/,
    );
    // 読める符号（UTF-8）は、これまでどおりハッシュを付けない
    expect(rawPathFor("https://www.example.go.jp/%E7%94%BA.html", at)).toBe(
      "data/raw/www.example.go.jp/2026-12-06/町.html",
    );
  });
});
