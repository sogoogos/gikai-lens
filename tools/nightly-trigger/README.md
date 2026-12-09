# 夜間のデータ更新を起動する Worker

GitHub Actions の予定実行（schedule）は、GitHub の側で6〜12時間遅れて日中に始まっていました。参議院のサイトは日本時間の夜間（0時〜6時）にだけ取得する約束なので（docs/plan.md の決定事項32）、Cloudflare Workers の Cron Triggers（無料）から、毎日 3時17分（日本時間）に夜間のデータ更新（`.github/workflows/nightly-data.yml`）を `workflow_dispatch` で起動します。手動の起動は、遅れずに始まります。

- この Worker は HTTP の入口を持ちません（`scheduled` だけ。workers.dev のアドレスも使いません）。サイト本体（静的サイト）とは別で、閲覧者のアクセスには関わりません。
- 夜間のデータ更新のワークフローには、もう `schedule` はありません。この Worker が止まると、夜間のデータ更新も止まります（夜間の Pull Request が来なくなります）。

## 初めの設定（運営者が1回だけ）

1. GitHub で fine-grained のトークンを作る（Settings → Developer settings → Fine-grained tokens）。
   - Repository access：Only select repositories → このリポジトリだけ
   - Permissions：Actions を Read and write（ほかは付けない）
   - 有効期限：最長にして、切れる前に作り直す（切れると起動できず、Cloudflare のログに HTTP 401 が出る）
2. Cloudflare にログインする（`tools/deploy` の wrangler を使う）：

   ```sh
   cd tools/deploy && pnpm install --frozen-lockfile && ./node_modules/.bin/wrangler login
   ```

3. トークンを Worker の秘密情報に置き、Worker を配置する：

   ```sh
   ./node_modules/.bin/wrangler secret put GITHUB_TOKEN --config ../nightly-trigger/wrangler.toml
   ./node_modules/.bin/wrangler deploy --config ../nightly-trigger/wrangler.toml
   ```

4. 次の朝、GitHub の Actions で「夜間のデータ更新」が 3時17分ごろに `workflow_dispatch` で始まったことを確かめる。Cloudflare のダッシュボード（Workers & Pages → gikai-lens-nightly-trigger → Logs）でも、起動の成否が見られる。

## 変えるとき

- 時刻は `wrangler.toml` の `crons`（UTC）。参議院を取得する時間帯（日本時間 0時〜6時）の中にする。
- コードを変えたら、もう一度 `wrangler deploy` する（GitHub への push では配置されない）。
