/**
 * サイト全体の設定。ドメイン・運営者情報が決まったらここを書き換える。
 * 環境変数（.env.example 参照）があればそちらを優先する。
 */
export const siteConfig = {
  /** 正式名（報道・教育現場での表記） */
  name: "議会レンズ",
  /** ロゴ表記 */
  logoText: "ぎかいレンズ",
  /** 愛称・ハッシュタグ */
  nickname: "ギカレン",
  hashtag: "#ギカレン",
  tagline: "議員と政治資金を、いろいろな角度から",
  /** 公開URL。公開の処理では GitHub の変数 SITE_URL で上書きする */
  siteUrl: process.env.SITE_URL || "https://gikai-lens.org",
  /**
   * 運営者情報（屋号と専用連絡先のみ。住所は出さない）。
   * 空のあいだは画面に「準備中」と出し、連絡は GitHub の Issue へ案内する
   */
  operator: {
    tradeName: process.env.OPERATOR_NAME || "",
    contactEmail: process.env.CONTACT_EMAIL || "",
  },
  /** GitHub リポジトリ */
  repository: {
    url: "https://github.com/sogoogos/gikai-lens",
    newIssueUrl: "https://github.com/sogoogos/gikai-lens/issues/new?template=data-error.yml",
    issuesUrl: "https://github.com/sogoogos/gikai-lens/issues",
  },
  /** 公式の X アカウント（リンクだけ。ウィジェットは置かない） */
  xAccount: { handle: "@gikai_lens", url: "https://x.com/gikai_lens" },
  /** サイト独自の文章のライセンス */
  contentLicense: { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/deed.ja" },
  /** Cloudflare Web Analytics（本番のみ。sample モードでは出さない） */
  cfWebAnalyticsToken: process.env.CF_WEB_ANALYTICS_TOKEN || "",
} as const;
