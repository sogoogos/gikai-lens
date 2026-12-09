/**
 * 夜間のデータ更新（.github/workflows/nightly-data.yml）を、毎晩決まった時刻に起動する Cloudflare Worker。
 *
 * GitHub Actions の予定実行（schedule）は GitHub の側で大きく遅れ（6〜12時間）、日中に始まっていた。
 * 参議院のサイトは日本時間の夜間（0時〜6時）にだけ取得する約束なので（docs/plan.md の決定事項32）、
 * Cloudflare Workers の Cron Triggers から workflow_dispatch で起動する（手動の起動は遅れずに始まる）。
 *
 * - HTTP の入口は持たない（scheduled だけ。wrangler.toml で workers.dev のアドレスも使わない）
 * - GitHub のトークンは Worker の秘密情報 GITHUB_TOKEN に置く（このリポジトリの Actions の書き込みだけを許したもの）
 * - 失敗してもやり直さない（controller.noRetry()）。起動が重なって出典のサイトを1日に2回取得するより、その晩を飛ばす
 * - サイト本体（静的サイト）とは別。閲覧者のアクセスには関わらない
 */

export interface Env {
  /** GitHub のトークン（fine-grained。このリポジトリだけ・Actions: Read and write） */
  GITHUB_TOKEN: string;
  /** 「持ち主/リポジトリ」 */
  REPO: string;
  /** 起動するワークフローのファイル名 */
  WORKFLOW: string;
  /** 起動するブランチ */
  REF: string;
}

/** workflow_dispatch の API の呼び出し（https://docs.github.com/rest/actions/workflows#create-a-workflow-dispatch-event） */
export function dispatchRequest(env: Env): { url: string; init: RequestInit } {
  if (!env.GITHUB_TOKEN) throw new Error("GITHUB_TOKEN（Worker の秘密情報）がありません");
  if (!/^[\w.-]+\/[\w.-]+$/.test(env.REPO))
    throw new Error(`REPO が「持ち主/リポジトリ」ではありません: ${env.REPO}`);
  if (!/^[\w.-]+\.ya?ml$/.test(env.WORKFLOW))
    throw new Error(`WORKFLOW がワークフローのファイル名ではありません: ${env.WORKFLOW}`);
  return {
    url: `https://api.github.com/repos/${env.REPO}/actions/workflows/${env.WORKFLOW}/dispatches`,
    init: {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "gikai-lens-nightly-trigger",
        "Content-Type": "application/json",
      },
      // 始まった実行の URL を返してもらい、ログに残す
      body: JSON.stringify({ ref: env.REF, return_run_details: true }),
    },
  };
}

/**
 * 起動する。成功は 2xx（実行の URL を返すときは 200、返さないときは 204。API の版によって違う）。
 * 始まった実行の URL を返す（分からなければ null）。失敗したら例外にして、Cloudflare のログに残す
 */
export async function dispatch(env: Env, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const { url, init } = dispatchRequest(env);
  const res = await fetchImpl(url, init);
  const text = await res.text();
  if (!res.ok)
    throw new Error(
      `夜間のデータ更新を起動できませんでした（HTTP ${res.status}）: ${text.slice(0, 300)}`,
    );
  try {
    const body = JSON.parse(text) as { html_url?: unknown };
    return typeof body.html_url === "string" ? body.html_url : null;
  } catch {
    return null;
  }
}

/** Cloudflare の予定実行の controller のうち、使うところだけ */
interface ScheduledController {
  noRetry(): void;
}

export default {
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    // 失敗しても、Cloudflare にやり直させない（起動が重なると、出典のサイトを1日に2回以上取得することになる）
    controller.noRetry();
    const run = await dispatch(env);
    console.log(`夜間のデータ更新を起動しました: ${run ?? "（実行の URL は返されなかった）"}`);
  },
};
