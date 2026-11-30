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
| `src/client/recurrence.ts` | 画面の表示範囲内で繰り返し予定を展開 |
| `vendor/editor.mjs` | Markdown、リッチテキスト、Mermaid、数式のローカルバンドル |
| `cli/src/main.rs`、`cli/src/browser.rs` | CLI操作と既定のブラウザでのURL起動 |

ノート更新は楽観ロックを使用し、履歴はDBトリガーで同じ更新処理内に保存します。タイマーはDBで稼働1件を制約します。タスクと予定は最終更新が優先されます。繰り返し予定の展開結果はブラウザとCLIで計算します。CLIは次回通知に必要な期間だけを調べます。
