# アーキテクチャ

ブラウザとRust CLIは同じ [HTTP API](api.md) を利用します。Docker ComposeはアプリとPostgreSQLを起動します。直接起動するとSQLiteを選べます。データの正本は [DB](database.md) です。

| パス | 責務 |
| --- | --- |
| `src/server.ts` | 静的配信、REST API、認証・入力検証 |
| `src/request-security.ts` | 試行制限・セッションハッシュ |
| `src/db.ts` | SQL接続の差分、起動時マイグレーション |
| `src/client/app.ts` | Web UI、カンバン、Kiosk、ノート編集 |
| `src/client/recurrence.ts` | 画面の表示範囲内で繰り返し予定を展開 |
| `vendor/editor.mjs` | Markdown、リッチテキスト、Mermaid、数式のローカルバンドル |
| `cli/src/main.rs` | API、対話操作、外部エディタ、通知 |

ノート更新は楽観ロックを使用し、履歴はDBトリガーで同じ更新処理内に保存します。タイマーはDBで稼働1件を制約します。タスクと予定は最終更新が優先されます。繰り返し予定の展開結果はブラウザとCLIで計算します。CLIは次回通知に必要な期間だけを調べます。
