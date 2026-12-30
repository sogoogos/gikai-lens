/**
 * ページの共有（#172、docs/plan.md の決定事項42）。
 *
 * 共有の文は、ページの題名・URL・ハッシュタグだけにする。誘導や評価の文、政治資金の金額は入れない。
 * 画面（ShareMenu.astro）とブラウザの処理の両方が、ここの関数で同じ文と URL を作る。
 */

/** ページの題名から、終わりのサイト名（「｜議会レンズ」）を除く */
export function pageOwnTitle(title: string, siteName: string): string {
  return title.replace(new RegExp(`\\s*｜\\s*${siteName}$`), "");
}

/** ページの題名（「…｜議会レンズ」）から、共有の文に使う題名を作る。サイト名はいつも1回だけ付ける */
export function shareTitle(title: string, siteName: string): string {
  const own = pageOwnTitle(title, siteName);
  return own === siteName ? siteName : `${own}｜${siteName}`;
}

/**
 * 共有する URL。ページの URL に、ページの状態を表す条件（選んだ会派・レンズの条件など。params）だけを付ける。
 * ほかの文字列（SNS などが付ける目印の fbclid・utm_source など）は、たどってきた道が分かるので付けない
 */
export function shareUrl(base: string, search: string, params: readonly string[] = []): string {
  const url = new URL(base);
  url.search = "";
  url.hash = "";
  const from = new URLSearchParams(search);
  for (const key of params) {
    const value = from.get(key);
    if (value) url.searchParams.set(key, value);
  }
  return url.href.replace(/%2C/g, ",");
}

/** X の投稿の画面を開くリンク（X の Web Intent。スクリプトは使わない） */
export function xPostUrl(title: string, url: string, hashtag: string): string {
  const q = (key: string, value: string) => `${key}=${encodeURIComponent(value)}`;
  return `https://x.com/intent/tweet?${[q("text", title), q("url", url), q("hashtags", hashtag.replace(/^#/, ""))].join("&")}`;
}

/** 端末の共有の画面に渡すもの */
export function shareData(title: string, url: string, hashtag: string) {
  return { title, text: `${title} ${hashtag}`, url };
}
