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
  /** 公開URL（未取得のため予約済みの .example ドメインを仮置き） */
  siteUrl: process.env.SITE_URL || "https://gikai-lens.example",
  /** 運営者情報（屋号と専用連絡先のみ。住所は出さない）— 未定 */
  operator: {
    tradeName: "（屋号は準備中）",
    contactEmail: "contact@gikai-lens.example",
  },
  /** GitHub リポジトリ（公開先は未定） */
  repository: {
    url: "https://github.com/OWNER/gikai-lens",
    newIssueUrl: "https://github.com/OWNER/gikai-lens/issues/new?template=data-error.yml",
  },
  /** サイト独自の文章のライセンス */
  contentLicense: { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/deed.ja" },
  /** Cloudflare Web Analytics（本番のみ。sample モードでは出さない） */
  cfWebAnalyticsToken: process.env.CF_WEB_ANALYTICS_TOKEN || "",
} as const;
