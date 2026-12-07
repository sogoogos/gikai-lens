# データのライセンス

このリポジトリのコードは [MIT ライセンス](LICENSE) ですが、データは出典ごとに利用条件が異なります。データを再利用するときは、各値の出典（`sources.json`）とこの文書を確認してください。

## 区分

`sources.json` の `licenseId` が、下の見出しに対応します。

### sample — 架空のサンプルデータ

`data/sample/` は開発用に作った架空のデータです。実在の人物・団体・地名とは関係ありません。[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/deed.ja) で提供します。

### self-reported — 本人申告

議員事務所から申告された特徴（`data/self-reported/`）。準備中。利用条件は申告を受ける際の取り決めとあわせて決めます。

### 実データの出典

実データ（`data/normalized/`）は、いまは国会の院・都道府県・選挙区・郵便番号と、選挙の党派別の結果だけです。議員・政党・会派などは準備中です。各出典の利用条件は 2026-12-06 に確認したものです（詳しくは [データの出典](docs/data-sources.md)）。

| licenseId | 出典 | 利用条件 |
|---|---|---|
| pdl-1.0 | 総務省・首相官邸・国立国会図書館（国会会議録検索システム）・e-Gov | [公共データ利用規約（第1.0版）](https://www.digital.go.jp/resources/open_data/public_data_license_v1.0)。CC BY 4.0 と互換。出典の記載と、加工した場合はその旨の記載が必要 |
| gov-standard-2.0 | e-Stat など | [政府標準利用規約（第2.0版）](https://www.e-stat.go.jp/terms-of-use)。CC BY 4.0 と互換 |
| law | 法令の条文（公職選挙法の別表など） | 著作権の対象外（著作権法第13条） |
| cc-by-4.0 | 北海道のウェブサイト（振興局ごとの所管区域） | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja)。北海道の[サイトポリシー](https://www.pref.hokkaido.lg.jp/site-info/sitepolicy.html)で「原則、全てのページがオープンデータ」とされている。出典の記載と、加工した場合はその旨の記載が必要 |
| shugiin | 衆議院ウェブサイト | 独自の規約。著作権法で認められた範囲での利用に限られ、無断の改変は不可。再配布などについて問い合わせたところ、規約と著作権法に照らして利用者が判断するようにとの回答（2026-12-07） |
| sangiin | 参議院ウェブサイト | 独自の規約。著作権法で認められた範囲での利用に限られ、無断の改変は不可。再配布などについて問い合わせ中 |
| japanpost-zipcode | 日本郵便 郵便番号データ | 日本郵便は著作権を主張せず、自由に配布してよいとしている |
| other | 個別に記載 | — |

数値データや簡単な表は、そもそも著作権による保護の対象ではありません（PDL1.0 にも明記）。ただし、どの出典も、出典を示して使うことを前提にしています。

## このプロジェクトで作ったもの

- データの構造（スキーマ、`data/schema/`）：MIT
- サイト独自の文章（用語解説・編集方針など）：[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja)
