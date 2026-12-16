# 貢献のしかた

議会レンズへの関心をありがとうございます。参加する前に、[編集方針](docs/editorial-policy.md) と [行動規範](CODE_OF_CONDUCT.md) を読んでください。Issue や Pull Request を送ることで、編集方針に同意したものとみなします。

## データの誤りを報告する

1. [「データの誤り報告」の Issue](https://github.com/sogoogos/gikai-lens/issues/new?template=data-error.yml) を開きます。
2. 該当する議員・項目・いまの表示・正しい値・**根拠の URL** を書きます。根拠は、公式サイトや公的資料など誰でも確認できるものにしてください。
3. 運営者が根拠を確認して訂正します。

GitHub を使わない場合は、サイトの「誤りを報告する」ページにあるメールアドレスへ送ってください。

## Pull Request の方針

- **実データの追加・変更には出典が必須です。** 値には `sources.json` に登録した出典の ID をつけてください。出典のない値は受け付けません。
- 実データ（`data/normalized/`）とサンプルデータ（`data/sample/`）を混ぜないでください。検証（`pnpm data:validate`）で検出されます。
- 個人の寄附者名、議員の親族のうち私人の情報は追加できません。
- 議員の評価・点数・ランキングにあたる機能や表示は追加しません。
- 本人申告の特徴（ハッシュタグ）は、議員事務所からの申告として確認できたものだけを `data/self-reported/` に追加します。
- 公開しているサイトに載っていた誤りを直すときは、何が誤っていてどう直したかを `docs/corrections/` に書いてください（「最近の変更」のページに「議会レンズの訂正」として出ます）。
- AI で生成した文章を事実として載せないでください。

## 開発の流れ

```sh
pnpm install
pnpm dev     # 開発サーバー
pnpm check   # lint・型チェック・テスト・データ検証・ビルド
```

- コードは TypeScript（strict）。整形と lint は Biome（`pnpm format`）。
- データの形を変えるときは `packages/schema` を直し、`pnpm data:json-schema` で JSON Schema を更新してください。
- サンプルデータは `pnpm data:sample` で作り直せます（シード固定なので毎回同じ結果になります）。
- コミットは小さな単位で、何をしたかを日本語で短く書いてください。
