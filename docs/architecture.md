# アーキテクチャ

ブラウザとRust CLIは同じ [HTTP API](api.md) を利用します。Docker ComposeはアプリとPostgreSQLを起動します。直接起動するとSQLiteを選べます。データの正本は [DB](database.md) です。

| パス | 責務 |
| --- | --- |
| `src/server.ts` | 起動、HTTPリクエストの振り分け、終了処理 |
| `src/server/` | 認証、HTTP入出力、入力検証、静的配信、機能別のAPIハンドラ |
| `src/request-security.ts` | 試行制限・セッションハッシュ |
| `src/database/` | DB接続、バージョン付きマイグレーション、オンラインバックアップ |
| `src/shared/models.d.ts` | 管理画面とKioskが受け取るレコードの型 |
| `src/client/app.ts` | Web画面の状態管理、描画、操作イベント |
| `src/client/api.ts`、`src/client/export.ts` | HTTP通信、JSON・Markdown・ICSの出力処理 |
| `src/client/notes/` | ノートのフォルダ、閲覧、ゴミ箱の表示とMarkdown描画 |
| `src/client/project-view.ts`、`src/client/task-planning.ts` | プロジェクトと工数、親子タスク、チェックリスト、繰り返しタスクの画面 |
| `src/server/task-graph.ts`、`src/server/task-series.ts` | 依存関係と進捗の計算、繰り返しタスクの日付計算と生成 |
| `src/server/effort.ts` | 予定工数、集中時間、完了タスク数の期間集計 |
| `src/client/recurrence.ts` | 画面の表示範囲内で繰り返し予定を展開 |
| `vendor/editor.mjs` | Markdown、リッチテキスト、Mermaid、数式のローカルバンドル |
| `cli/src/main.rs`、`cli/src/browser.rs` | CLI操作と既定のブラウザでのURL起動 |

ノート更新は楽観ロックを使用し、履歴はDBトリガーで同じ更新処理内に保存します。タイマーはDBで稼働1件を制約します。タスクと予定は最終更新が優先されます。繰り返し予定の展開結果はブラウザとCLIで計算します。CLIは次回通知に必要な期間だけを調べます。

繰り返しタスクは、Webを閉じている間もサーバーが生成します。起動直後と毎分に日本時間の当日までを確認し、生成済みの日付を記録します。行の作成と処理位置の更新は同じトランザクションで行います。再起動後も自動生成は続きます。
