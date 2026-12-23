# DB設計

PostgreSQL と SQLite は[共通マイグレーション](../src/database/migrations/)を使います。

```mermaid
erDiagram
  GOALS o|--o{ PROJECTS : groups
  PROJECTS o|--o{ TASKS : groups
  PROJECTS o|--o{ EVENTS : groups
  PROJECTS o|--o{ NOTES : groups
  PROJECTS o|--o{ TIMER_SESSIONS : groups
  PROJECTS o|--o{ TASK_SERIES : groups
  TASK_SERIES o|--o{ TASKS : generates
  TASKS o|--o{ TASKS : parent
  TASKS ||--o{ TASK_CHECKLIST : contains
  TASKS ||--o{ TASK_DEPENDENCIES : requires
  TASKS o|--o{ EVENTS : links
  TASKS o|--o{ NOTES : links
  TASKS o|--o{ TIMER_SESSIONS : links
  TIMER_CYCLES o|--o{ TIMER_SESSIONS : contains
  PUSH_DEVICES ||--o{ PUSH_DELIVERIES : receives
  PUSH_DEVICES ||--o{ PUSH_DEVICE_PREFERENCES : configures
  NOTES ||--o{ NOTE_REVISIONS : snapshots
  NOTES ||--o{ ATTACHMENTS : contains
  ATTACHMENTS ||--o{ ATTACHMENT_CHUNKS : stores
  ATTACHMENTS ||--o| ATTACHMENT_UPLOADS : stages
  ATTACHMENT_UPLOADS ||--o{ ATTACHMENT_UPLOAD_PARTS : acknowledges
  EVENTS ||--o{ CALENDAR_REMINDERS : schedules
```

- 目標・プロジェクト・タスクの削除時は関連IDを解除します。タイマー履歴には開始時のタスク名が残ります。
- ゴミ箱は `deleted_at` で管理します。完全削除で履歴と添付も削除します。添付本体は1 MiB単位で分割され、サイズが小さくなる場合にデフレート圧縮し、AES-256-GCMで暗号化してバイナリ保存します。添付IDとチャンク番号を認証対象とし、アップロード確定前の行は一覧・出力対象から除外します。旧Base64添付は起動時に変換します。
- ノートと添付のパスワードは個別のソルトを使ったscryptハッシュとして保存し、解除はログインセッション単位で最長1時間有効です。ノートのロックを設定するとKiosk公開が解除されます。
- カレンダー通知は予定ID・発生時刻・通知分数で一意です。サーバーは15秒ごとに通知時刻を確認し、5分以内の通知を配信キューに追加します。
- 繰り返しタスクは `series_id, occurrence_date`、稼働・開始待ちタイマーは `active_slot` で一意です。
- 配信はイベント・端末ごとに一意です。端末削除で設定とキューも消えます。購読鍵はDB、VAPID 秘密鍵はデプロイ設定に保管します。

| バージョン | 変更 |
| --- | --- |
| 1 | 初期スキーマ・旧DBの取り込み |
| 2 | ノートのゴミ箱 |
| 3 | プロジェクト・依存タスク・繰り返し |
| 4 | ポモドーロ・Web Push |
| 5 | タイマー設定・長休憩・開始待ち・経過ミリ秒 |
| 6 | セッション利用日時・認証の試行制限 |
| 7 | 目標とプロジェクトの紐づけ |
| 8 | タイマー音設定 |
| 9 | MCP設定・認証情報・監査ログ |
| 10 | 添付暗号化・分割保存、パスワードロック、カレンダー通知 |
| 11 | 添付の再開可能な受信セッションとSHA-256受信記録 |

移行は起動時にDBロック下で実行し、`schema_migrations` に記録します。失敗時はロールバックします。バージョン5への移行では進行中のサイクル設定を引き継ぎます。
