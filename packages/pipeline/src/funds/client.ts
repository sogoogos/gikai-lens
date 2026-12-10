/**
 * 政治資金の読み取りに使う Claude の API の client（#78）。
 *
 * GitHub Actions では Workload Identity Federation（ID 連携）を使う：保管する API キーを持たず、交換のたびに
 * GitHub から新しい OIDC トークンをもらい、短い時間（10分ほど）だけ使える Anthropic のトークンに換える。
 * GitHub のトークンは5分ほどで切れ、1回しか交換できないので、ファイルに置かずに交換のたびにもらう
 * （取り込みが長くなっても、途中の交換で切れないように）。
 * 必要なもの：ジョブの id-token: write の権限と、Environment「anthropic」の Variables の
 * ANTHROPIC_FEDERATION_RULE_ID・ANTHROPIC_ORGANIZATION_ID（・ANTHROPIC_SERVICE_ACCOUNT_ID・ANTHROPIC_WORKSPACE_ID）。
 *
 * Claude Console のルールは、subject を repo:<持ち主>@<数値の ID>/<リポジトリ>@<数値の ID>:environment:anthropic
 * （このリポジトリの OIDC の subject は、数値の ID が付く変わらない形）に、追加の条件で
 * ref を refs/heads/main・event_name を workflow_dispatch・持ち主（名前と数値の ID）とリポジトリに絞り、
 * 権限の範囲は workspace:developer（ワークスペースの中の Claude の API だけ。README）。
 * ルールや Variables が違うと交換が断られるので、読み始める前に1回交換して止める（総務省から取得する前に）。
 *
 * 手元では、SDK の既定のまま（ant auth login のサインインか、ANTHROPIC_API_KEY）。
 */
import Anthropic from "@anthropic-ai/sdk";
import { oidcFederationProvider } from "@anthropic-ai/sdk/lib/credentials/oidc-federation";
import { WorkloadIdentityError } from "@anthropic-ai/sdk/lib/credentials/types";

const API_BASE = "https://api.anthropic.com";
/** GitHub の OIDC トークンの audience（Claude Console のルールと同じにする） */
export const OIDC_AUDIENCE = "https://api.anthropic.com";

type Env = Record<string, string | undefined>;

export interface Federation {
  federationRuleId: string;
  organizationId: string;
  serviceAccountId?: string;
  workspaceId?: string;
}

/** ID 連携の設定（ルールの ID があるときだけ。なければ null で、SDK の既定の認証を使う） */
export function federationFromEnv(env: Env): Federation | null {
  const federationRuleId = env.ANTHROPIC_FEDERATION_RULE_ID;
  const organizationId = env.ANTHROPIC_ORGANIZATION_ID;
  if (!federationRuleId) return null;
  if (!organizationId)
    throw new WorkloadIdentityError("ANTHROPIC_ORGANIZATION_ID がありません（ID 連携の組織の ID）");
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL)
    throw new WorkloadIdentityError(
      "GitHub の OIDC トークンを取れません（GitHub Actions の外か、ジョブに id-token: write の権限がない）",
    );
  return {
    federationRuleId,
    organizationId,
    ...(env.ANTHROPIC_SERVICE_ACCOUNT_ID
      ? { serviceAccountId: env.ANTHROPIC_SERVICE_ACCOUNT_ID }
      : {}),
    ...(env.ANTHROPIC_WORKSPACE_ID ? { workspaceId: env.ANTHROPIC_WORKSPACE_ID } : {}),
  };
}

/** GitHub から新しい OIDC トークンをもらう関数（呼ぶたびに、まだ交換していないトークンを返す） */
export function githubIdentityToken(env: Env, fetchImpl: typeof fetch = fetch) {
  return async (): Promise<string> => {
    const url = env.ACTIONS_ID_TOKEN_REQUEST_URL;
    const token = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
    if (!url || !token)
      throw new WorkloadIdentityError(
        "GitHub の OIDC トークンを取れません（ジョブに id-token: write の権限がない）",
      );
    const u = new URL(url);
    u.searchParams.set("audience", OIDC_AUDIENCE);
    const res = await fetchImpl(u, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok)
      throw new WorkloadIdentityError(
        `GitHub の OIDC トークンを取れません（HTTP ${res.status}）`,
        res.status,
      );
    const body = (await res.json()) as { value?: unknown };
    if (typeof body.value !== "string" || body.value === "")
      throw new WorkloadIdentityError("GitHub の OIDC トークンの応答に value がありません");
    return body.value;
  };
}

/** 断られたとみなす応答（一時的な 429・5xx やつながらないときは含めない） */
const REJECTED = new Set([400, 401, 403]);

/**
 * 認証を断られた（ID 連携の交換や GitHub のトークンの取得が 400・401・403、Claude の API が 401・403）。
 * どの団体でも同じく失敗するので、次の団体へ進まずに止める。交換し直すときの 503 などの一時的な失敗は、
 * その団体だけの失敗として次へ進む。
 */
export function isAuthError(e: unknown): boolean {
  if (e instanceof WorkloadIdentityError)
    return e.statusCode !== null && REJECTED.has(e.statusCode);
  return e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError;
}

/**
 * GitHub Actions では ID 連携、手元では SDK の既定の認証で client を作る。
 * ID 連携では、作るときに1回交換してみて、断られればここで止める（交換は料金がかからない）。
 */
export async function createFundsClient(
  env: Env = process.env,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<Anthropic> {
  const federation = federationFromEnv(env);
  if (!federation) return new Anthropic();
  const credentials = oidcFederationProvider({
    ...federation,
    identityTokenProvider: githubIdentityToken(env, fetchImpl),
    baseURL: API_BASE,
    fetch: fetchImpl,
  });
  await credentials();
  return new Anthropic({ credentials });
}
