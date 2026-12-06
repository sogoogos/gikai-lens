# 実装計画（承認済み）

2026-12-05 に承認された計画と、その時点での決定事項の記録です。仕様の原文はリポジトリ直下の `CLAUDE.md`。

## 決定事項

| #   | 論点                       | 決定                                                                                                                                                                                                                                                            |
| --- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 出典の持ち方               | **出典レジストリ方式**。`sources.json` に出典をまとめ、各値は `sourceId` で参照する。web のローダーがビルド時に仕様どおりの `{ value, source: { url, title, retrievedAt }, note }` に展開する                                                                   |
| 2   | 人と在職                   | `Person`（人）と `Membership`（ある院での在職）を分離。ID は全議会で一意な連番 `m123`（桁数固定なし）。slug は初回付与後に凍結し、改名してもURLは不変。院をまたいだ場合は最新の在職先ページを正とし旧URLは301                                                   |
| 3   | 議席図の色分けと並び順     | **会派**で色分けし、**議席数の多い会派から左に**並べる。左右の位置に政治的な意味はないことを画面に明記                                                                                                                                                          |
| 4   | レンズの定義               | 世襲＝本人の3親等以内の血族・姻族に国会議員・首長・閣僚経験者がいる／元官僚＝中央省庁（府省庁）で職員として勤務した経歴が出典で確認できる（自治体職員・独法・議員秘書は含めない）／当選1回＝その院での当選回数が1／70歳以上＝基準日時点の満年齢（基準日を表示） |
| 5   | 参議院                     | 郵便番号検索で参院選挙区の代表まで出すため、参院の（架空）議員詳細ページも Phase 0 で生成する。テンプレートが共通でパンくずからも参院のページへリンクするので、参院の議場ビューとレンズのページも生成する（2026-12-06 追認）                                    |
| 6   | 文章コンテンツ             | 編集方針・用語解説などの文章はPRで「下書き」と明示し、運営者の確認後に確定扱い                                                                                                                                                                                  |
| 7   | サイト独自文章のライセンス | CC BY 4.0                                                                                                                                                                                                                                                       |
| 8   | 運営者情報                 | 屋号・連絡先・ドメインは未定。`gikai-lens.config.ts` のプレースホルダで進める。公開先は https://github.com/sogoogos/gikai-lens                                                                                                                                   |
| 9   | コードの著作権表記         | LICENSE（MIT）の著作権者は「gikai-lens contributors」（2026-12-06）                                                                                                                                                                                              |
| 10  | 本文フォントの読み込み     | Noto Sans JP・Inter は `font-display: optional`。初回は端末のフォントで表示し、2回目以降はセルフホストのフォント。ロゴの書体は `swap`（2026-12-06）                                                                                                              |
| 11  | 色の調整                   | コントラスト 4.5:1 を満たすため、サブテキスト #64748B → #5D6B80、リンク #3F7F68 → #3A7761（2026-12-06）                                                                                                                                                         |
| 12  | URL のローマ字             | 外務省ヘボン式（パスポート表記。長音は書かない：かくう→kaku、おおの→ono）。同じ綴りでも先頭の議員IDで区別できる（2026-12-06）                                                                                                                                    |

技術判断：Astro（静的出力）＋ Preact アイランド、zod v4、`packages/core`（純粋関数）、素のCSS＋デザイントークン、Fontsource によるフォントのセルフホスト、Biome、Vitest、Pagefind、satori＋resvg、GitHub Actions から `wrangler pages deploy`。Node 26 LTS、pnpm 12。

## リポジトリ構成

```
apps/web/            Astro サイト（pages / components / islands / lib / styles）
packages/schema/     zod スキーマ・型・JSON Schema 出力
packages/core/       議席配置・レンズ判定・年齢・slug（純粋関数）
packages/pipeline/   取得アダプタ・サンプル生成器・検証・差分レポート
data/raw|normalized|self-reported|sample/
```

`data/normalized/` と `data/sample/` は同じ構造：

```
manifest.json        { mode: "real" | "sample", schemaVersion, generatedAt }
sources.json         出典レジストリ
assemblies.json  chambers.json  parties.json  elections.json  lenses.json
kokkai/{shugiin,sangiin}/  factions.json  districts.json  committees.json  memberships.json
people/m123.json     1人1ファイル
roles.json
postal/              郵便番号 → 選挙区（ブラウザに丸ごと配信して手元で引く）
```

サンプルと実データの混在防止：ビルドは `DATA_DIR` の1ディレクトリだけを読み、`manifest.mode` と出典IDの接頭辞の両方で検査する。`mode=sample` のときは全ページにバナー・`noindex`・robots.txt で全拒否・解析タグなし。

## URL（Phase 0）

| URL                                                         | 内容                                               |
| ----------------------------------------------------------- | -------------------------------------------------- |
| `/`                                                         | トップ                                             |
| `/kokkai/shugiin/`                                          | 議場ビュー（レンズ＝すべて）                       |
| `/kokkai/shugiin/lens/{slug}/`                              | レンズのページ                                     |
| `/kokkai/{chamber}/members/`                                | 議員一覧                                           |
| `/kokkai/{chamber}/members/{id}-{romaji}/`                  | 議員詳細                                           |
| `/kokkai/{chamber}/{districts,factions,committees}/{slug}/` | 最小版                                             |
| `/parties/{slug}/`                                          | 政党                                               |
| `/area/`                                                    | 郵便番号検索                                       |
| `/search/`                                                  | サイト内検索                                       |
| `/about/*`                                                  | 編集方針・データの出典・外部送信・誤り報告・運営者 |

## Phase 0 のステップ

1. 雛形
2. `packages/schema`
3. `packages/core`
4. サンプルデータ生成器と検証
5. web 基盤
6. 議場ビュー＋レンズ
7. 議員詳細・一覧・最小ページ
8. 郵便番号検索
9. 共通ページ・docs・OSS運用ファイル
10. Pagefind・sitemap・robots・404・OGP
11. CI・Dependabot・Lighthouse CI

## 実データ着手前に解決すること

- 衆議院・参議院サイトの利用条件（政府標準利用規約の対象外）。不明なら止めて確認する
- 性別・世襲・元官僚について、何を出典として認めるか
- Cloudflare Pages 無料枠のファイル数上限（地方議会へ広げる段階で配信方法を見直す）
