# 夜間のデータ更新を起動する Worker

GitHub Actions の予定実行（schedule）は、GitHub の側で6〜12時間遅れて日中に始まっていました。参議院のサイトは日本時間の夜間（0時〜6時）にだけ取得する約束なので（docs/plan.md の決定事項32）、Cloudflare Workers の Cron Triggers（無料）から、毎日 3時17分（日本時間）に夜間のデータ更新（`.github/workflows/nightly-data.yml`）を `workflow_dispatch` で起動します。手動の起動は、遅れずに始まります。

- この Worker は HTTP の入口を持ちません（`scheduled` だけ。workers.dev のアドレスも使いません）。サイト本体（静的サイト）とは別で、閲覧者のアクセスには関わりません。
- 夜間のデータ更新のワークフローには、もう `schedule` はありません。この Worker が止まると、夜間のデータ更新も止まります（夜間の Pull Request が来なくなります）。起動できなかった日は、「夜間の起動の見張り」（`.github/workflows/nightly-watch.yml`）が失敗し、GitHub から通知が届きます（下の「起動できなかった日」）。
- 起動に失敗しても、Cloudflare にやり直させません（`controller.noRetry()`）。起動が重なって出典のサイトを1日に2回以上取得するより、その晩を飛ばします。

## 初めの設定（運営者が1回だけ）

1. GitHub で fine-grained のトークンを作る（Settings → Developer settings → Fine-grained tokens）。
   - Repository access：Only select repositories → このリポジトリだけ
   - Permissions：Actions を Read and write（ほかは付けない）
   - 有効期限：無理なく作り直せる長さ（1年以内）にして、切れる日を控えておく。切れると起動できず、Cloudflare のログに HTTP 401 が出て、見張りから通知が届く。作り直したら、手順3の `wrangler secret put` をもう一度行う
   - このトークンでできること：このリポジトリのワークフローの起動のほか、実行の取り消し・やり直し、実行とログの削除、ワークフローの無効化・有効化、キャッシュと成果物の削除。コードの書き換えや、Pull Request のマージはできない
   - 漏れたとき：GitHub でトークンを取り消し（Fine-grained tokens → Revoke）、新しく作って手順3の `wrangler secret put` をし直す
2. Cloudflare にログインする（`tools/deploy` の wrangler を使う）：

   ```sh
   cd tools/deploy && pnpm install --frozen-lockfile && ./node_modules/.bin/wrangler login
   ```

3. トークンを Worker の秘密情報に置き、Worker を配置する：

   ```sh
   ./node_modules/.bin/wrangler secret put GITHUB_TOKEN --config ../nightly-trigger/wrangler.toml
   ./node_modules/.bin/wrangler deploy --config ../nightly-trigger/wrangler.toml
   ```

4. 次の朝、GitHub の Actions で「夜間のデータ更新」が 3時17分ごろに `workflow_dispatch` で始まったことを確かめる。Cloudflare のダッシュボードでも見られる：
   - 起動の成否と失敗の理由（HTTP 401 など）、始まった実行の URL：Workers & Pages → gikai-lens-nightly-trigger → Observability（Workers Logs。7日分）
   - 予定の実行ごとの成否だけ：Workers & Pages → gikai-lens-nightly-trigger → Settings → Trigger Events → View events（直近100回分）
   - 配置のあと、予定の変更が行き渡るまで最長15分かかり、そのあいだの予定は飛ぶことがある

## 起動できなかった日

「夜間の起動の見張り」（`.github/workflows/nightly-watch.yml`）が、毎日12時（日本時間。GitHub の予定実行なので遅れることがある）に、その日の3時より後に「夜間のデータ更新」の実行があったかを確かめます。なければ失敗し、GitHub から通知が届きます。出典のサイトには取りにいきません。

通知が来たら、Cloudflare の Observability で失敗の理由を見ます（トークンの期限切れなら作り直す、など）。その日のうちに Actions の画面から「夜間のデータ更新」を手動で起動することもできます（日本時間の0時〜6時の外なら、参議院は取得せず前回のデータのまま進みます。決定事項32）。

GitHub は、公開リポジトリで60日間動き（コミットなど）がないと、予定実行（この見張り）を止めます。夜間の Pull Request をマージしていれば止まりません。

## 変えるとき

- 時刻は `wrangler.toml` の `crons`（UTC）。参議院を取得する時間帯（日本時間 0時〜6時）の中にする。
- コードを変えたら、もう一度 `wrangler deploy` する（GitHub への push では配置されない）。
