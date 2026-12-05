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
```

- 目標・プロジェクト・タスクの削除時は関連IDを解除します。タイマー履歴には開始時のタスク名が残ります。
- ゴミ箱は `deleted_at` で管理します。完全削除で履歴と添付も削除します。添付本体は Base64 で保存します。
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

移行は起動時にDBロック下で実行し、`schema_migrations` に記録します。失敗時はロールバックします。バージョン5への移行では進行中のサイクル設定を引き継ぎます。
