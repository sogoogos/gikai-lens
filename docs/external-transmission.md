---
title: 外部送信について
description: 議会レンズを閲覧したときに、閲覧者の情報がどこに送られるか。
---

# 外部送信について

政治に関するサイトの閲覧履歴は、閲覧した人の政治的な関心を推測できる情報になりえます。そのため議会レンズは、閲覧者の情報を第三者にできるだけ送らない作りにしています。法的な義務の有無にかかわらず、電気通信事業法の外部送信規律の趣旨に沿って、送信する情報を公表します。

## 使っていないもの

- Google アナリティクスなどの広告系の解析ツール、広告
- Cookie
- YouTube の埋め込み、X（旧 Twitter）のウィジェット、「いいね」ボタンなどの外部の埋め込み
- Google Fonts などの外部のフォント配信（フォントはこのサイトから配信しています）

ブラウザに対して、このサイトと下記の解析以外への通信を禁止する設定（Content Security Policy）をしています。

## 送信している情報

### Cloudflare Web Analytics（アクセス解析）

| 項目 | 内容 |
|---|---|
| 送信先 | Cloudflare, Inc.（このサイトの `/cdn-cgi/rum`、または `cloudflareinsights.com`） |
| 目的 | ページごとの閲覧数、参照元、国、表示速度の把握 |
| 送信される情報 | 閲覧したページの URL（`?` 以降の文字列は記録されません）、参照元、ページの表示にかかった時間などの計測値。Cloudflare の集計では、国・ブラウザ・OS・端末の種類（パソコン・スマートフォンなど）ごとに数えられます |
| 使わないもの | Cookie や localStorage など、ブラウザに情報を残す仕組みは使われません。解析のために、IP アドレスやブラウザの情報から閲覧者を見分けること（フィンガープリント）もされません |
| 保存 | 送られた計測値は、7日間はそのまま保存され、その後は約10%に間引いて集計されます。運営者が見られるのは過去6か月分の集計です |
| 相手方のプライバシーポリシー | https://www.cloudflare.com/privacypolicy/ |

上の内容は、Cloudflare の資料（[Web Analytics について](https://developers.cloudflare.com/web-analytics/about/)・[データの集め方](https://developers.cloudflare.com/web-analytics/data-metrics/data-origin-and-collection/)・[集計の項目](https://developers.cloudflare.com/web-analytics/data-metrics/dimensions/)・[よくある質問](https://developers.cloudflare.com/web-analytics/faq/)・[製品の説明](https://www.cloudflare.com/web-analytics/)）で確かめたものです（2026年12月8日）。解析で見るのはページ単位の閲覧数だけで、議場レンズの切り替えなどの操作は計測していません。

### サイトの配信

このサイトは Cloudflare Pages から配信しています。ページを表示するために、閲覧者の IP アドレスなどの通信情報が配信事業者に届きます。

また Cloudflare は、通信に失敗したときの報告（Network Error Logging）をブラウザに求める設定を、このサイトの応答に付けています。通信に失敗したときに限り、ブラウザによっては、失敗したページの URL・エラーの種類・かかった時間などを Cloudflare（`a.nel.cloudflare.com`）に送ります。正常に表示できたときは送られません。

## サイト内で入力した情報

- 郵便番号検索に入力した郵便番号は、ブラウザの中だけで照合します。どこにも送信・記録しません（全国分の対応表を読み込んで手元で探しています）。URL にも含めません。
- サイト内検索の検索語も、ブラウザの中だけで処理します。
- 議場のページの「議席の基準」で選んだ会派は、共有できるように、ページの URL の `?kaiha=` 以降に入ります。選ぶだけでは、どこにも送信しません。その URL を開き直したり、共有された URL を開いたりすると、ほかのページと同じく、`?` 以降を含む URL が配信事業者（上の「サイトの配信」）に届きます。アクセス解析では、`?` 以降の文字列は記録されません。
