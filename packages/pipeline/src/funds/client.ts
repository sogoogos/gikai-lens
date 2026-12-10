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
 * 手元では、SDK の既定のまま（ant auth login のサインインか、ANTHROPIC_API_KEY）。
 */
import Anthropic from "@anthropic-ai/sdk";
import { oidcFederationProvider } from "@anthropic-ai/sdk/lib/credentials/oidc-federation";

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

/** ID 連携の設定（GitHub Actions の中で、ルールと組織の ID があるときだけ。なければ null） */
export function federationFromEnv(env: Env): Federation | null {
  const federationRuleId = env.ANTHROPIC_FEDERATION_RULE_ID;
  const organizationId = env.ANTHROPIC_ORGANIZATION_ID;
  if (!federationRuleId || !organizationId || !env.ACTIONS_ID_TOKEN_REQUEST_URL) return null;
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
      throw new Error(
        "GitHub の OIDC トークンを取れません（ジョブに id-token: write の権限がない）",
      );
    const u = new URL(url);
    u.searchParams.set("audience", OIDC_AUDIENCE);
    const res = await fetchImpl(u, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`GitHub の OIDC トークンを取れません（HTTP ${res.status}）`);
    const body = (await res.json()) as { value?: unknown };
    if (typeof body.value !== "string" || body.value === "")
      throw new Error("GitHub の OIDC トークンの応答に value がありません");
    return body.value;
  };
}

/** GitHub Actions では ID 連携、手元では SDK の既定の認証で client を作る */
export function createFundsClient(env: Env = process.env): Anthropic {
  const federation = federationFromEnv(env);
  if (!federation) return new Anthropic();
  return new Anthropic({
    credentials: oidcFederationProvider({
      ...federation,
      identityTokenProvider: githubIdentityToken(env),
      baseURL: API_BASE,
      fetch: globalThis.fetch,
    }),
  });
}
