# データのライセンス

このリポジトリのコードは [MIT ライセンス](LICENSE) ですが、データは出典ごとに利用条件が異なります。データを再利用するときは、各値の出典（`sources.json`）とこの文書を確認してください。

## 区分

`sources.json` の `licenseId` が、下の見出しに対応します。

### sample — 架空のサンプルデータ

`data/sample/` は開発用に作った架空のデータです。実在の人物・団体・地名とは関係ありません。[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/deed.ja) で提供します。

### self-reported — 本人申告

議員事務所から申告された特徴（`data/self-reported/`）。準備中。利用条件は申告を受ける際の取り決めとあわせて決めます。

### 実データの出典（準備中）

次の出典は、利用条件を確認してから使います。確認できるまでは、このリポジトリに実データを入れません。

| licenseId | 出典 | 利用条件 |
|---|---|---|
| shugiin | 衆議院ウェブサイト | 確認中 |
| sangiin | 参議院ウェブサイト | 確認中 |
| gov-standard-2.0 | 総務省などの府省のウェブサイト（政府標準利用規約 第2.0版が適用されるもの） | 確認中 |
| kokkai-kaigiroku | 国会会議録検索システム | 確認中 |
| japanpost-zipcode | 日本郵便 郵便番号データ | 確認中 |
| other | 個別に記載 | — |

## このプロジェクトで作ったもの

- データの構造（スキーマ、`data/schema/`）：MIT
- サイト独自の文章（用語解説・編集方針など）：[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja)
