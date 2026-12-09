import { describe, expect, it } from "vitest";
import { dispatch, dispatchRequest, type Env } from "../index.ts";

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
    expect(JSON.parse(String(init.body))).toEqual({ ref: "main" });
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
  });

  it("トークンがない・設定がおかしいときは止める", () => {
    expect(() => dispatchRequest({ ...env, GITHUB_TOKEN: "" })).toThrow(/GITHUB_TOKEN/);
    expect(() => dispatchRequest({ ...env, REPO: "example/repo/../x" })).toThrow(/REPO/);
    expect(() => dispatchRequest({ ...env, WORKFLOW: "../x" })).toThrow(/WORKFLOW/);
  });

  it("204 のほかは失敗にする（Cloudflare のログに残す）", async () => {
    await expect(
      dispatch(env, async () => new Response(null, { status: 204 })),
    ).resolves.toBeUndefined();
    await expect(
      dispatch(env, async () => new Response("Bad credentials", { status: 401 })),
    ).rejects.toThrow(/HTTP 401/);
  });
});
