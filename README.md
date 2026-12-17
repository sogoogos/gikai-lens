# 議会レンズ（ぎかいレンズ）

**議員と政治資金を、いろいろな角度から。**

日本の議員（まずは国会議員）を、「議場（議席図）」「選挙区」「組織」「時間」など複数の入口から眺められる、オープンソースの静的サイトです。どこから入っても同じ議員のページにたどり着き、すべての値に出典がついています。


> [!NOTE]
> [gikai-lens.org](https://gikai-lens.org/) で公開しています。公開しているサイトに載せているのは、衆議院・参議院・国立国会図書館（国会会議録）・総務省などの公式の出典から取り込んだ**実データ**です（世襲・政治資金などは準備中。政党の所属も、取り込めるまでは準備中）。
>
> 手元で開発するときの既定のビルドは、**架空のサンプルデータ**を使います（画面に「サンプルデータ（架空）」のバナーが出ます）。

## 方針

- 中立：特定の政党・候補・政策を推したり貶めたりしない。全議員に同じ項目を同じ深さで表示する
- 点数・ランキング・評価をしない
- すべての値に出典（URL・取得日）をつける
- 閲覧者の情報を第三者の広告事業者に送らない（Cookie なし、外部埋め込みなし）

詳しくは [編集方針](docs/editorial-policy.md) を見てください。

## 構成

```
apps/web/            Astro による静的サイト（Preact のアイランドは郵便番号検索のみ）
packages/schema/     zod によるデータスキーマ（web と pipeline で共有）
packages/core/       議席配置・レンズ判定・年齢・slug などの純粋関数
packages/pipeline/   データの取得・検証・サンプル生成
data/sample/         架空のサンプルデータ
data/normalized/     検証済みの実データ（公開しているサイトが読むデータ）
data/schema/         データの JSON Schema
docs/                編集方針・データの出典・計画
```

## 開発

Node.js 26 以上と pnpm 12 が必要です。

```sh
pnpm install
pnpm dev                       # 開発サーバー（http://localhost:4321）
pnpm build                     # 静的サイトを apps/web/dist に出力
pnpm test                      # テスト
pnpm data:validate data/sample # データの検証
pnpm data:lastmod data/normalized # データを手で直したあと、ページの更新日（page-lastmod.json）をそろえる
pnpm data:build                # 公式の出典から実データ（data/normalized）を取り込む
pnpm data:diff <前回> <今回>     # 2つのデータの差分を Markdown で出す
pnpm check                     # lint・型チェック・テスト・データ検証・ビルドをまとめて実行
```

サイトが読むデータは環境変数 `DATA_DIR`（既定は `data/sample`）で切り替えます。サンプルデータでビルドしたサイトには「サンプルデータ（架空）」のバナーが出て、検索エンジンにも載りません。

## 公開（Cloudflare Pages）

CI が通った main を、GitHub Actions（`.github/workflows/deploy.yml`）が Cloudflare Pages に公開します。公開するのは実データ（`data/normalized`）のビルドです。

必要な設定（GitHub の Settings）：

- Environments → `production`：
  - Deployment branches and tags：Selected branches and tags で `main` だけにする（ほかのブランチから起動した実行は、Cloudflare のトークンを使えません）
  - Environment secrets：`CF_PAGES_API_TOKEN`（Cloudflare Pages の編集権限を持つ API トークン）、`CF_PAGES_ACCOUNT_ID`（Cloudflare のアカウント ID）
  - Cloudflare のトークンは、リポジトリの Secrets（Secrets and variables → Actions → Repository secrets）には置きません。置くと、`environment` を指定していない古い版のワークフローを持つブランチから使えてしまいます（以前の名前 `CLOUDFLARE_API_TOKEN`・`CLOUDFLARE_ACCOUNT_ID` も消します）
  - 「Allow administrators to bypass configured protection rules」は外します
- Secrets and variables → Actions → Variables：
  - `SITE_URL`（公開アドレス。`https://gikai-lens.org`）
  - `OPERATOR_NAME`・`CONTACT_EMAIL`（運営者情報の屋号と連絡先。ないときは公開の処理を止める）
  - `CF_WEB_ANALYTICS_TOKEN`（Cloudflare Web Analytics のトークン。ないときは解析のビーコンを入れず、「外部送信について」のページに使っていないと書く）

Cloudflare Pages のプロジェクト（gikai-lens）がなければ、最初の公開のときに作ります。

## 政治資金の取り込み

資金管理団体の収支報告書は、夜間の取り込みとは別に、定期公表のあとに GitHub Actions の「政治資金の取り込み」（`.github/workflows/funds.yml`）を手動で起動して読み取ります（docs/plan.md の決定事項31・41）。結果は Pull Request になります。

届出先ごとに、2回に分けて起動します。「届出先」で `minister`（総務大臣届出。総務省の公表）か `prefecture`（都道府県の選挙管理委員会届出。各都道府県の公表）を選びます。結果は同じブランチに作るので、1つをマージしてから次を起動します。都道府県の分は、起動する前に、その年分の一覧のページを `packages/pipeline/src/sources/pref-funds.ts` に足します（手順は [docs/data-pipeline.md](docs/data-pipeline.md)）。

読み取った報告書は、団体の訂正で差し替わることがあります。夜間の取り込みが毎晩少しずつ確かめ（`pnpm data:funds-recheck`。30日で1回り）、変わっていれば Issue「収支報告書の差し替えを読み直す」で知らせるので、書かれているとおりに起動して読み直します。

定期公表は年に1回（11月ごろ）です。夜間の取り込みが毎日、総務省の政治資金のページでいちばん新しい定期公表の回を確かめ（`pnpm data:funds-latest`）、まだ読んでいない回（その年分の結果がまだない回）が出ていれば「政治資金の定期公表（SS…）を読み取る」という Issue を作って知らせます（同じ回の Issue は1つだけ）。ページの作りが変わって確かめられない晩は、Pull Request を作ったあとで夜間の実行を失敗にします。読み取りそのものは、Issue を見た運営者が起動します。「定期公表の回」を空にして起動すると、いちばん新しい回を読みます。「合わない」ものだけを読み直すとき（読み方を直したあとなど）は「合わないものだけ読み直す」を、費用をかけずに何件の帯を送れるかを確かめるときは「Claude に送らず確かめる」を選びます（結果は実行の Summary に出ます）。

議員ページの政治資金の欄は、衆議院議員全員について、数値か理由つきの「データなし」が決まるまで「準備中」です。全員がそろうと、夜間の取り込みか政治資金の取り込みが、その年分を `data/normalized/manifest.json` の `fundsPublishedYears` に記録し、Pull Request の報告に、太字で「この Pull Request をマージすると、（年分）の政治資金が議員ページに出ます」と書きます（夜間の取り込みと政治資金の取り込みで同じ文です）。マージすると数値が出ます。一度公開した年分は、あとから資金管理団体が増えても全員を準備中に戻さず、増えた団体の議員だけを「まだ読み取っていない」とします。公開をやめるときは、その年分を `fundsPublishedYears` から消して `pnpm data:lastmod data/normalized` を実行します（全員がそろっている年分は、次の取り込みでまた記録されます）。

必要な設定（Claude Console と GitHub の Settings）：

- Claude Console → Workload identity（ワークロード ID）→ ワークロードを接続 → GitHub Actions：
  - ルール（保管する API キーは作らない）：
    - サブジェクトパターン `repo:sogoogos@24484961/gikai-lens@1485366278:environment:anthropic`、オーディエンス `https://api.anthropic.com`
      - このリポジトリは GitHub の OIDC の subject が「変わらない形」（名前のあとに数値の ID が付く。`gh api repos/sogoogos/gikai-lens/actions/oidc/customization/sub` の `sub_claim_prefix`）なので、`repo:sogoogos/gikai-lens:…` では合わない
    - 追加のクレーム条件：`repository_owner` = `sogoogos`、`repository_owner_id` = `24484961`、`repository` = `sogoogos/gikai-lens`、`ref` = `refs/heads/main`、`event_name` = `workflow_dispatch`
    - 権限の範囲（OAuth スコープ）：`workspace:developer`（ワークスペースの中の Claude の API だけ。`org:admin` は選ばない。推論だけの `workspace:inference` は、2026-12 の時点で Console の画面では選べない）
  - サービスアカウント：`gikai-lens-funds`
- Environments → `anthropic`：
  - Deployment branches and tags：Selected branches and tags で `main` だけにする
  - Environment variables（秘密ではない）：`ANTHROPIC_FEDERATION_RULE_ID`・`ANTHROPIC_ORGANIZATION_ID`・`ANTHROPIC_SERVICE_ACCOUNT_ID`・`ANTHROPIC_WORKSPACE_ID`
  - 「Allow administrators to bypass configured protection rules」は外します

ワークフローは、実行のたびに GitHub の OIDC トークンを、10分ほどだけ使える Claude の API のトークンに換えて使います（ID 連携。`packages/pipeline/src/funds/client.ts`）。読み始める前に1回交換してみて、ルールや Variables が違って断られれば、総務省から取得する前に失敗で止まります（理由は Claude Console の「認証イベント」に出ます）。途中で断られたとき（400・401・403）は、それまでに読めた分で Pull Request を作り、説明の先頭に止めた理由を書きます。一時的な失敗（429・5xx など）は、その団体だけ読まずに次へ進みます。

手元で試すとき（`ant auth login` か `ANTHROPIC_API_KEY`。`pdftoppm`・`pdfinfo`（poppler）と `tesseract`（日本語のデータ）が要ります）：

```sh
pnpm data:funds --dry-run --limit 5
```

`--dry-run` は Claude に送らず、ページの見分けと帯の確かめだけを行います。

## 貢献

データの誤りの報告や改善の提案を歓迎します。[CONTRIBUTING.md](CONTRIBUTING.md) を読んでください。

## ライセンス

- コード：[MIT](LICENSE)
- データ：出典ごとの利用条件に従います（[DATA_LICENSE.md](DATA_LICENSE.md)）
- サイト独自の文章：[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja)
