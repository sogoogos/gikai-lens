import { describe, expect, it } from "vitest";
import worker, { dispatch, dispatchRequest, type Env } from "../index.ts";

const env: Env = {
  GITHUB_TOKEN: "test-token",
  REPO: "example/repo",
  WORKFLOW: "nightly-data.yml",
  REF: "main",
};

describe("夜間のデータ更新を起動する Worker", () => {
  it("workflow_dispatch の API を、main を指定して呼ぶ", () => {
    const { url, init } = dispatchRequest(env);
    expect(url).toBe(
      "https://api.github.com/repos/example/repo/actions/workflows/nightly-data.yml/dispatches",
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ ref: "main", return_run_details: true });
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
  });

  it("トークンがない・設定がおかしいときは止める", () => {
    expect(() => dispatchRequest({ ...env, GITHUB_TOKEN: "" })).toThrow(/GITHUB_TOKEN/);
    expect(() => dispatchRequest({ ...env, REPO: "example/repo/../x" })).toThrow(/REPO/);
    expect(() => dispatchRequest({ ...env, WORKFLOW: "../x" })).toThrow(/WORKFLOW/);
  });

  it("2xx は成功（200 なら実行の URL を返す）。ほかは失敗にする（Cloudflare のログに残す）", async () => {
    const run = {
      workflow_run_id: 1,
      run_url: "https://api.github.com/repos/example/repo/actions/runs/1",
      html_url: "https://github.com/example/repo/actions/runs/1",
    };
    await expect(dispatch(env, async () => Response.json(run, { status: 200 }))).resolves.toBe(
      run.html_url,
    );
    await expect(
      dispatch(env, async () => new Response(null, { status: 204 })),
    ).resolves.toBeNull();
    await expect(
      dispatch(env, async () => new Response("Bad credentials", { status: 401 })),
    ).rejects.toThrow(/HTTP 401/);
  });

  it("予定の実行では、失敗してもやり直さないと先に伝える", async () => {
    const calls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      calls.push("fetch");
      return new Response("Bad credentials", { status: 401 });
    }) as typeof fetch;
    try {
      await expect(worker.scheduled({ noRetry: () => calls.push("noRetry") }, env)).rejects.toThrow(
        /HTTP 401/,
      );
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(calls).toEqual(["noRetry", "fetch"]);
  });
});
